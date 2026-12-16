import * as THREE from "three";
import type {
  Box3D,
  BoxFace,
  FacePlacement,
  ProjectorConfig,
  QuadCorners,
  QuadPoint,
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
    const rad = THREE.MathUtils.degToRad(box.rotY);
    const quat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rad,
    );
    const center = new THREE.Vector3(
      box.position.x,
      box.position.y + 0.5,
      box.position.z,
    );

    for (const face of ALL_FACES) {
      const def = FACE_LOCAL_CORNERS[face];
      const worldNormal = new THREE.Vector3(...def.normal).applyQuaternion(quat);
      const faceCenterWorld = worldNormal
        .clone()
        .multiplyScalar(0.5)
        .add(center);

      // Backface culling from projector viewpoint
      const toCam = camPos.clone().sub(faceCenterWorld);
      if (worldNormal.dot(toCam) <= 0.01) continue;

      let behindCamera = false;
      const basePts: QuadPoint[] = [];
      for (const localPt of def.corners) {
        const worldPt = new THREE.Vector3(...localPt)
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
