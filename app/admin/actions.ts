"use server";

import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cleanDescriptionTags, buildProductImagesList } from "@/lib/productVariants";
import { compressServerImage } from "@/lib/serverCompressImage";

function extractStoragePathFromUrl(imageUrl: string | null | undefined): string | null {
  if (!imageUrl) return null;
  const parts = imageUrl.split("/products/");
  if (parts.length < 2) return null;
  const rawPath = parts[1].split("?")[0].trim();
  return rawPath || null;
}

async function removeStorageImagesByUrls(urls: (string | null | undefined)[]) {
  const fileNames = Array.from(
    new Set(
      urls
        .map((u) => extractStoragePathFromUrl(u))
        .filter((name): name is string => !!name)
    )
  );
  if (fileNames.length === 0) return;
  const { error } = await supabaseAdmin.storage.from("products").remove(fileNames);
  if (error) {
    console.error("Failed to delete images from storage:", error.message);
  }
}

type ImageManifestEntry =
  | { type: "existing"; url: string }
  | { type: "upload"; fileIndex: number };

async function resolveProductImagesFromFormData(
  formData: FormData,
  fallbackExistingPrimaryUrl?: string | null
): Promise<string[]> {
  const manifestRaw = formData.get("imageManifestJson") as string | null;
  const uploadedFiles = formData
    .getAll("imageFiles")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  if (manifestRaw) {
    try {
      const parsed = JSON.parse(manifestRaw) as ImageManifestEntry[];
      if (Array.isArray(parsed)) {
        const resolved = await Promise.all(
          parsed.map(async (item) => {
            if (!item || typeof item !== "object") return null;
            if (item.type === "existing" && typeof item.url === "string" && item.url.trim()) {
              return item.url.trim();
            }
            if (item.type === "upload" && typeof item.fileIndex === "number") {
              const targetFile = uploadedFiles[item.fileIndex];
              if (targetFile && targetFile.size > 0) {
                return await uploadProductImage(targetFile);
              }
            }
            return null;
          })
        );
        return Array.from(
          new Set(resolved.filter((u): u is string => typeof u === "string" && u.length > 0))
        );
      }
    } catch {
      /* fallback below */
    }
  }

  // Legacy single-image fallback
  const singleFile = formData.get("imageFile") as File | null;
  if (singleFile && singleFile.size > 0) {
    return [await uploadProductImage(singleFile)];
  }
  if (fallbackExistingPrimaryUrl && fallbackExistingPrimaryUrl.trim()) {
    return [fallbackExistingPrimaryUrl.trim()];
  }
  return [];
}

function buildFinalDescription(
  description: string,
  opts: {
    isNew: boolean;
    isTrending: boolean;
    hasColors: boolean;
    piecesJson: string | null;
    extraImageUrls: string[];
  }
): string {
  let validPiecesStr = "";
  if (opts.piecesJson) {
    try {
      const parsed = JSON.parse(opts.piecesJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const cleanPieces = parsed
          .filter((p: any) => p && typeof p.name === "string" && p.name.trim() && !isNaN(Number(p.price)))
          .map((p: any) => ({
            name: p.name.trim(),
            price: Number(p.price),
            hasColors: !!p.hasColors,
          }));
        if (cleanPieces.length > 0) {
          validPiecesStr = ` [pieces:${JSON.stringify(cleanPieces)}]`;
        }
      }
    } catch { /* ignore */ }
  }

  let finalDescription = cleanDescriptionTags(description);
  if (opts.isNew) finalDescription += " [tag:new]";
  if (opts.isTrending) finalDescription += " [tag:trending]";
  if (opts.hasColors) finalDescription += " [tag:colors]";
  if (validPiecesStr) finalDescription += validPiecesStr;
  if (opts.extraImageUrls.length > 0) {
    finalDescription += ` [images:${JSON.stringify(opts.extraImageUrls)}]`;
  }
  return finalDescription.trim();
}

