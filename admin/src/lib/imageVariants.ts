import type { FramingSettings, NoiseFilterLevel } from "../types";

export const UNIT_BASE_PX = 1024;
export const MIN_POT_PX = 256;
export const MAX_POT_PX = 4096;
export const THUMB_MAX_PX = 400;

export const DEFAULT_FRAMING: FramingSettings = {
  enabled: false,
  padding: 0.06,
  align: "center",
  noiseFilter: "normal",
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
};

export const AUTO_FRAMING_DEFAULT: FramingSettings = {
  ...DEFAULT_FRAMING,
  enabled: true,
};

export function normalizeFraming(
  framing: FramingSettings | null | undefined,
): FramingSettings {
  if (!framing) return { ...DEFAULT_FRAMING };
  return {
    enabled: Boolean(framing.enabled),
    padding: Number.isFinite(framing.padding) ? framing.padding : 0.06,
    align: framing.align === "bottom" ? "bottom" : "center",
    noiseFilter:
      framing.noiseFilter === "off" || framing.noiseFilter === "strong"
        ? framing.noiseFilter
        : "normal",
    zoom: Number.isFinite(framing.zoom) ? framing.zoom : 1,
    offsetX: Number.isFinite(framing.offsetX) ? framing.offsetX : 0,
    offsetY: Number.isFinite(framing.offsetY) ? framing.offsetY : 0,
  };
}

export function isFramingEqual(
  a: FramingSettings | null | undefined,
  b: FramingSettings | null | undefined,
): boolean {
  const na = normalizeFraming(a);
  const nb = normalizeFraming(b);
  return (
    na.enabled === nb.enabled &&
    Math.abs(na.padding - nb.padding) < 0.0005 &&
    na.align === nb.align &&
    na.noiseFilter === nb.noiseFilter &&
    Math.abs(na.zoom - nb.zoom) < 0.0005 &&
    Math.abs(na.offsetX - nb.offsetX) < 0.0005 &&
    Math.abs(na.offsetY - nb.offsetY) < 0.0005
  );
}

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

export function computeUnitFrameDimensions(
  widthUnits: number,
  heightUnits: number,
  maxSide: number,
): { width: number; height: number } {
  const safeW = Math.max(0.1, widthUnits);
  const safeH = Math.max(0.1, heightUnits);
  if (safeW >= safeH) {
    return {
      width: maxSide,
      height: Math.max(1, Math.round((maxSide * safeH) / safeW)),
    };
  }
  return {
    width: Math.max(1, Math.round((maxSide * safeW) / safeH)),
    height: maxSide,
  };
}

export interface ContentBounds {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

const ANALYSIS_MAX_SIDE = 512;

function scanRawBounds(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  alphaThreshold: number,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOffset + x * 4 + 3] >= alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * Detect the bounding box of actual artwork pixels in native bitmap coordinates,
 * filtering out stray dust specks and thin scan-border lines when noiseFilter != "off".
 */
export function detectContentBounds(
  bitmap: ImageBitmap,
  noiseFilter: NoiseFilterLevel,
): ContentBounds {
  const srcW = bitmap.width;
  const srcH = bitmap.height;
  const full: ContentBounds = { sx: 0, sy: 0, sw: srcW, sh: srcH };
  if (srcW <= 2 || srcH <= 2) return full;

  const scale = Math.min(1, ANALYSIS_MAX_SIDE / Math.max(srcW, srcH));
  const aw = Math.max(1, Math.round(srcW * scale));
  const ah = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = aw;
  canvas.height = ah;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return full;

  ctx.clearRect(0, 0, aw, ah);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "medium";
  ctx.drawImage(bitmap, 0, 0, aw, ah);

  const { data } = ctx.getImageData(0, 0, aw, ah);

  let box: { minX: number; minY: number; maxX: number; maxY: number } | null =
    null;

  if (noiseFilter === "off") {
    box = scanRawBounds(data, aw, ah, 8);
  } else {
    const alphaThreshold = noiseFilter === "strong" ? 36 : 20;
    const erodeRadius = noiseFilter === "strong" ? 3 : 2;
    const total = aw * ah;
    const rawMask = new Uint8Array(total);
    let rawCount = 0;

    for (let i = 0; i < total; i++) {
      if (data[i * 4 + 3] >= alphaThreshold) {
        rawMask[i] = 1;
        rawCount++;
      }
    }

    if (rawCount === 0) {
      box = scanRawBounds(data, aw, ah, 8);
    } else {
      // Morphological erosion with square kernel of radius `erodeRadius`:
      // eliminates thin scan-border lines (even broken segments) and isolated dust specks,
      // while preserving real artwork strokes and disconnected collage pieces.
      const eroded = new Uint8Array(total);
      let erodedCount = 0;

      for (let y = erodeRadius; y < ah - erodeRadius; y++) {
        for (let x = erodeRadius; x < aw - erodeRadius; x++) {
          let allOpaque = true;
          for (let dy = -erodeRadius; dy <= erodeRadius && allOpaque; dy++) {
            const row = (y + dy) * aw;
            for (let dx = -erodeRadius; dx <= erodeRadius; dx++) {
              if (!rawMask[row + x + dx]) {
                allOpaque = false;
                break;
              }
            }
          }
          if (allOpaque) {
            eroded[y * aw + x] = 1;
            erodedCount++;
          }
        }
      }

      // Connected components (8-connected BFS) on the eroded mask to drop tiny dust blobs
      const visited = new Uint8Array(total);
      const queue = new Int32Array(total);

      interface Comp {
        area: number;
        minX: number;
        minY: number;
        maxX: number;
        maxY: number;
      }

      const components: Comp[] = [];

      for (let start = 0; start < total; start++) {
        if (!eroded[start] || visited[start]) continue;
        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        visited[start] = 1;

        let area = 0;
        let minX = aw;
        let minY = ah;
        let maxX = -1;
        let maxY = -1;

        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % aw;
          const cy = (cur - cx) / aw;
          area++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 0 || ny >= ah) continue;
            const row = ny * aw;
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = cx + dx;
              if (nx < 0 || nx >= aw) continue;
              const nIdx = row + nx;
              if (eroded[nIdx] && !visited[nIdx]) {
                visited[nIdx] = 1;
                queue[tail++] = nIdx;
              }
            }
          }
        }

