import * as THREE from "three";
import type {
  Box3D,
  BoxFace,
  FacePlacement,
  ProjectorConfig,
  QuadCorners,
  QuadPoint,
  Vec3,
} from "../types";

export const STAGE_ASPECT = 16 / 9;

export const DEFAULT_PROJECTOR: ProjectorConfig = {
  position: { x: 0, y: 2.2, z: 6.2 },
  target: { x: 0, y: 0.8, z: 0 },
  fov: 38,
};

export const FACE_LABELS: Record<BoxFace, string> = {
  front: "Voor",
  right: "Rechts",
  back: "Achter",
  left: "Links",
  top: "Boven",
};

export const ALL_FACES: BoxFace[] = ["front", "right", "back", "left", "top"];

export function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function faceKey(boxId: string, face: BoxFace): string {
  return `${boxId}:${face}`;
}

export function parseFaceKey(
  key: string | null,
): { boxId: string; face: BoxFace } | null {
  if (!key) return null;
  const idx = key.lastIndexOf(":");
  if (idx <= 0) return null;
  const boxId = key.slice(0, idx);
  const face = key.slice(idx + 1) as BoxFace;
  if (!ALL_FACES.includes(face)) return null;
  return { boxId, face };
}

export function getBoxSize(box: Pick<Box3D, "size">): Vec3 {
  return {
    x: box.size?.x && box.size.x > 0 ? box.size.x : 1,
    y: box.size?.y && box.size.y > 0 ? box.size.y : 1,
    z: box.size?.z && box.size.z > 0 ? box.size.z : 1,
  };
}

export function getFaceDimensions(
  box: Pick<Box3D, "size">,
  face: BoxFace,
): { width: number; height: number } {
  const { x, y, z } = getBoxSize(box);
  if (face === "front" || face === "back") return { width: x, height: y };
  if (face === "left" || face === "right") return { width: z, height: y };
  return { width: x, height: z };
}

export function formatBoxSize(size: Vec3): string {
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  if (size.z === 1) return `${fmt(size.x)}×${fmt(size.y)}`;
  return `${fmt(size.x)}×${fmt(size.y)}×${fmt(size.z)}`;
}

export interface MergeCandidate {
  primaryBox: Box3D;
  otherBox: Box3D;
  otherIndex: number;
  axis: "x" | "y" | "z";
  mergedSize: Vec3;
  mergedPosition: Vec3;
  mergedRotY: number;
  anchorMode: "average" | "primary" | "other";
  distance: number;
}

function normalizeAngleDeg(deg: number): number {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a === -180) a = 180;
  return a;
}

function signedAngleDiffMod180(aDeg: number, bDeg: number): number {
  return (((bDeg - aDeg) % 180) + 270) % 180 - 90;
}

function angleDiffMod180(aDeg: number, bDeg: number): number {
  return Math.abs(signedAngleDiffMod180(aDeg, bDeg));
}

function averageAngleMod180(aDeg: number, bDeg: number): number {
  const delta = signedAngleDiffMod180(aDeg, bDeg);
  return Math.round(normalizeAngleDeg(aDeg + delta * 0.5));
}

/**
 * Returns true when a box should stay anchored during a merge:
 * either it is already a merged (non-1×1×1) box, or other boxes are resting on top of it.
 */
export function isBoxAnchored(
  box: Box3D,
  allBoxes: Box3D[],
  excludeBoxId?: string,
): boolean {
  const s = getBoxSize(box);
  if (s.x !== 1 || s.y !== 1 || s.z !== 1) return true;

  const rad = THREE.MathUtils.degToRad(box.rotY);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const topY = box.position.y + s.y;

  for (const other of allBoxes) {
    if (other.id === box.id || other.id === excludeBoxId) continue;
    if (Math.abs(other.position.y - topY) > 0.25) continue;
    const so = getBoxSize(other);
    const wx = other.position.x - box.position.x;
    const wz = other.position.z - box.position.z;
    const lx = wx * cos - wz * sin;
    const lz = wx * sin + wz * cos;
    if (
      Math.abs(lx) < (s.x + so.x) * 0.5 + 0.15 &&
      Math.abs(lz) < (s.z + so.z) * 0.5 + 0.15
    ) {
      return true;
    }
  }
  return false;
}

