export const UNIT_BASE_PX = 1024;
export const MIN_POT_PX = 256;
export const MAX_POT_PX = 4096;
export const THUMB_MAX_PX = 400;

export function nextPowerOfTwo(value: number): number {
  const safe = Math.max(1, value);
  return Math.pow(2, Math.ceil(Math.log2(safe)));
}

/**
 * Compute Power-Of-Two texture dimensions from unit width/height.
 * 1x1 -> 1024x1024, 2x1 -> 2048x1024, 3x1 -> 4096x1024, 4x3 -> 4096x4096.
 * Scales down proportionally by powers of 2 if either side exceeds MAX_POT_PX.
 */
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

export function stripExtension(filename: string): string {
  const dotIdx = filename.lastIndexOf(".");
  return dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
}

export function getThumbKey(r2Key: string): string {
  return `thumbs/${stripExtension(r2Key)}.webp`;
}

export function getPotKey(r2Key: string): string {
  return `pot/${stripExtension(r2Key)}.png`;
}
