export const UNIT_BASE_PX = 1024;
export const MIN_POT_PX = 256;
export const MAX_POT_PX = 4096;
export const THUMB_MAX_PX = 400;

export function nextPowerOfTwo(value: number): number {
  const safe = Math.max(1, value);
  return Math.pow(2, Math.ceil(Math.log2(safe)));
}

export function computePotDimensions(
  widthUnits: number,
  heightUnits: number,
): { width: number; height: number } {
  let potW = Math.max(MIN_POT_PX, nextPowerOfTwo(widthUnits * UNIT_BASE_PX));
  let potH = Math.max(MIN_POT_PX, nextPowerOfTwo(heightUnits * UNIT_BASE_PX));

  while (Math.max(potW, potH) > MAX_POT_PX) {
    potW = Math.max(MIN_POT_PX, Math.floor(potW / 2));
    potH = Math.max(MIN_POT_PX, Math.floor(potH / 2));
  }

  return { width: potW, height: potH };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Kon afbeelding niet coderen als ${type}`));
      },
      type,
      quality,
    );
  });
}

async function decodeImage(source: Blob): Promise<ImageBitmap> {
  return createImageBitmap(source);
}

function renderContained(
  bitmap: ImageBitmap,
  targetW: number,
  targetH: number,
  padToExact: boolean,
): HTMLCanvasElement {
  const srcW = bitmap.width;
  const srcH = bitmap.height;
  const scale = Math.min(targetW / srcW, targetH / srcH);
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = padToExact ? targetW : drawW;
  canvas.height = padToExact ? targetH : drawH;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context niet beschikbaar.");

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const offsetX = padToExact ? Math.round((targetW - drawW) / 2) : 0;
  const offsetY = padToExact ? Math.round((targetH - drawH) / 2) : 0;
  ctx.drawImage(bitmap, offsetX, offsetY, drawW, drawH);

  return canvas;
}

export interface GeneratedVariants {
  thumb: File;
  pot: File;
  potWidth: number;
  potHeight: number;
}

export async function generateImageVariants(
  source: Blob,
  widthUnits: number,
  heightUnits: number,
): Promise<GeneratedVariants> {
  const bitmap = await decodeImage(source);
  try {
    // Thumbnail: fit within THUMB_MAX_PX x THUMB_MAX_PX, preserve aspect ratio
    const thumbScale = Math.min(
      1,
      THUMB_MAX_PX / Math.max(bitmap.width, bitmap.height),
    );
    const thumbMaxW = Math.max(1, Math.round(bitmap.width * thumbScale));
    const thumbMaxH = Math.max(1, Math.round(bitmap.height * thumbScale));
    const thumbCanvas = renderContained(bitmap, thumbMaxW, thumbMaxH, false);

    let thumbBlob: Blob;
    try {
      thumbBlob = await canvasToBlob(thumbCanvas, "image/webp", 0.85);
    } catch {
      thumbBlob = await canvasToBlob(thumbCanvas, "image/png");
    }

    // POT texture: exact power-of-two dimensions, centered with transparent padding
    const potDims = computePotDimensions(widthUnits, heightUnits);
    const potCanvas = renderContained(
      bitmap,
      potDims.width,
      potDims.height,
      true,
    );
    const potBlob = await canvasToBlob(potCanvas, "image/png");

    return {
      thumb: new File([thumbBlob], "thumb.webp", {
        type: thumbBlob.type || "image/webp",
      }),
      pot: new File([potBlob], "pot.png", { type: "image/png" }),
      potWidth: potDims.width,
      potHeight: potDims.height,
    };
  } finally {
    bitmap.close();
  }
}

export async function generateImageVariantsFromUrl(
  imageUrl: string,
  widthUnits: number,
  heightUnits: number,
): Promise<GeneratedVariants> {
  const res = await fetch(imageUrl);
  if (!res.ok) {
    throw new Error("Kon origineel beeld niet ophalen om opnieuw te schalen.");
  }
  const blob = await res.blob();
  return generateImageVariants(blob, widthUnits, heightUnits);
}