export interface TryMergeOptions {
  maxAngleDiff?: number;
  maxGap?: number;
  maxPerpOffset?: number;
}

/**
 * Evaluates whether two boxes `boxA` and `boxB` can be combined into a single
 * merged box. Handles:
 * - Angle averaging (rounded to integer degrees) when both are free or both anchored
 * - Pulling positions toward each other when not flush
 * - Keeping an anchored box (already merged or supporting stacked boxes) fixed
 *   while moving the free box flush against it
 */
export function tryMergeBoxPair(
  boxA: Box3D,
  boxB: Box3D,
  allBoxes: Box3D[],
  options: TryMergeOptions = {},
): MergeCandidate | null {
  if (boxA.id === boxB.id) return null;

  const maxAngleDiff = options.maxAngleDiff ?? 45;
  const maxGap = options.maxGap ?? 0.8;
  const maxPerpOffset = options.maxPerpOffset ?? 0.6;

  if (angleDiffMod180(boxA.rotY, boxB.rotY) > maxAngleDiff) return null;

  const anchoredA = isBoxAnchored(boxA, allBoxes, boxB.id);
  const anchoredB = isBoxAnchored(boxB, allBoxes, boxA.id);

  let anchorMode: "average" | "primary" | "other" = "average";
  let mergedRotY = averageAngleMod180(boxA.rotY, boxB.rotY);

  if (anchoredA && !anchoredB) {
    anchorMode = "primary";
    mergedRotY = Math.round(normalizeAngleDeg(boxA.rotY));
  } else if (anchoredB && !anchoredA) {
    anchorMode = "other";
    mergedRotY = Math.round(normalizeAngleDeg(boxB.rotY));
  }

  const sa = getBoxSize(boxA);
  const sb = getBoxSize(boxB);
  const rad = THREE.MathUtils.degToRad(mergedRotY);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const centerA = {
    x: boxA.position.x,
    y: boxA.position.y + sa.y * 0.5,
    z: boxA.position.z,
  };
  const centerB = {
    x: boxB.position.x,
    y: boxB.position.y + sb.y * 0.5,
    z: boxB.position.z,
  };

  const wx = centerB.x - centerA.x;
  const wy = centerB.y - centerA.y;
  const wz = centerB.z - centerA.z;

  // World delta rotated into the merged frame
  // Local +X in world = (cos, 0, -sin); Local +Z in world = (sin, 0, cos)
  const lx = wx * cos - wz * sin;
  const ly = wy;
  const lz = wx * sin + wz * cos;

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const otherIndex = allBoxes.findIndex((b) => b.id === boxB.id);

  const matches: MergeCandidate[] = [];

  // 1. Side-by-side along local X (width)
  if (
    Math.abs(sa.y - sb.y) < 0.05 &&
    Math.abs(sa.z - sb.z) < 0.05 &&
    Math.abs(ly) <= Math.min(0.45, maxPerpOffset) &&
    Math.abs(lz) <= maxPerpOffset
  ) {
    const expected = (sa.x + sb.x) * 0.5;
    const gap = Math.abs(Math.abs(lx) - expected);
    if (gap <= maxGap) {
      const dir = lx >= 0 ? 1 : -1;
      let newX: number;
      let newY: number;
      let newZ: number;
      if (anchorMode === "primary") {
        const shift = dir * (sb.x * 0.5);
        newX = round2(boxA.position.x + shift * cos);
        newZ = round2(boxA.position.z - shift * sin);
        newY = round2(boxA.position.y);
      } else if (anchorMode === "other") {
        const shift = -dir * (sa.x * 0.5);
        newX = round2(boxB.position.x + shift * cos);
        newZ = round2(boxB.position.z - shift * sin);
        newY = round2(boxB.position.y);
      } else {
        const midX = (centerA.x + centerB.x) * 0.5;
        const midZ = (centerA.z + centerB.z) * 0.5;
        const shift = dir * (sb.x - sa.x) * 0.25;
        newX = round2(midX + shift * cos);
        newZ = round2(midZ - shift * sin);
        newY = round2((boxA.position.y + boxB.position.y) * 0.5);
      }
      matches.push({
        primaryBox: boxA,
        otherBox: boxB,
        otherIndex,
        axis: "x",
        mergedSize: { x: round2(sa.x + sb.x), y: sa.y, z: sa.z },
        mergedPosition: { x: newX, y: Math.max(0, newY), z: newZ },
        mergedRotY,
        anchorMode,
        distance: Math.hypot(gap, ly, lz),
      });
    }
  }

  // 2. Stacked along local Y (height)
  if (
    Math.abs(sa.x - sb.x) < 0.05 &&
    Math.abs(sa.z - sb.z) < 0.05 &&
    Math.abs(lx) <= maxPerpOffset &&
    Math.abs(lz) <= maxPerpOffset
  ) {
    const expected = (sa.y + sb.y) * 0.5;
    const gap = Math.abs(Math.abs(ly) - expected);
    if (gap <= maxGap) {
      let newX: number;
      let newY: number;
      let newZ: number;
      if (anchorMode === "primary") {
        newX = round2(boxA.position.x);
        newZ = round2(boxA.position.z);
        newY = ly >= 0 ? round2(boxA.position.y) : round2(boxA.position.y - sb.y);
      } else if (anchorMode === "other") {
        newX = round2(boxB.position.x);
        newZ = round2(boxB.position.z);
        newY = ly <= 0 ? round2(boxB.position.y) : round2(boxB.position.y - sa.y);
      } else {
        newX = round2((boxA.position.x + boxB.position.x) * 0.5);
        newZ = round2((boxA.position.z + boxB.position.z) * 0.5);
        newY = round2(Math.min(boxA.position.y, boxB.position.y));
      }
      matches.push({
        primaryBox: boxA,
        otherBox: boxB,
        otherIndex,
        axis: "y",
        mergedSize: { x: sa.x, y: round2(sa.y + sb.y), z: sa.z },
        mergedPosition: { x: newX, y: Math.max(0, newY), z: newZ },
        mergedRotY,
        anchorMode,
        distance: Math.hypot(lx, gap, lz),
      });
    }
  }

  // 3. Front-to-back along local Z (depth)
  if (
    Math.abs(sa.x - sb.x) < 0.05 &&
    Math.abs(sa.y - sb.y) < 0.05 &&
    Math.abs(lx) <= maxPerpOffset &&
    Math.abs(ly) <= Math.min(0.45, maxPerpOffset)
  ) {
    const expected = (sa.z + sb.z) * 0.5;
    const gap = Math.abs(Math.abs(lz) - expected);
    if (gap <= maxGap) {
      const dir = lz >= 0 ? 1 : -1;
      let newX: number;
      let newY: number;
      let newZ: number;
      if (anchorMode === "primary") {
        const shift = dir * (sb.z * 0.5);
        newX = round2(boxA.position.x + shift * sin);
        newZ = round2(boxA.position.z + shift * cos);
        newY = round2(boxA.position.y);
      } else if (anchorMode === "other") {
        const shift = -dir * (sa.z * 0.5);
        newX = round2(boxB.position.x + shift * sin);
        newZ = round2(boxB.position.z + shift * cos);
        newY = round2(boxB.position.y);
      } else {
        const midX = (centerA.x + centerB.x) * 0.5;
        const midZ = (centerA.z + centerB.z) * 0.5;
        const shift = dir * (sb.z - sa.z) * 0.25;
        newX = round2(midX + shift * sin);
        newZ = round2(midZ + shift * cos);
        newY = round2((boxA.position.y + boxB.position.y) * 0.5);
      }
      matches.push({
        primaryBox: boxA,
        otherBox: boxB,
        otherIndex,
        axis: "z",
        mergedSize: { x: sa.x, y: sa.y, z: round2(sa.z + sb.z) },
        mergedPosition: { x: newX, y: Math.max(0, newY), z: newZ },
        mergedRotY,
        anchorMode,
        distance: Math.hypot(lx, ly, gap),
      });
    }
  }

  if (matches.length === 0) return null;
  matches.sort((a, b) => a.distance - b.distance);
  return matches[0];
}

