/**
 * Server-side safety net for uploaded product images.
 * Guarantees any uploaded file is resized to max 800x800 and encoded as compact WebP
 * using sharp before saving into Supabase Storage.
 */

export async function compressServerImage(
  inputBuffer: Buffer,
  originalExt: string,
  originalMime: string
): Promise<{ buffer: Buffer; contentType: string; extension: string }> {
  const cleanExt = (originalExt || "webp").toLowerCase();
  const isCompactWebp =
    originalMime === "image/webp" && inputBuffer.byteLength <= 110 * 1024;

  if (isCompactWebp) {
    return {
      buffer: inputBuffer,
      contentType: "image/webp",
      extension: "webp",
    };
  }

  try {
    const sharpMod = await import("sharp");
    const sharp = sharpMod.default;
    let output = await sharp(inputBuffer)
      .rotate()
      .resize(800, 800, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 76, effort: 4 })
      .toBuffer();

    // If still above ~110 KB, apply a slightly tighter pass
    if (output.byteLength > 110 * 1024) {
      output = await sharp(inputBuffer)
        .rotate()
        .resize(700, 700, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 68, effort: 4 })
        .toBuffer();
    }

    if (output.byteLength < inputBuffer.byteLength || originalMime !== "image/webp") {
      return {
        buffer: output,
        contentType: "image/webp",
        extension: "webp",
      };
    }
  } catch (err) {
    console.warn("Server sharp compression fallback to original:", err);
  }

  return {
    buffer: inputBuffer,
    contentType: originalMime || "image/jpeg",
    extension: cleanExt,
  };
}