        components.push({ area, minX, minY, maxX, maxY });
      }

      const minArea =
        noiseFilter === "strong"
          ? Math.max(24, Math.round(erodedCount * 0.01))
          : Math.max(8, Math.round(erodedCount * 0.003));

      let uMinX = aw;
      let uMinY = ah;
      let uMaxX = -1;
      let uMaxY = -1;

      for (const comp of components) {
        if (comp.area < minArea) continue;
        if (comp.minX < uMinX) uMinX = comp.minX;
        if (comp.minY < uMinY) uMinY = comp.minY;
        if (comp.maxX > uMaxX) uMaxX = comp.maxX;
        if (comp.maxY > uMaxY) uMaxY = comp.maxY;
      }

      if (uMaxX >= uMinX && uMaxY >= uMinY) {
        // Dilate back by erodeRadius so the true outer edge of the artwork is never clipped
        box = {
          minX: Math.max(0, uMinX - erodeRadius),
          minY: Math.max(0, uMinY - erodeRadius),
          maxX: Math.min(aw - 1, uMaxX + erodeRadius),
          maxY: Math.min(ah - 1, uMaxY + erodeRadius),
        };
      } else {
        box = scanRawBounds(data, aw, ah, 8);
      }
    }
  }

  if (!box) return full;

  // Map back to native resolution with a 1-analysis-pixel safety pad
  const invX = srcW / aw;
  const invY = srcH / ah;
  const padX = Math.ceil(invX);
  const padY = Math.ceil(invY);

  const sx = Math.max(0, Math.floor(box.minX * invX) - padX);
  const sy = Math.max(0, Math.floor(box.minY * invY) - padY);
  const ex = Math.min(srcW, Math.ceil((box.maxX + 1) * invX) + padX);
  const ey = Math.min(srcH, Math.ceil((box.maxY + 1) * invY) + padY);

  const sw = Math.max(1, ex - sx);
  const sh = Math.max(1, ey - sy);
  return { sx, sy, sw, sh };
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

export async function decodeImage(source: Blob): Promise<ImageBitmap> {
  return createImageBitmap(source);
}

export async function loadImageBitmapFromUrl(
  imageUrl: string,
): Promise<ImageBitmap> {
  const res = await fetch(imageUrl);
  if (!res.ok) {
    throw new Error("Kon origineel beeld niet ophalen om opnieuw te schalen.");
  }
  const blob = await res.blob();
  return decodeImage(blob);
}

/**
 * Render bitmap into targetW x targetH using the given framing settings.
 * Reuses `targetCanvas` if provided (ideal for flicker-free live previews).
 */