/**
 * Finds adjacent boxes with a matching orientation that can be merged with
 * `box` into a single larger box (e.g., two 1×1×1 boxes side-by-side → 2×1×1).
 */
export function findMergeableNeighbors(
  box: Box3D,
  allBoxes: Box3D[],
): MergeCandidate[] {
  const candidates: MergeCandidate[] = [];
  for (const other of allBoxes) {
    if (other.id === box.id) continue;
    const cand = tryMergeBoxPair(box, other, allBoxes, {
      maxAngleDiff: 25,
      maxGap: 0.55,
      maxPerpOffset: 0.4,
    });
    if (cand) candidates.push(cand);
  }
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates;
}

export function createZeroWarp(): QuadCorners {
  return [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
}

export function generateSpatialStarterBoxes(): Box3D[] {
  return [
    {
      id: makeId("box"),
      label: "1",
      position: { x: -2.1, y: 0, z: 0.6 },
      rotY: 28,
    },
    {
      id: makeId("box"),
      label: "2",
      position: { x: -0.3, y: 0, z: -0.8 },
      rotY: -15,
    },
    {
      id: makeId("box"),
      label: "3",
      position: { x: -0.3, y: 1, z: -0.8 },
      rotY: 20,
    },
    {
      id: makeId("box"),
      label: "4",
      position: { x: 1.5, y: 0, z: 0.2 },
      rotY: 45,
    },
    {
      id: makeId("box"),
      label: "5",
      position: { x: 2.3, y: 0, z: -1.4 },
      rotY: -35,
    },
  ];
}

// Local 1x1x1 cube corners for each face in [TL, TR, BR, BL] order
// Cube is centered at (0, 0, 0) with size 1x1x1 (so bottom is y=-0.5, top is y=+0.5)
const FACE_LOCAL_CORNERS: Record<
  BoxFace,
  {
    normal: [number, number, number];
    corners: [
      [number, number, number],
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ];
  }
> = {
  front: {
    normal: [0, 0, 1],
    corners: [
      [-0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5],
      [0.5, -0.5, 0.5],
      [-0.5, -0.5, 0.5],
    ],
  },
  back: {
    normal: [0, 0, -1],
    corners: [
      [0.5, 0.5, -0.5],
      [-0.5, 0.5, -0.5],
      [-0.5, -0.5, -0.5],
      [0.5, -0.5, -0.5],
    ],
  },
  right: {
    normal: [1, 0, 0],
    corners: [
      [0.5, 0.5, 0.5],
      [0.5, 0.5, -0.5],
      [0.5, -0.5, -0.5],
      [0.5, -0.5, 0.5],
    ],
  },
  left: {
    normal: [-1, 0, 0],
    corners: [
      [-0.5, 0.5, -0.5],
      [-0.5, 0.5, 0.5],
      [-0.5, -0.5, 0.5],
      [-0.5, -0.5, -0.5],
    ],
  },
  top: {
    normal: [0, 1, 0],
    corners: [
      [-0.5, 0.5, -0.5],
      [0.5, 0.5, -0.5],
      [0.5, 0.5, 0.5],
      [-0.5, 0.5, 0.5],
    ],
  },
};

export interface ProjectedFaceQuad {
  key: string;
  boxId: string;
  boxLabel: string;
  face: BoxFace;
  baseQuad: QuadCorners; // pure 3D projection [0..1]^2
  quad: QuadCorners; // baseQuad + faceWarps offset
  depth: number; // distance from projector camera (for back-to-front sorting)
  placement: FacePlacement | null;
}

/**
 * Projects all front-facing faces of every 1x1x1 Box3D through the virtual
 * projector camera into normalized [0..1]^2 screen coordinates, applies any
 * per-face 4-point calibration offsets, and sorts back-to-front for painter's
 * occlusion in the Beamer view & Beamer output.
 */
export function projectBoxesForBeamer(
  boxes: Box3D[],
  projector: ProjectorConfig,
  placements: FacePlacement[],
  aspect = STAGE_ASPECT,
): ProjectedFaceQuad[] {
  const cam = new THREE.PerspectiveCamera(projector.fov, aspect, 0.1, 100);
  cam.position.set(
    projector.position.x,
    projector.position.y,
    projector.position.z,
  );
  cam.lookAt(projector.target.x, projector.target.y, projector.target.z);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const placementMap = new Map<string, FacePlacement>();
  for (const p of placements) {
    placementMap.set(faceKey(p.boxId, p.face), p);
  }

  const results: ProjectedFaceQuad[] = [];
  const camPos = cam.position;

  for (let bIdx = 0; bIdx < boxes.length; bIdx++) {
    const box = boxes[bIdx];
    const { x: sx, y: sy, z: sz } = getBoxSize(box);
    const rad = THREE.MathUtils.degToRad(box.rotY);
    const quat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rad,
    );
    const center = new THREE.Vector3(
      box.position.x,
      box.position.y + sy * 0.5,
      box.position.z,
    );

    for (const face of ALL_FACES) {
      const def = FACE_LOCAL_CORNERS[face];
      const worldNormal = new THREE.Vector3(...def.normal).applyQuaternion(quat);
      const faceCenterLocal = new THREE.Vector3(
        def.normal[0] * sx * 0.5,
        def.normal[1] * sy * 0.5,
        def.normal[2] * sz * 0.5,
      );
      const faceCenterWorld = faceCenterLocal
        .applyQuaternion(quat)
        .add(center);

      // Backface culling from projector viewpoint
      const toCam = camPos.clone().sub(faceCenterWorld);
      if (worldNormal.dot(toCam) <= 0.01) continue;

      let behindCamera = false;
      const basePts: QuadPoint[] = [];
      for (const localPt of def.corners) {
        const worldPt = new THREE.Vector3(
          localPt[0] * sx,
          localPt[1] * sy,
          localPt[2] * sz,
        )
          .applyQuaternion(quat)
          .add(center);
        const viewPt = worldPt.clone().applyMatrix4(cam.matrixWorldInverse);
        if (viewPt.z >= -0.05) {
          behindCamera = true;
          break;
        }
        const ndc = worldPt.project(cam);
        basePts.push({
          x: (ndc.x + 1) * 0.5,
          y: (1 - ndc.y) * 0.5,
        });
      }
      if (behindCamera || basePts.length !== 4) continue;

      const baseQuad = basePts as QuadCorners;
      const warpOffset = box.faceWarps?.[face];
      const quad: QuadCorners = warpOffset
        ? [
            { x: baseQuad[0].x + warpOffset[0].x, y: baseQuad[0].y + warpOffset[0].y },
            { x: baseQuad[1].x + warpOffset[1].x, y: baseQuad[1].y + warpOffset[1].y },
            { x: baseQuad[2].x + warpOffset[2].x, y: baseQuad[2].y + warpOffset[2].y },
            { x: baseQuad[3].x + warpOffset[3].x, y: baseQuad[3].y + warpOffset[3].y },
          ]
        : baseQuad;

      const key = faceKey(box.id, face);
      results.push({
        key,
        boxId: box.id,
        boxLabel: box.label || String(bIdx + 1),
        face,
        baseQuad,
        quad,
        depth: faceCenterWorld.distanceTo(camPos),
        placement: placementMap.get(key) ?? null,
      });
    }
  }

  // Sort farthest -> nearest so closer boxes cleanly occlude farther ones
  results.sort((a, b) => b.depth - a.depth);
  return results;
}

/**
 * Exact projective homogeneous weights (w0, w1, w2, w3) for a convex quad
 * [TL, TR, BR, BL] so WebGL interpolates texture coordinates with true
 * perspective (no diagonal affine kink).
 */
export function computeProjectiveWeights(
  quad: QuadCorners,
): [number, number, number, number] {
  const [p0, p1, p2, p3] = quad;
  const dx1 = p2.x - p0.x;
  const dy1 = p2.y - p0.y;
  const dx2 = p3.x - p1.x;
  const dy2 = p3.y - p1.y;

  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-7) return [1, 1, 1, 1];

  const px = p1.x - p0.x;
  const py = p1.y - p0.y;
  const s = (px * dy2 - py * dx2) / denom;
  const t = (px * dy1 - py * dx1) / denom;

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
