import { NextResponse } from "next/server";

/**
 * /api/img?url=<encoded_url>
 * Edge CDN cached image proxy:
 * - Restricts hosts to Supabase Storage & Unsplash to prevent open-proxy abuse
 * - Caches valid images at Vercel Edge CDN for 30 days so repeat traffic hits Vercel (0 Supabase Egress)
 */
export const runtime = "edge";

const PLACEHOLDER_REDIRECT = "/product-placeholder.png";
const ALLOWED_HOST_SUFFIXES = [".supabase.co", "images.unsplash.com"];

function isAllowedImageHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some((suffix) =>
      suffix.startsWith(".") ? host.endsWith(suffix) : host === suffix
    );
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const imageUrl = searchParams.get("url");

  if (!imageUrl || !isAllowedImageHost(imageUrl)) {
    return NextResponse.redirect(new URL(PLACEHOLDER_REDIRECT, request.url), {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=300" },
    });
  }

  try {
    const res = await fetch(imageUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });

    if (!res.ok || res.status === 402 || res.status === 403 || res.status === 404) {
      return NextResponse.redirect(new URL(PLACEHOLDER_REDIRECT, request.url), {
        headers: { "Cache-Control": "public, max-age=300, s-maxage=300" },
      });
    }

    const contentType = res.headers.get("content-type") || "image/webp";
    if (!contentType.toLowerCase().startsWith("image/")) {
      return NextResponse.redirect(new URL(PLACEHOLDER_REDIRECT, request.url), {
        headers: { "Cache-Control": "public, max-age=300, s-maxage=300" },
      });
    }

    const buffer = await res.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > 8 * 1024 * 1024) {
      return NextResponse.redirect(new URL(PLACEHOLDER_REDIRECT, request.url), {
        headers: { "Cache-Control": "public, max-age=300, s-maxage=300" },
      });
    }

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=2592000",
        "CDN-Cache-Control": "public, max-age=2592000, stale-while-revalidate=2592000",
        "Vercel-CDN-Cache-Control": "public, max-age=2592000, stale-while-revalidate=2592000",
        "X-Proxied": "1",
      },
    });
  } catch {
    return NextResponse.redirect(new URL(PLACEHOLDER_REDIRECT, request.url), {
      headers: { "Cache-Control": "public, max-age=60, s-maxage=60" },
    });
  }
}