export function renderFramedToCanvas(
  bitmap: ImageBitmap,
  targetW: number,
  targetH: number,
  framing: FramingSettings,
  cachedBounds?: ContentBounds | null,
  targetCanvas?: HTMLCanvasElement,
): HTMLCanvasElement {
  const canvas = targetCanvas ?? document.createElement("canvas");
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context niet beschikbaar.");

  ctx.clearRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (!framing.enabled) {
    const scale = Math.min(targetW / bitmap.width, targetH / bitmap.height);
    const drawW = Math.max(1, Math.round(bitmap.width * scale));
    const drawH = Math.max(1, Math.round(bitmap.height * scale));
    const offsetX = Math.round((targetW - drawW) / 2);
    const offsetY = Math.round((targetH - drawH) / 2);
    ctx.drawImage(bitmap, offsetX, offsetY, drawW, drawH);
    return canvas;
  }

  const bounds =
    cachedBounds ?? detectContentBounds(bitmap, framing.noiseFilter);
  const padPx = Math.min(targetW, targetH) * framing.padding;
  const innerW = Math.max(1, targetW - 2 * padPx);
  const innerH = Math.max(1, targetH - 2 * padPx);

  const baseScale = Math.min(innerW / bounds.sw, innerH / bounds.sh);
  const scale = baseScale * framing.zoom;
  const drawW = Math.max(1, bounds.sw * scale);
  const drawH = Math.max(1, bounds.sh * scale);

  const baseX = (targetW - drawW) / 2;
  const baseY =
    framing.align === "bottom"
      ? targetH - padPx - drawH
      : (targetH - drawH) / 2;

  const drawX = baseX + framing.offsetX * targetW;
  const drawY = baseY + framing.offsetY * targetH;

  ctx.drawImage(
    bitmap,
    bounds.sx,
    bounds.sy,
    bounds.sw,
    bounds.sh,
    drawX,
    drawY,
    drawW,
    drawH,
  );

  return canvas;
}

export interface GeneratedVariants {
  thumb: File;
  pot: File;
  potWidth: number;
  potHeight: number;
}

export async function generateImageVariantsFromBitmap(
  bitmap: ImageBitmap,
  widthUnits: number,
  heightUnits: number,
  framing?: FramingSettings | null,
  cachedBounds?: ContentBounds | null,
): Promise<GeneratedVariants> {
  const activeFraming = normalizeFraming(framing);
  const bounds = activeFraming.enabled
    ? (cachedBounds ?? detectContentBounds(bitmap, activeFraming.noiseFilter))
    : null;

  // Thumbnail: when framing is enabled, match the exact unit aspect ratio so cards reflect the framing;
  // otherwise fit the original bitmap aspect ratio within THUMB_MAX_PX.
  let thumbW: number;
  let thumbH: number;
  if (activeFraming.enabled) {
    const dims = computeUnitFrameDimensions(
      widthUnits,
      heightUnits,
      THUMB_MAX_PX,
    );
    thumbW = dims.width;
    thumbH = dims.height;
  } else {
    const thumbScale = Math.min(
      1,
      THUMB_MAX_PX / Math.max(bitmap.width, bitmap.height),
    );
    thumbW = Math.max(1, Math.round(bitmap.width * thumbScale));
    thumbH = Math.max(1, Math.round(bitmap.height * thumbScale));
  }

  const thumbCanvas = renderFramedToCanvas(
    bitmap,
    thumbW,
    thumbH,
    activeFraming,
    bounds,
  );

  let thumbBlob: Blob;
  try {
    thumbBlob = await canvasToBlob(thumbCanvas, "image/webp", 0.85);
  } catch {
    thumbBlob = await canvasToBlob(thumbCanvas, "image/png");
  }

  // POT texture: exact power-of-two dimensions based on unit width/height
  const potDims = computePotDimensions(widthUnits, heightUnits);
  const potCanvas = renderFramedToCanvas(
    bitmap,
    potDims.width,
    potDims.height,
    activeFraming,
    bounds,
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
}

export async function generateImageVariants(
  source: Blob,
  widthUnits: number,
  heightUnits: number,
  framing?: FramingSettings | null,
): Promise<GeneratedVariants> {
  const bitmap = await decodeImage(source);
  try {
    return await generateImageVariantsFromBitmap(
      bitmap,
      widthUnits,
      heightUnits,
      framing,
    );
  } finally {
    bitmap.close();
  }
}

export async function generateImageVariantsFromUrl(
  imageUrl: string,
  widthUnits: number,
  heightUnits: number,
  framing?: FramingSettings | null,
): Promise<GeneratedVariants> {
  const bitmap = await loadImageBitmapFromUrl(imageUrl);
  try {
    return await generateImageVariantsFromBitmap(
      bitmap,
      widthUnits,
      heightUnits,
      framing,
    );
  } finally {
    bitmap.close();
  }
}
