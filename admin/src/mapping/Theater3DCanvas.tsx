import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  Box3D,
  BoxFace,
  FacePlacement,
  Item,
  ProjectorConfig,
} from "../types";
import {
  faceKey,
  getBoxSize,
  getFaceDimensions,
  STAGE_ASPECT,
} from "./geometry";

export type CameraPreset = "orbit" | "top";

interface Theater3DCanvasProps {
  boxes: Box3D[];
  projector: ProjectorConfig;
  placements: FacePlacement[];
  itemsById: Map<number, Item>;
  mode: "setup" | "calibrate" | "scene";
  placeOnFloor: boolean;
  snapFloor: boolean;
  cameraPreset: CameraPreset;
  showTestPattern: boolean;
  selectedBoxId: string | null;
  selectedFaceKey: string | null;
  combineMode?: boolean;
  combineFirstBoxId?: string | null;
  hoverFace?: { boxId: string; face: BoxFace } | null;
  isDraggingItem?: boolean;
  hasActiveBrush?: boolean;
  onSelectBox: (boxId: string | null) => void;
  onCombineBoxClick?: (boxId: string, shiftKey: boolean) => void;
  onMoveBox: (boxId: string, x: number, z: number) => void;
  onPlaceBoxAt: (x: number, z: number) => void;
  onFaceClick: (boxId: string, face: BoxFace) => void;
  onFaceDrop: (boxId: string, face: BoxFace, itemId: number) => void;
  onHoverFaceChange?: (info: { boxId: string; face: BoxFace } | null) => void;
  className?: string;
}

// Three.js BoxGeometry material index order: [+X, -X, +Y, -Y, +Z, -Z]
const MATERIAL_INDEX_TO_FACE: (BoxFace | null)[] = [
  "right",
  "left",
  "top",
  null,
  "front",
  "back",
];

function createTestPatternTexture(
  label: string,
  faceW = 1,
  faceH = 1,
): THREE.CanvasTexture {
  const cols = Math.max(1, Math.round(faceW * 4));
  const rows = Math.max(1, Math.round(faceH * 4));
  const c = document.createElement("canvas");
  c.width = Math.min(1024, Math.max(256, Math.round(faceW * 256)));
  c.height = Math.min(1024, Math.max(256, Math.round(faceH * 256)));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#0b0c0e";
  ctx.fillRect(0, 0, c.width, c.height);

  // Unit-proportional grid
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2;
  for (let i = 1; i < cols; i++) {
    const p = (i / cols) * c.width;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, c.height);
    ctx.stroke();
  }
  for (let j = 1; j < rows; j++) {
    const p = (j / rows) * c.height;
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(c.width, p);
    ctx.stroke();
  }

  // Diagonals
  ctx.strokeStyle = "rgba(255,255,255,0.65)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(c.width, c.height);
  ctx.moveTo(c.width, 0);
  ctx.lineTo(0, c.height);
  ctx.stroke();

  // Outer border
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, c.width - 8, c.height - 8);

  // Label badge
  const badgeW = Math.min(c.width - 32, Math.max(112, label.length * 14 + 32));
  const badgeH = 40;
  ctx.fillStyle = "rgba(0,0,0,0.78)";
  ctx.fillRect(
    (c.width - badgeW) / 2,
    (c.height - badgeH) / 2,
    badgeW,
    badgeH,
  );
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 20px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, c.width / 2, c.height / 2);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFaceHighlightTexture(strong: boolean): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;

  ctx.clearRect(0, 0, size, size);

  if (strong) {
    // High-contrast drop-target highlight
    ctx.fillStyle = "rgba(56, 189, 248, 0.36)";
    ctx.fillRect(0, 0, size, size);

    // Subtle inner glow frame
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 18;
    ctx.strokeRect(9, 9, size - 18, size - 18);

    // Crisp bright white inner border
    ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, size - 36, size - 36);

    // Corner brackets
    const bLen = 42;
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 8;
    ctx.beginPath();
    // TL
    ctx.moveTo(4, bLen);
    ctx.lineTo(4, 4);
    ctx.lineTo(bLen, 4);
    // TR
    ctx.moveTo(size - bLen, 4);
    ctx.lineTo(size - 4, 4);
    ctx.lineTo(size - 4, bLen);
    // BR
    ctx.moveTo(size - 4, size - bLen);
    ctx.lineTo(size - 4, size - 4);
    ctx.lineTo(size - bLen, size - 4);
    // BL
    ctx.moveTo(bLen, size - 4);
    ctx.lineTo(4, size - 4);
    ctx.lineTo(4, size - bLen);
    ctx.stroke();

    // Center drop crosshair
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(size / 2 - 18, size / 2);
    ctx.lineTo(size / 2 + 18, size / 2);
    ctx.moveTo(size / 2, size / 2 - 18);
    ctx.lineTo(size / 2, size / 2 + 18);
    ctx.stroke();
  } else {
    // Subtle hover highlight in scene mode
    ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(56, 189, 248, 0.9)";
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, size - 10, size - 10);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildFrustumLines(projector: ProjectorConfig): THREE.LineSegments {
  const cam = new THREE.PerspectiveCamera(projector.fov, STAGE_ASPECT, 0.35, 9.5);
  cam.position.set(
    projector.position.x,
    projector.position.y,
    projector.position.z,
  );
  cam.lookAt(projector.target.x, projector.target.y, projector.target.z);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const cornersNDC = [
    [-1, 1, -1],
    [1, 1, -1],
    [1, -1, -1],
    [-1, -1, -1],
    [-1, 1, 1],
    [1, 1, 1],
    [1, -1, 1],
    [-1, -1, 1],
  ];
  const worldPts = cornersNDC.map(([x, y, z]) =>
    new THREE.Vector3(x, y, z).unproject(cam),
  );

  const edges = [
    // near
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
    // far
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 4],
    // rays
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];

  const positions = new Float32Array(edges.length * 2 * 3);
  edges.forEach(([a, b], i) => {
    const pa = worldPts[a];
    const pb = worldPts[b];
    const off = i * 6;
    positions[off + 0] = pa.x;
    positions[off + 1] = pa.y;
    positions[off + 2] = pa.z;
    positions[off + 3] = pb.x;
    positions[off + 4] = pb.y;
    positions[off + 5] = pb.z;
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.38,
  });
  return new THREE.LineSegments(geo, mat);
}

