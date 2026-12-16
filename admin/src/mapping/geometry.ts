import type { BoxDef, QuadCorners, ScenePlacement } from "../types";

export const STAGE_ASPECT = 16 / 9;
export const STAGE_PADDING = 0.06;

export interface StageLayout {
  originX: number; // normalized [0..1]
  originY: number; // normalized [0..1]
  cellW: number; // normalized width of 1 unit
  cellH: number; // normalized height of 1 unit
}

/**
 * Computes normalized [0..1] cell dimensions inside a 16:9 projection stage
 * so that every 1x1 box is visually square (1:1 aspect ratio).
 */
export function computeStageLayout(
  gridCols: number,
  gridRows: number,
  aspect = STAGE_ASPECT,
): StageLayout {
  const usableW = 1 - STAGE_PADDING * 2;
  const usableH = 1 - STAGE_PADDING * 2;

  // For a visually square cell on a canvas of aspect W/H:
  // (cellW * W) === (cellH * H)  =>  cellW = cellH / aspect
  const cellHFromHeight = usableH / Math.max(1, gridRows);
  const cellHFromWidth = (usableW * aspect) / Math.max(1, gridCols);
  const cellH = Math.min(cellHFromHeight, cellHFromWidth);
  const cellW = cellH / aspect;

  const totalW = cellW * gridCols;
  const totalH = cellH * gridRows;
  const originX = (1 - totalW) / 2;
  const originY = (1 - totalH) / 2;

  return { originX, originY, cellW, cellH };
}

export function createDefaultQuad(
  x: number,
  y: number,
  gridCols: number,
  gridRows: number,
): QuadCorners {
  const { originX, originY, cellW, cellH } = computeStageLayout(
    gridCols,
    gridRows,
  );
  const x0 = originX + x * cellW;
  const y0 = originY + y * cellH;
  const x1 = x0 + cellW;
  const y1 = y0 + cellH;
  return [
    { x: x0, y: y0 }, // TL
    { x: x1, y: y0 }, // TR
    { x: x1, y: y1 }, // BR
    { x: x0, y: y1 }, // BL
  ];
}

export function unitToNormalized(
  x: number,
  y: number,
  gridCols: number,
  gridRows: number,
): { x: number; y: number } {
  const { originX, originY, cellW, cellH } = computeStageLayout(
    gridCols,
    gridRows,
  );
  return {
    x: originX + x * cellW,
    y: originY + y * cellH,
  };
}

export function normalizedToUnit(
  nx: number,
  ny: number,
  gridCols: number,
  gridRows: number,
): { x: number; y: number } {
  const { originX, originY, cellW, cellH } = computeStageLayout(
    gridCols,
    gridRows,
  );
  return {
    x: (nx - originX) / cellW,
    y: (ny - originY) / cellH,
  };
}

/**
 * Translates a box's quad by the normalized delta corresponding to moving
 * its unit coordinates by (dx, dy), preserving any custom corner warping.
 */
export function translateQuadByUnits(
  quad: QuadCorners,
  dxUnits: number,
  dyUnits: number,
  gridCols: number,
  gridRows: number,
): QuadCorners {
  const { cellW, cellH } = computeStageLayout(gridCols, gridRows);
  const dx = dxUnits * cellW;
  const dy = dyUnits * cellH;
  return [
    { x: quad[0].x + dx, y: quad[0].y + dy },
    { x: quad[1].x + dx, y: quad[1].y + dy },
    { x: quad[2].x + dx, y: quad[2].y + dy },
    { x: quad[3].x + dx, y: quad[3].y + dy },
  ];
}

export function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createBoxAt(
  x: number,
  y: number,
  gridCols: number,
  gridRows: number,
  indexLabel?: string,
): BoxDef {
  return {
    id: makeId("box"),
    label: indexLabel,
    x,
    y,
    quad: createDefaultQuad(x, y, gridCols, gridRows),
  };
}

export function generateCheckerboardBoxes(
  gridCols: number,
  gridRows: number,
): BoxDef[] {
  const boxes: BoxDef[] = [];
  let n = 1;
  for (let y = 0; y < gridRows; y++) {
    for (let x = 0; x < gridCols; x++) {
      if ((x + y) % 2 === 0) {
        boxes.push(createBoxAt(x, y, gridCols, gridRows, String(n++)));
      }
    }
  }
  return boxes;
}

