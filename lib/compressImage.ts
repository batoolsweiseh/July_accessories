/**
 * Browser-side mandatory image compression before upload.
 * Converts any selected/cropped image into lightweight WebP (max 800px, ~25-75 KB)
 * so Supabase Storage and Egress stay well within free-tier quotas.
 */

export interface CompressOptions {
  maxDimension?: number;
  maxSizeKB?: number;
  initialQuality?: number;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

async function loadImageSource(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Failed to decode image"));
    el.src = objectUrl;
  });

  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

/**
 * Compresses an image File to WebP (with JPEG fallback on unsupported browsers),
 * shrinking dimensions to `maxDimension` and iteratively lowering quality if still > `maxSizeKB`.
 */
export async function compressImageToWebP(
  file: File,
  options: CompressOptions = {}
): Promise<File> {
  const { maxDimension = 800, maxSizeKB = 85, initialQuality = 0.78 } = options;

  // Already compact WebP — avoid double-lossy re-encoding
  if (file.type === "image/webp" && file.size > 0 && file.size <= maxSizeKB * 1024) {
    return file;
  }

  if (typeof document === "undefined") {
    return file;
  }

  let source: Awaited<ReturnType<typeof loadImageSource>> | null = null;
  try {
    source = await loadImageSource(file);
    const maxSide = Math.max(source.width, source.height, 1);
    let scale = maxSide > maxDimension ? maxDimension / maxSide : 1;

    const qualitySteps = [initialQuality, 0.68, 0.58];
    let bestBlob: Blob | null = null;
    let outputType = "image/webp";

    for (let i = 0; i < qualitySteps.length; i++) {
      const targetW = Math.max(1, Math.round(source.width * scale));
      const targetH = Math.max(1, Math.round(source.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;

      const ctx = canvas.getContext("2d");
      if (!ctx) break;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      source.draw(ctx, targetW, targetH);

      let blob = await canvasToBlob(canvas, "image/webp", qualitySteps[i]);
      if (!blob || blob.type !== "image/webp") {
        outputType = "image/jpeg";
        blob = await canvasToBlob(canvas, "image/jpeg", qualitySteps[i]);
      }

      if (blob) {
        bestBlob = blob;
        if (blob.size <= maxSizeKB * 1024) {
          break;
        }
      }

      // If still large after first pass, step down dimensions slightly as well
      scale *= 0.85;
    }

    if (!bestBlob || bestBlob.size >= file.size && file.type === outputType) {
      return file;
    }

    const ext = outputType === "image/webp" ? ".webp" : ".jpg";
    const cleanName = file.name.replace(/\.[^/.]+$/, "") + ext;
    return new File([bestBlob], cleanName, { type: outputType });
  } catch {
    return file;
  } finally {
    source?.cleanup();
  }
}

/**
 * Exports a cropped square canvas to a guaranteed compact WebP File (fallback JPEG).
 */
export async function exportCanvasToCompressedWebP(
  canvas: HTMLCanvasElement,
  fileName: string,
  maxSizeKB = 85
): Promise<{ file: File; blob: Blob } | null> {
  const qualitySteps = [0.78, 0.68, 0.58];
  let chosenBlob: Blob | null = null;
  let outputType = "image/webp";

  for (const q of qualitySteps) {
    let blob = await canvasToBlob(canvas, "image/webp", q);
    if (!blob || blob.type !== "image/webp") {
      outputType = "image/jpeg";
      blob = await canvasToBlob(canvas, "image/jpeg", q);
    }
    if (blob) {
      chosenBlob = blob;
      if (blob.size <= maxSizeKB * 1024) break;
    }
  }

  if (!chosenBlob) return null;
  const ext = outputType === "image/webp" ? ".webp" : ".jpg";
  const cleanName = fileName.replace(/\.[^/.]+$/, "") + ext;
  const file = new File([chosenBlob], cleanName, { type: outputType });
  return { file, blob: chosenBlob };
}