export function Theater3DCanvas({
  boxes,
  projector,
  placements,
  itemsById,
  mode,
  placeOnFloor,
  snapFloor,
  cameraPreset,
  showTestPattern,
  selectedBoxId,
  selectedFaceKey,
  combineMode = false,
  combineFirstBoxId = null,
  hoverFace = null,
  isDraggingItem = false,
  hasActiveBrush = false,
  onSelectBox,
  onCombineBoxClick,
  onMoveBox,
  onPlaceBoxAt,
  onFaceClick,
  onFaceDrop,
  onHoverFaceChange,
  className,
}: Theater3DCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const propsRef = useRef({
    boxes,
    projector,
    placements,
    itemsById,
    mode,
    placeOnFloor,
    snapFloor,
    showTestPattern,
    selectedBoxId,
    selectedFaceKey,
    combineMode,
    combineFirstBoxId,
    hoverFace,
    isDraggingItem,
    hasActiveBrush,
    onSelectBox,
    onCombineBoxClick,
    onMoveBox,
    onPlaceBoxAt,
    onFaceClick,
    onFaceDrop,
    onHoverFaceChange,
  });
  propsRef.current = {
    boxes,
    projector,
    placements,
    itemsById,
    mode,
    placeOnFloor,
    snapFloor,
    showTestPattern,
    selectedBoxId,
    selectedFaceKey,
    combineMode,
    combineFirstBoxId,
    hoverFace,
    isDraggingItem,
    hasActiveBrush,
    onSelectBox,
    onCombineBoxClick,
    onMoveBox,
    onPlaceBoxAt,
    onFaceClick,
    onFaceDrop,
    onHoverFaceChange,
  };

  const sceneRefs = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    boxesGroup: THREE.Group;
    projectorGroup: THREE.Group;
    floorMesh: THREE.Mesh;
    textureCache: Map<string, THREE.Texture>;
    testTexCache: Map<string, THREE.CanvasTexture>;
    syncScene: () => void;
    syncHoverHighlight: (
      target: { boxId: string; face: BoxFace } | null,
      strong: boolean,
    ) => void;
  } | null>(null);

  // Initialize Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 450);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d0e11);

    const camera = new THREE.PerspectiveCamera(
      45,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 450),
      0.1,
      100,
    );
    camera.position.set(4.5, 4.2, 6.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.7, 0);
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.minDistance = 2;
    controls.maxDistance = 24;
    controls.update();

    // Lighting for architectural 3D legibility of unmapped box surfaces
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e2028, 0.85);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(5, 9, 6);
    scene.add(dir);

    const fill = new THREE.DirectionalLight(0x94a3b8, 0.35);
    fill.position.set(-6, 4, -5);
    scene.add(fill);

    // Room floor + grid (12m x 12m, 1m units)
    const floorGeo = new THREE.PlaneGeometry(14, 14);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x13151a,
      roughness: 0.95,
      metalness: 0.0,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.002;
    scene.add(floorMesh);

    const grid = new THREE.GridHelper(12, 12, 0x3f4352, 0x232630);
    scene.add(grid);

    const boxesGroup = new THREE.Group();
    scene.add(boxesGroup);

    const projectorGroup = new THREE.Group();
    scene.add(projectorGroup);

    const textureCache = new Map<string, THREE.Texture>();
    const testTexCache = new Map<string, THREE.CanvasTexture>();
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");

    const getTexture = (
      url: string,
      fallbackUrl?: string,
      flipX?: boolean,
      flipY?: boolean,
    ): THREE.Texture => {
      const cacheKey = `${url}|${flipX ? 1 : 0}|${flipY ? 1 : 0}`;
      const existing = textureCache.get(cacheKey);
      if (existing) return existing;

      const applyOrientation = (t: THREE.Texture) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(flipX ? -1 : 1, flipY ? -1 : 1);
        t.offset.set(flipX ? 1 : 0, flipY ? 1 : 0);
        t.needsUpdate = true;
      };

      const tex = loader.load(
        url,
        (loaded) => applyOrientation(loaded),
        undefined,
        () => {
          if (fallbackUrl && fallbackUrl !== url) {
            loader.load(fallbackUrl, (fbLoaded) => {
              tex.image = fbLoaded.image;
              applyOrientation(tex);
            });
          }
        },
      );
      applyOrientation(tex);
      textureCache.set(cacheKey, tex);
      return tex;
    };

    const getTestTex = (
      label: string,
      faceW = 1,
      faceH = 1,
    ): THREE.CanvasTexture => {
      const key = `${label}|${faceW}x${faceH}`;
      const existing = testTexCache.get(key);
      if (existing) return existing;
      const tex = createTestPatternTexture(label, faceW, faceH);
      testTexCache.set(key, tex);
      return tex;
    };

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const edgesGeo = new THREE.EdgesGeometry(boxGeo);

    // Dedicated high-contrast face hover / drag-drop highlight overlay
    const highlightPlaneGeo = new THREE.PlaneGeometry(1, 1);
    const dragHighlightTex = createFaceHighlightTexture(true);
    const hoverHighlightTex = createFaceHighlightTexture(false);
    const highlightMat = new THREE.MeshBasicMaterial({
      map: dragHighlightTex,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const highlightMesh = new THREE.Mesh(highlightPlaneGeo, highlightMat);
    highlightMesh.renderOrder = 10;
    const hoverHighlightGroup = new THREE.Group();
    hoverHighlightGroup.visible = false;
    hoverHighlightGroup.add(highlightMesh);
    scene.add(hoverHighlightGroup);

    const syncHoverHighlight = (
      target: { boxId: string; face: BoxFace } | null,
      strong: boolean,
    ) => {
      const p = propsRef.current;
      if (!target || p.mode !== "scene") {
        hoverHighlightGroup.visible = false;
        return;
      }
      const box = p.boxes.find((b) => b.id === target.boxId);
      if (!box) {
        hoverHighlightGroup.visible = false;
        return;
      }

      const { x: sx, y: sy, z: sz } = getBoxSize(box);
      hoverHighlightGroup.position.set(
        box.position.x,
        box.position.y + sy * 0.5,
        box.position.z,
      );
      hoverHighlightGroup.rotation.set(0, THREE.MathUtils.degToRad(box.rotY), 0);

      const eps = 0.01;
      highlightMesh.rotation.set(0, 0, 0);
      switch (target.face) {
        case "front":
          highlightMesh.position.set(0, 0, sz * 0.5 + eps);
          highlightMesh.scale.set(sx, sy, 1);
          break;
        case "back":
          highlightMesh.position.set(0, 0, -(sz * 0.5 + eps));
          highlightMesh.rotation.y = Math.PI;
          highlightMesh.scale.set(sx, sy, 1);
          break;
        case "right":
          highlightMesh.position.set(sx * 0.5 + eps, 0, 0);
          highlightMesh.rotation.y = Math.PI / 2;
          highlightMesh.scale.set(sz, sy, 1);
          break;
        case "left":
          highlightMesh.position.set(-(sx * 0.5 + eps), 0, 0);
          highlightMesh.rotation.y = -Math.PI / 2;
          highlightMesh.scale.set(sz, sy, 1);
          break;
        case "top":
          highlightMesh.position.set(0, sy * 0.5 + eps, 0);
          highlightMesh.rotation.x = -Math.PI / 2;
          highlightMesh.scale.set(sx, sz, 1);
          break;
      }

      const desiredTex = strong ? dragHighlightTex : hoverHighlightTex;
      if (highlightMat.map !== desiredTex) {
        highlightMat.map = desiredTex;
        highlightMat.needsUpdate = true;
      }
      hoverHighlightGroup.visible = true;
    };

    const syncScene = () => {
      const p = propsRef.current;

      // Rebuild boxes group
      while (boxesGroup.children.length > 0) {
        const child = boxesGroup.children[0];
        boxesGroup.remove(child);
      }

      const placementMap = new Map<string, FacePlacement>();
      for (const pl of p.placements) {
        placementMap.set(faceKey(pl.boxId, pl.face), pl);
      }

      p.boxes.forEach((box, idx) => {
        const { x: sx, y: sy, z: sz } = getBoxSize(box);
        const group = new THREE.Group();
        group.position.set(
          box.position.x,
          box.position.y + sy * 0.5,
          box.position.z,
        );
        group.rotation.y = THREE.MathUtils.degToRad(box.rotY);
        group.userData = { boxId: box.id };

        const label = box.label || String(idx + 1);
        const isBoxSelected = box.id === p.selectedBoxId;
        const isCombineFirst = box.id === p.combineFirstBoxId;

        const materials: THREE.Material[] = MATERIAL_INDEX_TO_FACE.map(
          (face) => {
            if (!face) {
              return new THREE.MeshStandardMaterial({
                color: 0x16171c,
                roughness: 0.9,
              });
            }
            const fKey = faceKey(box.id, face);
            const pl = placementMap.get(fKey);
            const item = pl ? p.itemsById.get(pl.itemId) : undefined;
            const isFaceSelected = fKey === p.selectedFaceKey;

            if (p.showTestPattern) {
              const dims = getFaceDimensions(box, face);
              const sizeTag =
                dims.width !== 1 || dims.height !== 1
                  ? ` ${dims.width}×${dims.height}`
                  : "";
              return new THREE.MeshBasicMaterial({
                map: getTestTex(`#${label}${sizeTag}`, dims.width, dims.height),
                color: isFaceSelected || isBoxSelected ? 0xfef08a : 0xffffff,
              });
            }

            if (item && pl) {
              const tex = getTexture(
                item.potUrl || item.imageUrl,
                item.imageUrl,
                pl.flipX,
                pl.flipY,
              );
              return new THREE.MeshBasicMaterial({
                map: tex,
                transparent: (pl.opacity ?? 1) < 1,
                opacity: pl.opacity ?? 1,
              });
            }

            return new THREE.MeshStandardMaterial({
              color: isFaceSelected
                ? 0x3b4860
                : isBoxSelected
                  ? 0x353844
                  : 0x262932,
              roughness: 0.82,
              metalness: 0.05,
            });
          },
        );

        const mesh = new THREE.Mesh(boxGeo, materials);
        mesh.scale.set(sx, sy, sz);
        mesh.userData = { boxId: box.id };
        group.add(mesh);

        const edgeMat = new THREE.LineBasicMaterial({
          color: isCombineFirst
            ? 0x38bdf8
            : isBoxSelected
              ? 0xfacc15
              : 0x64748b,
        });
        const wire = new THREE.LineSegments(edgesGeo, edgeMat);
        wire.scale.set(sx + 0.004, sy + 0.004, sz + 0.004);
        group.add(wire);

        boxesGroup.add(group);
      });

      // Rebuild virtual projector indicator + beam frustum
      while (projectorGroup.children.length > 0) {
        const child = projectorGroup.children[0];
        projectorGroup.remove(child);
      }

      const projBodyGroup = new THREE.Group();
      projBodyGroup.position.set(
        p.projector.position.x,
        p.projector.position.y,
        p.projector.position.z,
      );
      projBodyGroup.lookAt(
        p.projector.target.x,
        p.projector.target.y,
        p.projector.target.z,
      );

      const bodyMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.22, 0.36),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 }),
      );
      projBodyGroup.add(bodyMesh);

      const lensMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.07, 0.08, 0.12, 16),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
      );
      lensMesh.rotation.x = Math.PI / 2;
      lensMesh.position.z = 0.2;
      projBodyGroup.add(lensMesh);

      projectorGroup.add(projBodyGroup);
      projectorGroup.add(buildFrustumLines(p.projector));
    };

    sceneRefs.current = {
      renderer,
      scene,
      camera,
      controls,
      boxesGroup,
      projectorGroup,
      floorMesh,
      textureCache,
      testTexCache,
      syncScene,
      syncHoverHighlight,
    };

    syncScene();

    // Raycasting & 3D interaction
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let draggingBox: {
      boxId: string;
      plane: THREE.Plane;
      offset: THREE.Vector3;
    } | null = null;
    let pointerDownPos = { x: 0, y: 0 };

    const updateNdc = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    };

    const raycastBoxes = () => {
      raycaster.setFromCamera(pointerNdc, camera);
      const meshes: THREE.Object3D[] = [];
      boxesGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) meshes.push(obj);
      });
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) return null;
      const hit = hits[0];
      const boxId = hit.object.userData?.boxId as string | undefined;
      const matIndex = hit.face?.materialIndex ?? -1;
      const face = MATERIAL_INDEX_TO_FACE[matIndex] ?? null;
      if (!boxId) return null;
      return { boxId, face, point: hit.point };
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      updateNdc(e.clientX, e.clientY);
      const p = propsRef.current;

      if (p.mode === "setup") {
        if (p.combineMode || e.shiftKey) {
          return;
        }
        if (p.placeOnFloor) {
          raycaster.setFromCamera(pointerNdc, camera);
          const floorHits = raycaster.intersectObject(floorMesh, false);
          if (floorHits.length > 0) {
            const pt = floorHits[0].point;
            const x = p.snapFloor
              ? Math.round(pt.x * 2) / 2
              : Math.round(pt.x * 20) / 20;
            const z = p.snapFloor
              ? Math.round(pt.z * 2) / 2
              : Math.round(pt.z * 20) / 20;
            p.onPlaceBoxAt(x, z);
          }
          return;
        }

        const hit = raycastBoxes();
        if (hit) {
          p.onSelectBox(hit.boxId);
          const box = p.boxes.find((b) => b.id === hit.boxId);
          if (box) {
            const boxSize = getBoxSize(box);
            const plane = new THREE.Plane(
              new THREE.Vector3(0, 1, 0),
              -(box.position.y + boxSize.y * 0.5),
            );
            const hitPlanePt = new THREE.Vector3();
            raycaster.setFromCamera(pointerNdc, camera);
            if (raycaster.ray.intersectPlane(plane, hitPlanePt)) {
              draggingBox = {
                boxId: box.id,
                plane,
                offset: new THREE.Vector3(
                  box.position.x - hitPlanePt.x,
                  0,
                  box.position.z - hitPlanePt.z,
                ),
              };
              controls.enabled = false;
            }
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      updateNdc(e.clientX, e.clientY);
      const p = propsRef.current;

      if (draggingBox) {
        raycaster.setFromCamera(pointerNdc, camera);
        const pt = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(draggingBox.plane, pt)) {
          let nx = pt.x + draggingBox.offset.x;
          let nz = pt.z + draggingBox.offset.z;
          if (p.snapFloor) {
            nx = Math.round(nx * 2) / 2;
            nz = Math.round(nz * 2) / 2;
          } else {
            nx = Math.round(nx * 20) / 20;
            nz = Math.round(nz * 20) / 20;
          }
          nx = Math.max(-6, Math.min(6, nx));
          nz = Math.max(-6, Math.min(6, nz));
          p.onMoveBox(draggingBox.boxId, nx, nz);
        }
        return;
      }

      if (p.mode === "scene") {
        const hit = raycastBoxes();
        const nextHover =
          hit && hit.face ? { boxId: hit.boxId, face: hit.face } : null;
        syncHoverHighlight(
          nextHover,
          Boolean(p.isDraggingItem || p.hasActiveBrush),
        );
        p.onHoverFaceChange?.(nextHover);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (draggingBox) {
        draggingBox = null;
        controls.enabled = true;
        return;
      }

      const dist = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y,
      );
      if (dist > 6) return; // was an orbit drag, not a click

      updateNdc(e.clientX, e.clientY);
      const p = propsRef.current;
      const hit = raycastBoxes();

      if (p.mode === "scene") {
        if (hit && hit.face) {
          p.onFaceClick(hit.boxId, hit.face);
        }
      } else if (p.mode === "setup") {
        if (p.combineMode || e.shiftKey) {
          if (hit) {
            p.onCombineBoxClick?.(hit.boxId, e.shiftKey);
          }
          return;
        }
        if (!p.placeOnFloor && !hit) {
          p.onSelectBox(null);
        }
      }
    };

    const onDragOver = (e: DragEvent) => {
      if (propsRef.current.mode !== "scene") return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
      updateNdc(e.clientX, e.clientY);
      const hit = raycastBoxes();
      const nextHover =
        hit && hit.face ? { boxId: hit.boxId, face: hit.face } : null;
      syncHoverHighlight(nextHover, true);
      propsRef.current.onHoverFaceChange?.(nextHover);
    };

    const onDragLeave = (e: DragEvent) => {
      if (e.target !== domEl) return;
      syncHoverHighlight(null, false);
      propsRef.current.onHoverFaceChange?.(null);
    };

    const onDrop = (e: DragEvent) => {
      if (propsRef.current.mode !== "scene") return;
      e.preventDefault();
      syncHoverHighlight(null, false);
      const rawId = e.dataTransfer?.getData("text/ruimtes-item-id");
      const itemId = Number(rawId);
      if (!itemId) {
        propsRef.current.onHoverFaceChange?.(null);
        return;
      }
      updateNdc(e.clientX, e.clientY);
      const hit = raycastBoxes();
      if (hit && hit.face) {
        propsRef.current.onFaceDrop(hit.boxId, hit.face, itemId);
      }
      propsRef.current.onHoverFaceChange?.(null);
    };

    const domEl = renderer.domElement;
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    domEl.addEventListener("dragover", onDragOver);
    domEl.addEventListener("dragleave", onDragLeave);
    domEl.addEventListener("drop", onDrop);

    let animId = 0;
    const animate = () => {
      animId = window.requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 450;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      window.cancelAnimationFrame(animId);
      ro.disconnect();
      domEl.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      domEl.removeEventListener("dragover", onDragOver);
      domEl.removeEventListener("dragleave", onDragLeave);
      domEl.removeEventListener("drop", onDrop);
      controls.dispose();
      boxGeo.dispose();
      edgesGeo.dispose();
      highlightPlaneGeo.dispose();
      highlightMat.dispose();
      dragHighlightTex.dispose();
      hoverHighlightTex.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      for (const tex of textureCache.values()) tex.dispose();
      for (const tex of testTexCache.values()) tex.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
  }, []);

  // Re-sync 3D objects whenever state changes
  useEffect(() => {
    sceneRefs.current?.syncScene();
  }, [
    boxes,
    projector,
    placements,
    itemsById,
    showTestPattern,
    selectedBoxId,
    selectedFaceKey,
    combineFirstBoxId,
  ]);

  // Keep hover/drag face highlight in sync with React state
  useEffect(() => {
    sceneRefs.current?.syncHoverHighlight(
      hoverFace ?? null,
      Boolean(isDraggingItem || hasActiveBrush),
    );
  }, [hoverFace, isDraggingItem, hasActiveBrush, boxes, mode]);

  // Switch camera preset (3D Orbit vs Top-Down)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    if (cameraPreset === "top") {
      refs.camera.position.set(0, 11, 0.05);
      refs.controls.target.set(0, 0, 0);
      refs.controls.update();
    } else {
      refs.camera.position.set(4.5, 4.2, 6.8);
      refs.controls.target.set(0, 0.7, 0);
      refs.controls.update();
    }
  }, [cameraPreset]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ width: "100%", height: "100%" }}
    />
  );
}