export function generateFullWallBoxes(
  gridCols: number,
  gridRows: number,
): BoxDef[] {
  const boxes: BoxDef[] = [];
  let n = 1;
  for (let y = 0; y < gridRows; y++) {
    for (let x = 0; x < gridCols; x++) {
      boxes.push(createBoxAt(x, y, gridCols, gridRows, String(n++)));
    }
  }
  return boxes;
}

export function generatePyramidBoxes(
  gridCols: number,
  gridRows: number,
): BoxDef[] {
  const boxes: BoxDef[] = [];
  let n = 1;
  const centerX = (gridCols - 1) / 2;
  for (let y = 0; y < gridRows; y++) {
    const rowWidth = Math.min(gridCols, (y + 1) * 2);
    const startX = Math.max(0, Math.round(centerX - (rowWidth - 1) / 2));
    const endX = Math.min(gridCols - 1, startX + rowWidth - 1);
    for (let x = startX; x <= endX; x++) {
      boxes.push(createBoxAt(x, y, gridCols, gridRows, String(n++)));
    }
  }
  return boxes;
}

export interface BoxSliceMatch {
  placement: ScenePlacement;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/**
 * Finds the topmost ScenePlacement covering a 1x1 box at (box.x, box.y)
 * and computes the UV sub-rectangle [u0..u1, v0..v1] of that placement's image
 * that belongs on this box.
 */
export function resolveBoxSlice(
  box: BoxDef,
  placements: ScenePlacement[],
): BoxSliceMatch | null {
  const cx = box.x + 0.5;
  const cy = box.y + 0.5;

  // Iterate from end (topmost) to start
  for (let i = placements.length - 1; i >= 0; i--) {
    const p = placements[i];
    if (
      cx >= p.x &&
      cx <= p.x + p.spanW &&
      cy >= p.y &&
      cy <= p.y + p.spanH
    ) {
      let u0 = (box.x - p.x) / p.spanW;
      let u1 = (box.x + 1 - p.x) / p.spanW;
      let v0 = (box.y - p.y) / p.spanH;
      let v1 = (box.y + 1 - p.y) / p.spanH;

      if (p.flipX) {
        const nu0 = 1 - u1;
        const nu1 = 1 - u0;
        u0 = nu0;
        u1 = nu1;
      }
      if (p.flipY) {
        const nv0 = 1 - v1;
        const nv1 = 1 - v0;
        v0 = nv0;
        v1 = nv1;
      }

      return { placement: p, u0, v0, u1, v1 };
    }
  }
  return null;
}

/**
 * Computes exact projective homogeneous weights (w0, w1, w2, w3) for a convex
 * quad [TL, TR, BR, BL] so WebGL interpolates texture coordinates with true
 * perspective (no diagonal affine kink).
 */
export function computeProjectiveWeights(
  quad: QuadCorners,
): [number, number, number, number] {
  const [p0, p1, p2, p3] = quad;
  // Diagonal 1: p0 -> p2
  const dx1 = p2.x - p0.x;
  const dy1 = p2.y - p0.y;
  // Diagonal 2: p1 -> p3
  const dx2 = p3.x - p1.x;
  const dy2 = p3.y - p1.y;

  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-7) return [1, 1, 1, 1];

  const px = p1.x - p0.x;
  const py = p1.y - p0.y;
  const s = (px * dy2 - py * dx2) / denom; // along p0 -> p2
  const t = (px * dy1 - py * dx1) / denom; // along p1 -> p3

  if (s <= 0.01 || s >= 0.99 || t <= 0.01 || t >= 0.99) {
    return [1, 1, 1, 1];
  }

  return [1 / s, 1 / t, 1 / (1 - s), 1 / (1 - t)];
}

export function pointInQuad(
  px: number,
  py: number,
  quad: QuadCorners,
): boolean {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const xi = quad[i].x;
    const yi = quad[i].y;
    const xj = quad[j].x;
    const yj = quad[j].y;
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