/**
 * Compresses an uploaded product image and stores it in Supabase Storage with 1-year CDN caching.
 */
async function uploadProductImage(file: File): Promise<string> {
  const originalExt = file.name.split(".").pop() || "webp";
  const rawBuffer = Buffer.from(await file.arrayBuffer());
  const { buffer, contentType, extension } = await compressServerImage(
    rawBuffer,
    originalExt,
    file.type || "image/jpeg"
  );

  const fileName = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}.${extension}`;
  const { error: uploadError } = await supabaseAdmin.storage
    .from("products")
    .upload(fileName, buffer, {
      contentType,
      cacheControl: "31536000",
      upsert: true,
    });

  if (uploadError) {
    throw new Error("Failed to upload image to storage: " + uploadError.message);
  }

  const { data: urlData } = supabaseAdmin.storage
    .from("products")
    .getPublicUrl(fileName);

  return urlData.publicUrl;
}

export async function fetchAdminData() {
  try {
    const [categoriesRes, subcategoriesRes, productsRes] = await Promise.all([
      supabaseAdmin.from("categories").select("*").order("title_ar"),
      supabaseAdmin.from("subcategories").select("*").order("title_ar"),
      supabaseAdmin.from("products").select("*").order("created_at", { ascending: false }),
    ]);

    if (categoriesRes.error) throw categoriesRes.error;
    if (subcategoriesRes.error) throw subcategoriesRes.error;
    if (productsRes.error) throw productsRes.error;

    const subcategoryMap = new Map((subcategoriesRes.data || []).map((s: any) => [s.id, { title_ar: s.title_ar }]));
    const products = (productsRes.data || []).map((p: any) => ({
      ...p,
      subcategories: p.subcategory_id ? (subcategoryMap.get(p.subcategory_id) || null) : null,
    }));

    const categoryOrder = ["accessories", "sets", "bags", "watches"];
    let subcategoriesSettings = { hidden_ids: [] as string[], hidden_categories: [] as string[], auto_hide_empty: false };
    const settingsRow = (categoriesRes.data || []).find((c: any) => c.slug === "subcategories_settings");
    if (settingsRow && settingsRow.title_ar) {
      try {
        const parsed = JSON.parse(settingsRow.title_ar);
        subcategoriesSettings = {
          hidden_ids: Array.isArray(parsed.hidden_ids) ? parsed.hidden_ids : [],
          hidden_categories: Array.isArray(parsed.hidden_categories) ? parsed.hidden_categories : [],
          auto_hide_empty: !!parsed.auto_hide_empty,
        };
      } catch { /* ignore parsing error */ }
    }

    const sortedCategories = (categoriesRes.data || [])
      .filter((c: any) => c.slug !== "wheel_settings" && c.slug !== "subcategories_settings")
      .sort((a: any, b: any) => {
        const idxA = categoryOrder.indexOf(a.slug);
        const idxB = categoryOrder.indexOf(b.slug);
        return (idxA !== -1 ? idxA : 99) - (idxB !== -1 ? idxB : 99);
      });

    return {
      success: true,
      categories: sortedCategories,
      subcategories: subcategoriesRes.data || [],
      products,
      subcategoriesSettings,
    };
  } catch (error: any) {
    console.error("fetchAdminData error:", error);
    return { success: false, error: error.message };
  }
}

export async function createProduct(formData: FormData) {
  try {
    const name = formData.get("name") as string;
    const price = Number(formData.get("price"));
    const description = formData.get("description") as string;
    const whatsappMessage = formData.get("whatsappMessage") as string;
    const categorySlug = formData.get("categorySlug") as string;
    const subcategoryId = formData.get("subcategoryId") as string;
    const isFeatured = formData.get("isFeatured") === "true";
    const inStock = formData.get("inStock") === "true";
    const isNew = formData.get("isNew") === "true";
    const isTrending = formData.get("isTrending") === "true";
    const hasColors = formData.get("hasColors") === "true";
    const piecesJson = formData.get("piecesJson") as string | null;

    const finalImageUrls = await resolveProductImagesFromFormData(formData);
    const primaryImageUrl = finalImageUrls[0] || "";
    const extraImageUrls = finalImageUrls.slice(1);

    const isValidUUID = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const validSubcategoryId = subcategoryId && isValidUUID(subcategoryId) ? subcategoryId : null;

    const finalDescription = buildFinalDescription(description || "", {
      isNew,
      isTrending,
      hasColors,
      piecesJson,
      extraImageUrls,
    });

    const { error: insertError } = await supabaseAdmin.from("products").insert({
      name,
      price,
      description: finalDescription || null,
      whatsapp_message: whatsappMessage || null,
      category_slug: categorySlug,
      subcategory_id: validSubcategoryId,
      is_featured: isFeatured,
      in_stock: inStock,
      image_url: primaryImageUrl || null,
    });

    if (insertError) {
      throw new Error("Failed to insert product: " + insertError.message);
    }

    revalidatePath("/");
    revalidatePath("/category/[slug]", "page");
    revalidatePath("/product/[id]", "page");
    revalidatePath("/admin");
    return { success: true };
  } catch (error: any) {
    console.error("createProduct error:", error);
    return { success: false, error: error.message };
  }
}

export async function deleteProduct(id: string, imageUrl: string | null) {
  try {
    // Fetch existing row so all gallery images in description are also cleaned up from Storage
    const { data: existingRow } = await supabaseAdmin
      .from("products")
      .select("image_url, description")
      .eq("id", id)
      .maybeSingle();

    const urlsToRemove = buildProductImagesList(
      existingRow?.image_url ?? imageUrl,
      existingRow?.description
    );

    // 1. Delete from database first
    const { error: dbError } = await supabaseAdmin
      .from("products")
      .delete()
      .eq("id", id);

    if (dbError) {
      throw new Error("Failed to delete product from database: " + dbError.message);
    }

    // 2. Delete all associated images from Storage
    await removeStorageImagesByUrls(urlsToRemove);

    revalidatePath("/");
    revalidatePath("/category/[slug]", "page");
    revalidatePath("/product/[id]", "page");
    revalidatePath("/admin");
    return { success: true };
  } catch (error: any) {
    console.error("deleteProduct error:", error);
    return { success: false, error: error.message };
  }
}

export async function toggleStock(id: string, currentInStock: boolean) {
  try {
    const { error } = await supabaseAdmin
      .from("products")
      .update({ in_stock: !currentInStock })
      .eq("id", id);

    if (error) {
      throw new Error("Failed to toggle stock status: " + error.message);
    }

    revalidatePath("/");
    revalidatePath("/category/[slug]", "page");
    revalidatePath("/product/[id]", "page");
    revalidatePath("/admin");
    return { success: true };
  } catch (error: any) {
    console.error("toggleStock error:", error);
    return { success: false, error: error.message };
  }
}

export async function updateProduct(id: string, formData: FormData) {
  try {
    const name = formData.get("name") as string;
    const price = Number(formData.get("price"));
    const description = formData.get("description") as string;
    const categorySlug = formData.get("categorySlug") as string;
    const subcategoryId = formData.get("subcategoryId") as string;
    const isFeatured = formData.get("isFeatured") === "true";
    const inStock = formData.get("inStock") === "true";
    const isNew = formData.get("isNew") === "true";
    const isTrending = formData.get("isTrending") === "true";
    const hasColors = formData.get("hasColors") === "true";
    const existingImageUrl = formData.get("existingImageUrl") as string | null;
    const piecesJson = formData.get("piecesJson") as string | null;

    // Fetch existing images so any deleted images get cleaned up from Storage
    const { data: prevRow } = await supabaseAdmin
      .from("products")
      .select("image_url, description")
      .eq("id", id)
      .maybeSingle();

    const previousUrls = buildProductImagesList(
      prevRow?.image_url ?? existingImageUrl,
      prevRow?.description
    );

    const finalImageUrls = await resolveProductImagesFromFormData(formData, existingImageUrl);
    const primaryImageUrl = finalImageUrls[0] || "";
    const extraImageUrls = finalImageUrls.slice(1);

    const finalUrlSet = new Set(finalImageUrls);
    const removedUrls = previousUrls.filter((u) => !finalUrlSet.has(u));
    if (removedUrls.length > 0) {
      await removeStorageImagesByUrls(removedUrls);
    }

    const isValidUUID = (id: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const validSubcategoryId = subcategoryId && isValidUUID(subcategoryId) ? subcategoryId : null;

    const finalDescription = buildFinalDescription(description || "", {
      isNew,
      isTrending,
      hasColors,
      piecesJson,
      extraImageUrls,
    });

    const { error: updateError } = await supabaseAdmin
      .from("products")
      .update({
        name,
        price,
        description: finalDescription || null,
        category_slug: categorySlug,
        subcategory_id: validSubcategoryId,
        is_featured: isFeatured,
        in_stock: inStock,
        image_url: primaryImageUrl || null,
      })
      .eq("id", id);

    if (updateError) {
      throw new Error("Failed to update product: " + updateError.message);
    }

    revalidatePath("/");
    revalidatePath("/category/[slug]", "page");
    revalidatePath("/product/[id]", "page");
    revalidatePath("/admin");
    return { success: true };
  } catch (error: any) {
    console.error("updateProduct error:", error);
    return { success: false, error: error.message };
  }
}

export async function createCustomerOrder(order: {
  customer_name: string;
  customer_phone: string;
  customer_city: string;
  notes?: string;
  delivery_fee?: number;
  items: { id: string; name: string; price: number; quantity: number }[];
}) {
  try {
    // 1. تجميع الأصناف بطريقة واضحة ومنفصلة لكل صنف في سطر
    const itemsLines = order.items.map(
      (item) => `• ${item.name} (${item.quantity} قطع) - ${(item.price * item.quantity).toFixed(0)} ₪`
    );

    let productName = itemsLines.join("\n");
    if (order.notes && order.notes.trim()) {
      productName += `\n\n📝 ملاحظة العميل:\n${order.notes.trim()}`;
    }

    // 2. حساب المجموع الكلي لجميع القطع مع التوصيل
    const itemsTotal = order.items.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0
    );
    const deliveryFee = Number(order.delivery_fee) || 0;
    const totalPrice = itemsTotal + deliveryFee;

    // 3. تحديد رقم المنتج (إذا كانت قطعة واحدة فقط نرسل المعرف، وإلا نرسل null)
    const productId = order.items.length === 1 ? order.items[0].id : null;

    // 4. إدخال سجل واحد في قاعدة البيانات
    const { error } = await supabaseAdmin.from("orders").insert({
      customer_name: order.customer_name,
      customer_phone: order.customer_phone,
      customer_city: order.customer_city,
      product_id: productId,
      product_name: productName,
      product_price: totalPrice,
      status: "pending",
    });

    if (error) throw error;

    revalidatePath("/admin");
    return { success: true };
  } catch (error: any) {
    console.error("createCustomerOrder error:", error);
    return { success: false, error: error.message };
  }
}

export async function fetchOrders() {
  try {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) throw error;
    return { success: true, orders: data || [] };
  } catch (error: any) {
    console.error("fetchOrders error:", error);
    return { success: false, error: error.message };
  }
}

export async function updateOrderStatus(orderId: string, status: string) {
  try {
    if (status === "cancelled") {
      const { error } = await supabaseAdmin
        .from("orders")
        .delete()
        .eq("id", orderId);

      if (error) throw error;
      revalidatePath("/admin");
      return { success: true };
    }

    const { error } = await supabaseAdmin
      .from("orders")
      .update({ status })
      .eq("id", orderId);

    if (error) throw error;
    revalidatePath("/admin");
    return { success: true };
  } catch (error: any) {
    console.error("updateOrderStatus error:", error);
    return { success: false, error: error.message };
  }
}

/* ─── Loyalty Rewards, Store Codes & Customers Actions ─── */
import { cookies } from "next/headers";
import {
  getLoyaltyRewards,
  saveLoyaltyReward,
  deleteLoyaltyReward,
  getPurchaseCodes,
  generateStorePurchaseCode,
  createOrUpdatePurchaseCode,
  togglePurchaseCodeStatus,
  deletePurchaseCode,
  getAllCustomers,
  adjustCustomerPoints,
  deductCustomerPointsByPhone,
  lookupCustomerPointsByPhone,
  resetCustomerPointsByPhone,
} from "@/lib/loyalty";

/** فحص صلاحية الأدمن في الخادم لحماية العمليات الإدارية */
async function verifyAdminAuth() {
  const cookieStore = cookies();
  const session = cookieStore.get("admin_session")?.value;
  const adminPassword = process.env.ADMIN_PASSWORD || "July2026";
  if (!session || session !== adminPassword) {
    throw new Error("غير مصرح لك بتنفيذ هذه العملية. يرجى تسجيل الدخول كمسؤول.");
  }
}

export async function fetchAdminLoyaltyData() {
  try {
    await verifyAdminAuth();
    const [rewards, codes] = await Promise.all([
      getLoyaltyRewards(false),
      getPurchaseCodes(),
    ]);
    return { success: true, rewards, codes };
  } catch (error: any) {
    console.error("fetchAdminLoyaltyData error:", error);
    return { success: false, error: error.message };
  }
}

export async function fetchAdminCustomersAction() {
  try {
    await verifyAdminAuth();
    const customers = await getAllCustomers();
    return { success: true, customers };
  } catch (error: any) {
    console.error("fetchAdminCustomersAction error:", error);
    return { success: false, error: error.message, customers: [] };
  }
}

export async function adjustCustomerPointsAction(
  userId: string,
  pointsDelta: number,
  reason: string
) {
  try {
    await verifyAdminAuth();
    const result = await adjustCustomerPoints(userId, pointsDelta, reason);
    revalidatePath("/admin");
    revalidatePath("/account");
    return result;
  } catch (error: any) {
    console.error("adjustCustomerPointsAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function createOrUpdatePurchaseCodeAction(data: {
  id?: string;
  code: string;
  points: number;
  note?: string;
  is_active?: boolean;
  usage_type?: "once_per_user" | "once_globally";
}) {
  try {
    await verifyAdminAuth();
    const code = await createOrUpdatePurchaseCode(data);
    revalidatePath("/admin");
    return { success: true, code };
  } catch (error: any) {
    console.error("createOrUpdatePurchaseCodeAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function togglePurchaseCodeStatusAction(id: string, is_active: boolean) {
  try {
    await verifyAdminAuth();
    const ok = await togglePurchaseCodeStatus(id, is_active);
    revalidatePath("/admin");
    return { success: ok };
  } catch (error: any) {
    console.error("togglePurchaseCodeStatusAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function deletePurchaseCodeAction(id: string) {
  try {
    await verifyAdminAuth();
    const ok = await deletePurchaseCode(id);
    revalidatePath("/admin");
    return { success: ok };
  } catch (error: any) {
    console.error("deletePurchaseCodeAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function saveLoyaltyRewardAction(data: {
  id?: string;
  title: string;
  points_required: number;
  description: string;
  month_tag?: string;
  is_active?: boolean;
  icon?: string;
  image?: string;
}) {
  try {
    await verifyAdminAuth();
    const reward = await saveLoyaltyReward(data);
    revalidatePath("/admin");
    revalidatePath("/account");
    return { success: true, reward };
  } catch (error: any) {
    console.error("saveLoyaltyRewardAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function deleteLoyaltyRewardAction(id: string) {
  try {
    await verifyAdminAuth();
    const ok = await deleteLoyaltyReward(id);
    revalidatePath("/admin");
    revalidatePath("/account");
    return { success: ok };
  } catch (error: any) {
    console.error("deleteLoyaltyRewardAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function generateStorePurchaseCodeAction(points: number, note?: string) {
  try {
    await verifyAdminAuth();
    const code = await generateStorePurchaseCode(points, note);
    revalidatePath("/admin");
    return { success: true, code };
  } catch (error: any) {
    console.error("generateStorePurchaseCodeAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function deductCustomerPointsAction(
  phone: string,
  points: number,
  reason?: string
): Promise<{
  success: boolean;
  newPoints?: number;
  customerName?: string;
  claimCode?: string;
  error?: string;
}> {
  try {
    await verifyAdminAuth();
    const result = await deductCustomerPointsByPhone(phone, points, reason);
    revalidatePath("/admin");
    revalidatePath("/account");
    return { ...result };
  } catch (error: any) {
    console.error("deductCustomerPointsAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function lookupCustomerPointsAction(phone: string): Promise<{
  success: boolean;
  customerName: string;
  points: number;
  error?: string;
}> {
  try {
    await verifyAdminAuth();
    return await lookupCustomerPointsByPhone(phone);
  } catch (error: any) {
    return { success: false, customerName: "", points: 0, error: error.message };
  }
}

export async function resetCustomerPointsAction(
  phone: string,
  reason?: string
): Promise<{
  success: boolean;
  oldPoints?: number;
  newPoints?: number;
  customerName?: string;
  claimCode?: string;
  error?: string;
}> {
  try {
    await verifyAdminAuth();
    const result = await resetCustomerPointsByPhone(phone, reason);
    revalidatePath("/admin");
    revalidatePath("/account");
    return { ...result };
  } catch (error: any) {
    console.error("resetCustomerPointsAction error:", error);
    return { success: false, error: error.message };
  }
}

export async function fetchSubcategoriesSettingsAction() {
  try {
    const { data, error } = await supabaseAdmin
      .from("categories")
      .select("title_ar")
      .eq("slug", "subcategories_settings")
      .maybeSingle();

    if (error || !data || !data.title_ar) {
      return { success: true, settings: { hidden_ids: [], hidden_categories: [], auto_hide_empty: false } };
    }

    const parsed = JSON.parse(data.title_ar);
    return {
      success: true,
      settings: {
        hidden_ids: Array.isArray(parsed.hidden_ids) ? parsed.hidden_ids : [],
        hidden_categories: Array.isArray(parsed.hidden_categories) ? parsed.hidden_categories : [],
        auto_hide_empty: !!parsed.auto_hide_empty,
      },
    };
  } catch (error: any) {
    console.error("fetchSubcategoriesSettingsAction error:", error);
    return { success: false, error: error.message, settings: { hidden_ids: [], hidden_categories: [], auto_hide_empty: false } };
  }
}

export async function saveSubcategoriesSettingsAction(settings: {
  hidden_ids: string[];
  hidden_categories?: string[];
  auto_hide_empty: boolean;
}) {
  try {
    const payload = {
      hidden_ids: Array.isArray(settings.hidden_ids) ? settings.hidden_ids : [],
      hidden_categories: Array.isArray(settings.hidden_categories) ? settings.hidden_categories : [],
      auto_hide_empty: !!settings.auto_hide_empty,
    };

    const { error } = await supabaseAdmin.from("categories").upsert(
      {
        slug: "subcategories_settings",
        title_ar: JSON.stringify(payload),
        title_en: "SUBCATEGORIES_SETTINGS",
      },
      { onConflict: "slug" }
    );

    if (error) throw error;

    revalidatePath("/");
    revalidatePath("/category/[slug]", "page");
    revalidatePath("/product/[id]", "page");
    revalidatePath("/admin");

    return { success: true };
  } catch (error: any) {
    console.error("saveSubcategoriesSettingsAction error:", error);
    return { success: false, error: error.message };
  }
}
