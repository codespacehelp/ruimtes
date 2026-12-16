import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Box,
  Check,
  Combine,
  Compass,
  Copy,
  Crosshair,
  ExternalLink,
  FlipHorizontal,
  FlipVertical,
  Grid,
  Image as ImageIcon,
  Layers,
  MapPin,
  Plus,
  Projector,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import {
  createScene,
  createSetup,
  deleteScene,
  deleteSetup,
  fetchSetupDetail,
  fetchSetups,
  updateScene,
  updateSetup,
} from "../api/client";
import { useFacets, useItems } from "../api/queries";
import type {
  Box3D,
  BoxFace,
  FacePlacement,
  Item,
  ProjectorConfig,
  QuadCorners,
  Scene,
  Setup,
} from "../types";
import { QuadWarpCanvas } from "./QuadWarpCanvas";
import { Theater3DCanvas, type CameraPreset } from "./Theater3DCanvas";
import {
  createZeroWarp,
  DEFAULT_PROJECTOR,
  FACE_LABELS,
  faceKey,
  findMergeableNeighbors,
  formatBoxSize,
  generateSpatialStarterBoxes,
  getBoxSize,
  getFaceDimensions,
  makeId,
  parseFaceKey,
  pointInQuad,
  projectBoxesForBeamer,
  tryMergeBoxPair,
  type MergeCandidate,
} from "./geometry";
import {
  createMappingChannel,
  type LiveMappingState,
  type MappingChannelMessage,
} from "./sync";

type WorkspaceMode = "setup" | "calibrate" | "scene";
type StageView = "orbit" | "top" | "beamer";

const EMPTY_FILTERS = {
  q: "",
  tags: [] as string[],
  colors: [] as string[],
  width: "",
  height: "",
};

const CORNER_LABELS = ["TL", "TR", "BR", "BL"] as const;

interface CornerDragState {
  boxId: string;
  face: BoxFace;
  cornerIndex: number;
  startNx: number;
  startNy: number;
  origWarp: QuadCorners;
}

export function MappingWorkspace() {
  const qc = useQueryClient();

  const allItemsQuery = useItems(EMPTY_FILTERS);
  const facetsQuery = useFacets();
  const allItems = allItemsQuery.data?.items ?? [];
  const itemsById = useMemo(() => {
    const map = new Map<number, Item>();
    for (const it of allItems) map.set(it.id, it);
    return map;
  }, [allItems]);

  const setupsQuery = useQuery({
    queryKey: ["mapping-setups"],
    queryFn: fetchSetups,
  });
  const setups = setupsQuery.data?.setups ?? [];

  const [activeSetupId, setActiveSetupId] = useState<number | null>(null);
  const [activeSceneId, setActiveSceneId] = useState<number | null>(null);

  useEffect(() => {
    if (activeSetupId === null && setups.length > 0) {
      setActiveSetupId(setups[0].id);
    } else if (
      activeSetupId !== null &&
      setups.length > 0 &&
      !setups.some((s) => s.id === activeSetupId)
    ) {
      setActiveSetupId(setups[0].id);
    } else if (setups.length === 0) {
      setActiveSetupId(null);
      setActiveSceneId(null);
    }
  }, [setups, activeSetupId]);

  const detailQuery = useQuery({
    queryKey: ["mapping-setup-detail", activeSetupId],
    queryFn: () => fetchSetupDetail(activeSetupId!),
    enabled: activeSetupId !== null,
  });

  const serverSetup: Setup | null = detailQuery.data?.setup ?? null;
  const serverScenes: Scene[] = detailQuery.data?.scenes ?? [];

  // Working state for active setup & scene
  const [setupName, setSetupName] = useState("");
  const [projector, setProjector] = useState<ProjectorConfig>(DEFAULT_PROJECTOR);
  const [boxes, setBoxes] = useState<Box3D[]>([]);
  const [setupDirty, setSetupDirty] = useState(false);

  const [sceneName, setSceneName] = useState("");
  const [sceneBg, setSceneBg] = useState("#000000");
  const [placements, setPlacements] = useState<FacePlacement[]>([]);
  const [sceneDirty, setSceneDirty] = useState(false);

  useEffect(() => {
    if (!serverSetup) return;
    setSetupName(serverSetup.name);
    setProjector(serverSetup.projector ?? DEFAULT_PROJECTOR);
    setBoxes(serverSetup.boxes ?? []);
    setSetupDirty(false);
  }, [serverSetup?.id, serverSetup?.updatedAt]);

  useEffect(() => {
    if (serverScenes.length === 0) {
      setActiveSceneId(null);
      return;
    }
    if (
      activeSceneId === null ||
      !serverScenes.some((s) => s.id === activeSceneId)
    ) {
      setActiveSceneId(serverScenes[0].id);
    }
  }, [serverScenes, activeSceneId]);

  const activeServerScene = useMemo(
    () => serverScenes.find((s) => s.id === activeSceneId) ?? null,
    [serverScenes, activeSceneId],
  );

  useEffect(() => {
    if (!activeServerScene) {
      setSceneName("");
      setSceneBg("#000000");
      setPlacements([]);
      setSceneDirty(false);
      return;
    }
    setSceneName(activeServerScene.name);
    setSceneBg(activeServerScene.background);
    setPlacements(activeServerScene.placements ?? []);
    setSceneDirty(false);
  }, [activeServerScene?.id, activeServerScene?.updatedAt]);

  // Workspace UI state
  const [mode, setMode] = useState<WorkspaceMode>("setup");
  const [stageView, setStageView] = useState<StageView>("orbit");
  const [placeOnFloor, setPlaceOnFloor] = useState(false);
  const [combineMode, setCombineMode] = useState(false);
  const [combineFirstBoxId, setCombineFirstBoxId] = useState<string | null>(
    null,
  );
  const [combineMessage, setCombineMessage] = useState<string | null>(null);
  const [snapFloor, setSnapFloor] = useState(false);
  const [showTestPattern, setShowTestPattern] = useState(false);

  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [selectedFaceKey, setSelectedFaceKey] = useState<string | null>(null);
  const [selectedCornerIdx, setSelectedCornerIdx] = useState<number | null>(
    null,
  );
  const [activeBrushItemId, setActiveBrushItemId] = useState<number | null>(
    null,
  );
  const [hoverFace, setHoverFace] = useState<{
    boxId: string;
    face: BoxFace;
  } | null>(null);
  const [isDraggingItem, setIsDraggingItem] = useState(false);

  // Library sidebar filter (Scene mode)
  const [libSearch, setLibSearch] = useState("");
  const [libSizeFilter, setLibSizeFilter] = useState<string>("all");

  const filteredLibItems = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return allItems.filter((it) => {
      if (libSizeFilter !== "all") {
        if (`${it.width}x${it.height}` !== libSizeFilter) return false;
      }
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.filename.toLowerCase().includes(q) ||
        it.tags.some((t) => t.toLowerCase().includes(q)) ||
        it.colors.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [allItems, libSearch, libSizeFilter]);

  const sizeOptions = useMemo(
    () =>
      (facetsQuery.data?.sizes ?? []).map((s) => ({
        key: `${s.width}x${s.height}`,
        label: `${s.width}×${s.height}`,
      })),
    [facetsQuery.data?.sizes],
  );

  // Projected faces for Beamer-view & Calibration
  const projectedFaces = useMemo(
    () => projectBoxesForBeamer(boxes, projector, placements),
    [boxes, projector, placements],
  );

  // Switch stage view automatically when switching modes
  const handleModeChange = (nextMode: WorkspaceMode) => {
    setMode(nextMode);
    setPlaceOnFloor(false);
    setCombineMode(false);
    setCombineFirstBoxId(null);
    setCombineMessage(null);
    if (nextMode === "calibrate") {
      setStageView("beamer");
    } else if (stageView === "beamer") {
      setStageView("orbit");
    }
  };

  // Live BroadcastChannel sync
  const channelRef = useRef<BroadcastChannel | null>(null);
  const [outputConnected, setOutputConnected] = useState(false);

  const liveState: LiveMappingState = useMemo(
    () => ({
      setupId: activeSetupId,
      setupName,
      projector,
      boxes,
      sceneId: activeSceneId,
      sceneName,
      background: sceneBg,
      placements,
      showTestPattern,
      selectedFaceKey: mode === "calibrate" ? selectedFaceKey : null,
    }),
    [
      activeSetupId,
      setupName,
      projector,
      boxes,
      activeSceneId,
      sceneName,
      sceneBg,
      placements,
      showTestPattern,
      mode,
      selectedFaceKey,
    ],
  );

  const liveStateRef = useRef(liveState);
  liveStateRef.current = liveState;

  useEffect(() => {
    const channel = createMappingChannel();
    if (!channel) return;
    channelRef.current = channel;

    channel.onmessage = (ev: MessageEvent<MappingChannelMessage>) => {
      const msg = ev.data;
      if (msg.type === "OUTPUT_HELLO" || msg.type === "OUTPUT_PING") {
        setOutputConnected(true);
        channel.postMessage({
          type: "STATE_UPDATE",
          payload: liveStateRef.current,
        } satisfies MappingChannelMessage);
      }
    };

    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, []);

  useEffect(() => {
    channelRef.current?.postMessage({
      type: "STATE_UPDATE",
      payload: liveState,
    } satisfies MappingChannelMessage);
  }, [liveState]);

  // Mutations
  const createSetupMut = useMutation({
    mutationFn: createSetup,
    onSuccess: ({ setup, scenes }) => {
      qc.invalidateQueries({ queryKey: ["mapping-setups"] });
      setActiveSetupId(setup.id);
      if (scenes[0]) setActiveSceneId(scenes[0].id);
    },
  });

  const saveSetupMut = useMutation({
    mutationFn: updateSetup,
    onSuccess: ({ setup }) => {
      setSetupDirty(false);
      qc.invalidateQueries({ queryKey: ["mapping-setups"] });
      qc.invalidateQueries({ queryKey: ["mapping-setup-detail", setup.id] });
    },
  });

  const deleteSetupMut = useMutation({
    mutationFn: deleteSetup,
    onSuccess: () => {
      setActiveSetupId(null);
      setActiveSceneId(null);
      qc.invalidateQueries({ queryKey: ["mapping-setups"] });
    },
  });

  const createSceneMut = useMutation({
    mutationFn: createScene,
    onSuccess: ({ scene }) => {
      qc.invalidateQueries({
        queryKey: ["mapping-setup-detail", scene.setupId],
      });
      setActiveSceneId(scene.id);
    },
  });

  const saveSceneMut = useMutation({
    mutationFn: updateScene,
    onSuccess: ({ scene }) => {
      setSceneDirty(false);
      qc.invalidateQueries({
        queryKey: ["mapping-setup-detail", scene.setupId],
      });
    },
  });

  const deleteSceneMut = useMutation({
    mutationFn: deleteScene,
    onSuccess: () => {
      if (activeSetupId) {
        qc.invalidateQueries({
          queryKey: ["mapping-setup-detail", activeSetupId],
        });
      }
      setActiveSceneId(null);
    },
  });

  const handleSaveAll = useCallback(async () => {
    const tasks: Promise<unknown>[] = [];
    if (activeSetupId && setupDirty) {
      tasks.push(
        saveSetupMut.mutateAsync({
          id: activeSetupId,
          name: setupName,
          projector,
          boxes,
        }),
      );
    }
    if (activeSceneId && sceneDirty) {
      tasks.push(
        saveSceneMut.mutateAsync({
          id: activeSceneId,
          name: sceneName,
          background: sceneBg,
          placements,
        }),
      );
    }
    await Promise.all(tasks);
  }, [
    activeSetupId,
    setupDirty,
    setupName,
    projector,
    boxes,
    activeSceneId,
    sceneDirty,
    sceneName,
    sceneBg,
    placements,
    saveSetupMut,
    saveSceneMut,
  ]);

  // Beamer-view corner warp dragging
  const beamerStageRef = useRef<HTMLDivElement | null>(null);
  const [cornerDrag, setCornerDrag] = useState<CornerDragState | null>(null);

  const getBeamerNormalized = (clientX: number, clientY: number) => {
    const el = beamerStageRef.current;
    if (!el) return { nx: 0, ny: 0 };
    const rect = el.getBoundingClientRect();
    return {
      nx: (clientX - rect.left) / Math.max(1, rect.width),
      ny: (clientY - rect.top) / Math.max(1, rect.height),
    };
  };

  useEffect(() => {
    if (!cornerDrag) return;
    const onMove = (e: PointerEvent) => {
      const { nx, ny } = getBeamerNormalized(e.clientX, e.clientY);
      const dx = nx - cornerDrag.startNx;
      const dy = ny - cornerDrag.startNy;

      setBoxes((prev) =>
        prev.map((b) => {
          if (b.id !== cornerDrag.boxId) return b;
          const nextWarp: QuadCorners = [
            { ...cornerDrag.origWarp[0] },
            { ...cornerDrag.origWarp[1] },
            { ...cornerDrag.origWarp[2] },
            { ...cornerDrag.origWarp[3] },
          ];
          nextWarp[cornerDrag.cornerIndex] = {
            x: cornerDrag.origWarp[cornerDrag.cornerIndex].x + dx,
            y: cornerDrag.origWarp[cornerDrag.cornerIndex].y + dy,
          };
          return {
            ...b,
            faceWarps: {
              ...(b.faceWarps ?? {}),
              [cornerDrag.face]: nextWarp,
            },
          };
        }),
      );
      setSetupDirty(true);
    };
    const onUp = () => setCornerDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [cornerDrag]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveAll();
        return;
      }

      if (e.key === "Escape") {
        setActiveBrushItemId(null);
        setPlaceOnFloor(false);
        setCombineMode(false);
        setCombineFirstBoxId(null);
        setCombineMessage(null);
        setSelectedCornerIdx(null);
        return;
      }

      if (e.key === "Backspace" || e.key === "Delete") {
        if (mode === "setup" && selectedBoxId) {
          e.preventDefault();
          setBoxes((prev) => prev.filter((b) => b.id !== selectedBoxId));
          setPlacements((prev) =>
            prev.filter((p) => p.boxId !== selectedBoxId),
          );
          setSelectedBoxId(null);
          setSetupDirty(true);
          setSceneDirty(true);
        } else if (mode === "scene" && selectedFaceKey) {
          const parsed = parseFaceKey(selectedFaceKey);
          if (parsed) {
            e.preventDefault();
            setPlacements((prev) =>
              prev.filter(
                (p) => !(p.boxId === parsed.boxId && p.face === parsed.face),
              ),
            );
            setSceneDirty(true);
          }
        }
        return;
      }

      if (
        mode === "calibrate" &&
        selectedFaceKey &&
        selectedCornerIdx !== null &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        const parsed = parseFaceKey(selectedFaceKey);
        if (!parsed) return;
        e.preventDefault();
        const step = e.shiftKey ? 0.005 : 0.001;
        const dx =
          e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy =
          e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;

        setBoxes((prev) =>
          prev.map((b) => {
            if (b.id !== parsed.boxId) return b;
            const cur = b.faceWarps?.[parsed.face] ?? createZeroWarp();
            const nextWarp: QuadCorners = [
              { ...cur[0] },
              { ...cur[1] },
              { ...cur[2] },
              { ...cur[3] },
            ];
            nextWarp[selectedCornerIdx] = {
              x: nextWarp[selectedCornerIdx].x + dx,
              y: nextWarp[selectedCornerIdx].y + dy,
            };
            return {
              ...b,
              faceWarps: { ...(b.faceWarps ?? {}), [parsed.face]: nextWarp },
            };
          }),
        );
        setSetupDirty(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSaveAll, mode, selectedBoxId, selectedFaceKey, selectedCornerIdx]);

  // 3D Box actions
  const addBoxAt = (
    x: number,
    y: number,
    z: number,
    rotY = 0,
    size?: { x: number; y: number; z: number },
  ) => {
    const created: Box3D = {
      id: makeId("box"),
      label: String(boxes.length + 1),
      position: { x, y, z },
      ...(size && (size.x !== 1 || size.y !== 1 || size.z !== 1)
        ? { size }
        : {}),
      rotY,
    };
    setBoxes((prev) => [...prev, created]);
    setSelectedBoxId(created.id);
    setSetupDirty(true);
  };

  const updateBox = (boxId: string, patch: Partial<Box3D>) => {
    setBoxes((prev) =>
      prev.map((b) => (b.id === boxId ? { ...b, ...patch } : b)),
    );
    setSetupDirty(true);
  };

  const updateBoxSize = (
    boxId: string,
    nextSize: { x: number; y: number; z: number },
  ) => {
    const clamped = {
      x: Math.max(0.5, Math.min(8, Math.round(nextSize.x * 2) / 2)),
      y: Math.max(0.5, Math.min(8, Math.round(nextSize.y * 2) / 2)),
      z: Math.max(0.5, Math.min(8, Math.round(nextSize.z * 2) / 2)),
    };
    const isUnit = clamped.x === 1 && clamped.y === 1 && clamped.z === 1;
    setBoxes((prev) =>
      prev.map((b) =>
        b.id === boxId
          ? {
              ...b,
              size: isUnit ? undefined : clamped,
              faceWarps: undefined,
            }
          : b,
      ),
    );
    setSetupDirty(true);
  };

  const mergeWithNeighbor = useCallback((cand: MergeCandidate) => {
    // When the second box is anchored (already merged or supporting other boxes)
    // and the first is free, keep the anchored box's ID, label & placements intact.
    const keepBox =
      cand.anchorMode === "other" ? cand.otherBox : cand.primaryBox;
    const dropBox =
      cand.anchorMode === "other" ? cand.primaryBox : cand.otherBox;

    setBoxes((prev) =>
      prev
        .filter((b) => b.id !== dropBox.id)
        .map((b) =>
          b.id === keepBox.id
            ? {
                ...b,
                position: cand.mergedPosition,
                size: cand.mergedSize,
                rotY: cand.mergedRotY,
                faceWarps: undefined,
              }
            : b,
        ),
    );
    setPlacements((prev) => prev.filter((p) => p.boxId !== dropBox.id));
    setSelectedBoxId(keepBox.id);
    setCombineMode(false);
    setCombineFirstBoxId(null);
    setSetupDirty(true);
    setSceneDirty(true);
    setCombineMessage(
      `Gecombineerd tot ${formatBoxSize(cand.mergedSize)} (${cand.mergedRotY}°)`,
    );
  }, []);

  // Auto-clear temporary combine feedback banner
  useEffect(() => {
    if (!combineMessage) return;
    const t = window.setTimeout(() => setCombineMessage(null), 4000);
    return () => window.clearTimeout(t);
  }, [combineMessage]);

  const handleCombineBoxClick = useCallback(
    (clickedBoxId: string, shiftKey: boolean) => {
      if (!combineMode && shiftKey) {
        if (!selectedBoxId || selectedBoxId === clickedBoxId) {
          setSelectedBoxId(clickedBoxId);
          return;
        }
        const boxA = boxes.find((b) => b.id === selectedBoxId);
        const boxB = boxes.find((b) => b.id === clickedBoxId);
        if (!boxA || !boxB) return;
        const cand = tryMergeBoxPair(boxA, boxB, boxes);
        if (cand) {
          mergeWithNeighbor(cand);
        } else {
          setCombineMessage(
            `Doos #${boxA.label || "?"} en #${boxB.label || "?"} kunnen niet worden gecombineerd (te ver uit elkaar, te schuin of ongelijke maat).`,
          );
        }
        return;
      }

      if (!combineFirstBoxId) {
        setCombineFirstBoxId(clickedBoxId);
        setSelectedBoxId(clickedBoxId);
        setCombineMessage(null);
        return;
      }

      if (combineFirstBoxId === clickedBoxId) {
        setCombineFirstBoxId(null);
        return;
      }

      const boxA = boxes.find((b) => b.id === combineFirstBoxId);
      const boxB = boxes.find((b) => b.id === clickedBoxId);
      if (!boxA || !boxB) {
        setCombineFirstBoxId(clickedBoxId);
        return;
      }
      const cand = tryMergeBoxPair(boxA, boxB, boxes);
      if (cand) {
        mergeWithNeighbor(cand);
      } else {
        setCombineMessage(
          `Doos #${boxA.label || "?"} en #${boxB.label || "?"} kunnen niet worden gecombineerd (te ver uit elkaar, te schuin of ongelijke maat).`,
        );
      }
    },
    [combineMode, combineFirstBoxId, selectedBoxId, boxes, mergeWithNeighbor],
  );

  const moveBoxXZ = useCallback((boxId: string, x: number, z: number) => {
    setBoxes((prev) =>
      prev.map((b) =>
        b.id === boxId ? { ...b, position: { ...b.position, x, z } } : b,
      ),
    );
    setSetupDirty(true);
  }, []);

  const assignItemToFace = useCallback(
    (boxId: string, face: BoxFace, itemId: number) => {
      setPlacements((prev) => {
        const filtered = prev.filter(
          (p) => !(p.boxId === boxId && p.face === face),
        );
        return [
          ...filtered,
          { id: makeId("pl"), boxId, face, itemId, opacity: 1 },
        ];
      });
      setSelectedFaceKey(faceKey(boxId, face));
      setSceneDirty(true);
      setShowTestPattern(false);
      setIsDraggingItem(false);
      setHoverFace(null);
    },
    [],
  );

  const handleFaceClick = useCallback(
    (boxId: string, face: BoxFace) => {
      if (activeBrushItemId !== null) {
        assignItemToFace(boxId, face, activeBrushItemId);
      } else {
        setSelectedFaceKey(faceKey(boxId, face));
      }
    },
    [activeBrushItemId, assignItemToFace],
  );

  const handleBeamerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const { nx, ny } = getBeamerNormalized(e.clientX, e.clientY);
    const hit = [...projectedFaces]
      .reverse()
      .find((f) => pointInQuad(nx, ny, f.quad));

    if (!hit) {
      setSelectedFaceKey(null);
      setSelectedCornerIdx(null);
      return;
    }

    if (mode === "scene") {
      handleFaceClick(hit.boxId, hit.face);
    } else {
      setSelectedFaceKey(hit.key);
      setSelectedBoxId(hit.boxId);
      setSelectedCornerIdx(null);
    }
  };

  const openOutputWindow = () => {
    const qs = new URLSearchParams({ mode: "output" });
    if (activeSetupId) qs.set("setup", String(activeSetupId));
    if (activeSceneId) qs.set("scene", String(activeSceneId));
    window.open(
      `/?${qs.toString()}`,
      "ruimtes-beamer-output",
      "popup=yes,width=1280,height=720",
    );
  };

  const handleCreateSetup = (
    preset: "spatial" | "empty",
    customName?: string,
  ) => {
    createSetupMut.mutate({
      name:
        customName ||
        (preset === "spatial"
          ? "Ruimtelijke opstelling"
          : `Opstelling ${setups.length + 1}`),
      projector: DEFAULT_PROJECTOR,
      boxes: preset === "spatial" ? generateSpatialStarterBoxes() : [],
    });
  };

  const handleNewSetupPrompt = () => {
    const name = window.prompt(
      "Naam voor de nieuwe 3D-opstelling:",
      `Opstelling ${setups.length + 1}`,
    );
    if (!name || !name.trim()) return;
    handleCreateSetup("spatial", name.trim());
  };

  const handleNewScenePrompt = () => {
    if (!activeSetupId) return;
    const name = window.prompt(
      "Naam voor de nieuwe scène:",
      `Scène ${serverScenes.length + 1}`,
    );
    if (!name || !name.trim()) return;
    createSceneMut.mutate({
      setupId: activeSetupId,
      name: name.trim(),
      background: "#000000",
      placements: [],
    });
  };

  const handleDuplicateScene = () => {
    if (!activeSetupId || !activeServerScene) return;
    createSceneMut.mutate({
      setupId: activeSetupId,
      name: `${sceneName || activeServerScene.name} (kopie)`,
      background: sceneBg,
      placements,
    });
  };

  const selectedBox = useMemo(
    () => boxes.find((b) => b.id === selectedBoxId) ?? null,
    [boxes, selectedBoxId],
  );

  const selectedBoxSize = useMemo(
    () => (selectedBox ? getBoxSize(selectedBox) : { x: 1, y: 1, z: 1 }),
    [selectedBox],
  );

  const mergeCandidates = useMemo(
    () => (selectedBox ? findMergeableNeighbors(selectedBox, boxes) : []),
    [selectedBox, boxes],
  );

  const selectedProjectedFace = useMemo(
    () => projectedFaces.find((f) => f.key === selectedFaceKey) ?? null,
    [projectedFaces, selectedFaceKey],
  );

  const parsedSelectedFace = useMemo(
    () => parseFaceKey(selectedFaceKey),
    [selectedFaceKey],
  );

  const selectedFacePlacement = useMemo(() => {
    if (!parsedSelectedFace) return null;
    return (
      placements.find(
        (p) =>
          p.boxId === parsedSelectedFace.boxId &&
          p.face === parsedSelectedFace.face,
      ) ?? null
    );
  }, [placements, parsedSelectedFace]);

  const selectedFaceItem = selectedFacePlacement
    ? itemsById.get(selectedFacePlacement.itemId) ?? null
    : null;

  const hoverBoxLabel = useMemo(() => {
    if (!hoverFace) return null;
    const idx = boxes.findIndex((b) => b.id === hoverFace.boxId);
    if (idx < 0) return null;
    const box = boxes[idx];
    const dims = getFaceDimensions(box, hoverFace.face);
    const dimText = `${dims.width}×${dims.height}`;
    return `Doos #${box.label || idx + 1} · ${FACE_LABELS[hoverFace.face]} (${dimText})`;
  }, [hoverFace, boxes]);

  const isDirty = setupDirty || sceneDirty;
  const isSaving = saveSetupMut.isPending || saveSceneMut.isPending;

  // Empty starter screen when no setups exist yet
  if (!setupsQuery.isLoading && setups.length === 0) {
    return (
      <div className="mapping-empty-root">
        <div className="mapping-empty-card">
          <div className="mapping-empty-eyebrow">3D Projection Mapping</div>
          <h2 className="mapping-empty-title">Start je virtuele 3D-theater</h2>
          <p className="mapping-empty-desc">
            Plaats <strong>1×1×1-dozen</strong> vrij in de 3D-ruimte, draai ze
            in elke hoek (bv. 45°), stapel ze op elkaar en richt de{" "}
            <strong>virtuele beamer</strong>. Daarbovenop kies je in een{" "}
            <strong>scène</strong> per zichtbaar zijvlak een beeld uit
            Beeldbeheer.
          </p>
          <div className="mapping-empty-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleCreateSetup("spatial")}
              disabled={createSetupMut.isPending}
            >
              <Box size={15} />
              <span>Start met ruimtelijke opstelling (5 dozen)</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => handleCreateSetup("empty")}
              disabled={createSetupMut.isPending}
            >
              <Plus size={15} />
              <span>Lege 3D-ruimte</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mapping-shell">
      {/* Sub-header toolbar */}
      <div className="mapping-toolbar">
        <div className="mapping-selectors">
          <div className="mapping-select-group">
            <span className="mapping-select-label">Opstelling</span>
            <select
              className="mapping-select"
              value={activeSetupId ?? ""}
              onChange={(e) => setActiveSetupId(Number(e.target.value) || null)}
              aria-label="Kies opstelling"
            >
              {setups.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.id === activeSetupId ? boxes.length : s.boxes.length}{" "}
                  dozen)
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-btn mapping-mini-btn"
              onClick={handleNewSetupPrompt}
              title="Nieuwe opstelling"
              aria-label="Nieuwe opstelling"
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="mapping-select-group">
            <span className="mapping-select-label">Scène</span>
            <select
              className="mapping-select"
              value={activeSceneId ?? ""}
              onChange={(e) => setActiveSceneId(Number(e.target.value) || null)}
              aria-label="Kies scène"
              disabled={serverScenes.length === 0}
            >
              {serverScenes.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-btn mapping-mini-btn"
              onClick={handleNewScenePrompt}
              title="Nieuwe scène"
              aria-label="Nieuwe scène"
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              className="icon-btn mapping-mini-btn"
              onClick={handleDuplicateScene}
              title="Scène dupliceren"
              aria-label="Scène dupliceren"
              disabled={!activeServerScene}
            >
              <Copy size={14} />
            </button>
          </div>
        </div>

        {/* 3-phase mode switch */}
        <div className="mapping-mode-tabs" role="tablist" aria-label="Werkmodus">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "setup"}
            className={`mapping-mode-tab ${mode === "setup" ? "is-active" : ""}`}
            onClick={() => handleModeChange("setup")}
          >
            <Box size={14} />
            <span>1. Opstelling</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "calibrate"}
            className={`mapping-mode-tab ${mode === "calibrate" ? "is-active" : ""}`}
            onClick={() => handleModeChange("calibrate")}
          >
            <Crosshair size={14} />
            <span>2. Kalibratie</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "scene"}
            className={`mapping-mode-tab ${mode === "scene" ? "is-active" : ""}`}
            onClick={() => handleModeChange("scene")}
          >
            <ImageIcon size={14} />
            <span>3. Scène</span>
          </button>
        </div>

        {/* Right actions */}
        <div className="mapping-actions">
          <button
            type="button"
            className={`btn mapping-toggle-btn ${showTestPattern ? "is-active" : ""}`}
            onClick={() => setShowTestPattern((v) => !v)}
            title="Kalibratie-testpatroon tonen op 3D-dozen en beamer"
          >
            <Grid size={14} />
            <span>Testpatroon</span>
          </button>

          <button
            type="button"
            className={`btn ${isDirty ? "btn-primary" : ""}`}
            onClick={() => void handleSaveAll()}
            disabled={!isDirty || isSaving}
            title="Wijzigingen opslaan in D1 (Cmd+S)"
          >
            {isDirty ? <Save size={14} /> : <Check size={14} />}
            <span>{isSaving ? "Opslaan…" : isDirty ? "Opslaan" : "Opgeslagen"}</span>
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={openOutputWindow}
            title="Open schoon venster voor tweede scherm / beamer"
          >
            <ExternalLink size={14} />
            <span>Beamer-output</span>
            {outputConnected && (
              <span className="mapping-live-dot" title="Live verbonden" />
            )}
          </button>
        </div>
      </div>

      {/* Main workspace: 3D/Beamer Stage + Context Sidebar */}
      <div className="mapping-body">
        <div className="mapping-stage-column">
          {/* Camera viewpoint bar */}
          <div className="mapping-view-bar">
            <div className="mapping-mode-tabs" role="tablist" aria-label="Camerastandpunt">
              <button
                type="button"
                role="tab"
                aria-selected={stageView === "orbit"}
                className={`mapping-mode-tab ${stageView === "orbit" ? "is-active" : ""}`}
                onClick={() => setStageView("orbit")}
              >
                <Compass size={13} />
                <span>3D Ruimte</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={stageView === "top"}
                className={`mapping-mode-tab ${stageView === "top" ? "is-active" : ""}`}
                onClick={() => setStageView("top")}
              >
                <MapPin size={13} />
                <span>Bovenaanzicht</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={stageView === "beamer"}
                className={`mapping-mode-tab ${stageView === "beamer" ? "is-active" : ""}`}
                onClick={() => setStageView("beamer")}
              >
                <Projector size={13} />
                <span>Beamer-view</span>
              </button>
            </div>

            {hoverBoxLabel && mode === "scene" && (
              <span
                className={`mapping-hover-pill ${isDraggingItem ? "is-dropping" : ""}`}
              >
                {isDraggingItem ? `Loslaten op ${hoverBoxLabel}` : hoverBoxLabel}
              </span>
            )}

            {mode === "setup" && (combineMode || combineMessage) && (
              <span className="mapping-hover-pill is-dropping">
                {combineMessage
                  ? combineMessage
                  : combineFirstBoxId
                    ? `Doos #${boxes.find((b) => b.id === combineFirstBoxId)?.label || "?"} gekozen — klik op een tweede doos om te combineren`
                    : "Combineer-modus: klik op de 1e doos"}
              </span>
            )}
          </div>

          <div className="mapping-stage-frame">
            {stageView === "beamer" ? (
              <div
                ref={beamerStageRef}
                className="mapping-stage"
                onPointerDown={handleBeamerPointerDown}
                onDragOver={(e) => {
                  if (mode !== "scene") return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  const { nx, ny } = getBeamerNormalized(e.clientX, e.clientY);
                  const hit = [...projectedFaces]
                    .reverse()
                    .find((f) => pointInQuad(nx, ny, f.quad));
                  setHoverFace(
                    hit ? { boxId: hit.boxId, face: hit.face } : null,
                  );
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget === e.target) {
                    setHoverFace(null);
                  }
                }}
                onDrop={(e) => {
                  if (mode !== "scene") return;
                  e.preventDefault();
                  const itemId = Number(
                    e.dataTransfer.getData("text/ruimtes-item-id"),
                  );
                  setHoverFace(null);
                  setIsDraggingItem(false);
                  if (!itemId) return;
                  const { nx, ny } = getBeamerNormalized(e.clientX, e.clientY);
                  const hit = [...projectedFaces]
                    .reverse()
                    .find((f) => pointInQuad(nx, ny, f.quad));
                  if (hit) assignItemToFace(hit.boxId, hit.face, itemId);
                }}
              >
                <QuadWarpCanvas
                  faces={projectedFaces}
                  itemsById={itemsById}
                  background={sceneBg}
                  showTestPattern={showTestPattern}
                  showEmptyFaces={true}
                  selectedFaceKey={selectedFaceKey}
                  className="mapping-gl-canvas"
                />

                <svg
                  className="mapping-overlay-svg"
                  viewBox="0 0 1000 562.5"
                  preserveAspectRatio="none"
                >
                  {projectedFaces.map((f) => {
                    const pts = f.quad
                      .map(
                        (p) =>
                          `${(p.x * 1000).toFixed(1)},${(p.y * 562.5).toFixed(1)}`,
                      )
                      .join(" ");
                    const cx =
                      ((f.quad[0].x + f.quad[1].x + f.quad[2].x + f.quad[3].x) /
                        4) *
                      1000;
                    const cy =
                      ((f.quad[0].y + f.quad[1].y + f.quad[2].y + f.quad[3].y) /
                        4) *
                      562.5;
                    const isSelected = f.key === selectedFaceKey;
                    const isHovered =
                      mode === "scene" &&
                      hoverFace?.boxId === f.boxId &&
                      hoverFace?.face === f.face;
                    return (
                      <g key={f.key}>
                        <polygon
                          points={pts}
                          fill={
                            isHovered
                              ? isDraggingItem
                                ? "rgba(56, 189, 248, 0.36)"
                                : "rgba(56, 189, 248, 0.16)"
                              : "transparent"
                          }
                          stroke={
                            isHovered
                              ? "#38bdf8"
                              : isSelected
                                ? "#facc15"
                                : mode === "calibrate"
                                  ? "rgba(56, 189, 248, 0.7)"
                                  : "rgba(255, 255, 255, 0.25)"
                          }
                          strokeWidth={
                            isHovered
                              ? isDraggingItem
                                ? 4
                                : 2.5
                              : isSelected
                                ? 2.2
                                : 1.1
                          }
                        />
                        {(mode === "calibrate" ||
                          (isHovered && isDraggingItem)) && (
                          <text
                            x={cx}
                            y={cy + 4}
                            textAnchor="middle"
                            fontSize={isHovered && isDraggingItem ? "13" : "11"}
                            fontWeight={isHovered && isDraggingItem ? "700" : "400"}
                            fontFamily="ui-monospace, monospace"
                            fill={
                              isHovered && isDraggingItem
                                ? "#ffffff"
                                : isSelected
                                  ? "#facc15"
                                  : "rgba(255,255,255,0.8)"
                            }
                          >
                            #{f.boxLabel}·{FACE_LABELS[f.face]}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* 4-point millimeter warp handles in Calibrate mode */}
                {mode === "calibrate" &&
                  selectedProjectedFace &&
                  selectedProjectedFace.quad.map((pt, cornerIdx) => {
                    const box = boxes.find(
                      (b) => b.id === selectedProjectedFace.boxId,
                    );
                    const curWarp =
                      box?.faceWarps?.[selectedProjectedFace.face] ??
                      createZeroWarp();
                    const isCornerSel = selectedCornerIdx === cornerIdx;
                    return (
                      <button
                        key={`${selectedProjectedFace.key}-c-${cornerIdx}`}
                        type="button"
                        className={`mapping-corner-handle ${isCornerSel ? "is-selected" : ""}`}
                        style={{
                          left: `${pt.x * 100}%`,
                          top: `${pt.y * 100}%`,
                        }}
                        title={`Hoek ${CORNER_LABELS[cornerIdx]} fijn bijstellen`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const { nx, ny } = getBeamerNormalized(
                            e.clientX,
                            e.clientY,
                          );
                          setSelectedCornerIdx(cornerIdx);
                          setCornerDrag({
                            boxId: selectedProjectedFace.boxId,
                            face: selectedProjectedFace.face,
                            cornerIndex: cornerIdx,
                            startNx: nx,
                            startNy: ny,
                            origWarp: curWarp,
                          });
                        }}
                      >
                        <span>{CORNER_LABELS[cornerIdx]}</span>
                      </button>
                    );
                  })}
              </div>
            ) : (
              <div className="mapping-stage mapping-stage-3d">
                <Theater3DCanvas
                  boxes={boxes}
                  projector={projector}
                  placements={placements}
                  itemsById={itemsById}
                  mode={mode}
                  placeOnFloor={mode === "setup" && placeOnFloor}
                  snapFloor={snapFloor}
                  cameraPreset={stageView as CameraPreset}
                  showTestPattern={showTestPattern}
                  selectedBoxId={selectedBoxId}
                  selectedFaceKey={selectedFaceKey}
                  combineMode={mode === "setup" && combineMode}
                  combineFirstBoxId={mode === "setup" ? combineFirstBoxId : null}
                  hoverFace={hoverFace}
                  isDraggingItem={isDraggingItem}
                  hasActiveBrush={activeBrushItemId !== null}
                  onSelectBox={setSelectedBoxId}
                  onCombineBoxClick={handleCombineBoxClick}
                  onMoveBox={moveBoxXZ}
                  onPlaceBoxAt={(x, z) => {
                    addBoxAt(x, 0, z, 0);
                    setPlaceOnFloor(false);
                  }}
                  onFaceClick={handleFaceClick}
                  onFaceDrop={assignItemToFace}
                  onHoverFaceChange={setHoverFace}
                />
              </div>
            )}
          </div>

          <div className="mapping-stage-hint">
            {stageView !== "beamer" && mode === "setup" && (
              <span>
                Sleep een doos vrij over de vloer, draai de camera door naast de
                dozen te slepen. Gebruik <strong>Combineer 2 dozen</strong> (of{" "}
                <strong>Shift+klik</strong> op een tweede doos) om twee
                naastgelegen dozen samen te voegen.
              </span>
            )}
            {stageView === "beamer" && mode === "calibrate" && (
              <span>
                Beamer-standpunt (16:9). Pas rechts de virtuele beamer aan, of
                klik een zichtbaar zijvlak aan om de 4 hoeken (TL, TR, BR, BL) op
                de millimeter bij te trekken.
              </span>
            )}
            {mode === "scene" && (
              <span>
                Klik een beeld rechts en klik op een zijvlak van een 3D-doos (of
                sleep het rechtstreeks op het vlak). Bij een 45° gedraaide doos
                kun je op beide zichtbare zijden een eigen beeld plaatsen.
              </span>
            )}
          </div>
        </div>

        {/* Context-sensitive right sidebar */}
        <aside className="mapping-sidebar">
          {mode === "setup" && (
            <div className="mapping-panel">
              <div className="mapping-panel-section">
                <h3 className="mapping-panel-title">3D Opstelling</h3>
                <label className="mapping-field">
                  <span>Naam</span>
                  <input
                    type="text"
                    className="mapping-input"
                    value={setupName}
                    onChange={(e) => {
                      setSetupName(e.target.value);
                      setSetupDirty(true);
                    }}
                  />
                </label>

                <div className="mapping-tool-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      const offset = (boxes.length % 5) * 0.4 - 0.8;
                      addBoxAt(
                        Math.round(offset * 10) / 10,
                        0,
                        Math.round((Math.random() * 1.4 - 0.7) * 10) / 10,
                        0,
                      );
                    }}
                  >
                    <Plus size={14} />
                    <span>+ 1×1 Doos</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const offset = (boxes.length % 5) * 0.4 - 0.8;
                      addBoxAt(
                        Math.round(offset * 10) / 10,
                        0,
                        Math.round((Math.random() * 1.4 - 0.7) * 10) / 10,
                        0,
                        { x: 2, y: 1, z: 1 },
                      );
                    }}
                    title="Plaats meteen een brede 2×1 doos"
                  >
                    <Plus size={14} />
                    <span>+ 2×1 Doos</span>
                  </button>
                </div>

                <div className="mapping-tool-row">
                  <button
                    type="button"
                    className={`btn ${placeOnFloor ? "btn-primary" : ""}`}
                    onClick={() => {
                      setPlaceOnFloor((v) => !v);
                      setCombineMode(false);
                      setCombineFirstBoxId(null);
                    }}
                    title="Klik ergens op de 3D-vloer om een doos neer te zetten"
                  >
                    <MapPin size={14} />
                    <span>Klik op vloer</span>
                  </button>
                  <button
                    type="button"
                    className={`btn ${combineMode ? "btn-primary" : ""}`}
                    onClick={() => {
                      setCombineMode((v) => {
                        const next = !v;
                        setCombineFirstBoxId(null);
                        setCombineMessage(null);
                        if (next) setPlaceOnFloor(false);
                        return next;
                      });
                    }}
                    title="Klik op twee dozen die ongeveer naast of op elkaar staan om ze te combineren (of gebruik Shift+klik)"
                  >
                    <Combine size={14} />
                    <span>Combineer 2 dozen</span>
                  </button>
                </div>

                <label className="mapping-checkbox">
                  <input
                    type="checkbox"
                    checked={snapFloor}
                    onChange={(e) => setSnapFloor(e.target.checked)}
                  />
                  <span>Snap op 0,5 m (uit = volledig vrij)</span>
                </label>
              </div>

              {selectedBox ? (
                <div className="mapping-panel-section">
                  <div className="mapping-selected-header">
                    <h3 className="mapping-panel-title">
                      Doos #{selectedBox.label || "?"} ·{" "}
                      {formatBoxSize(selectedBoxSize)}
                    </h3>
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        addBoxAt(
                          selectedBox.position.x,
                          selectedBox.position.y + selectedBoxSize.y,
                          selectedBox.position.z,
                          selectedBox.rotY,
                        )
                      }
                      title="Plaats een doos recht bovenop deze doos"
                    >
                      <Layers size={13} />
                      <span>Stapel erboven</span>
                    </button>
                  </div>

                  {mergeCandidates.length > 0 && (
                    <div className="mapping-merge-box">
                      <span className="mapping-merge-label">
                        Naastgelegen doos gevonden
                      </span>
                      {mergeCandidates.map((cand) => (
                        <button
                          key={cand.otherBox.id}
                          type="button"
                          className="btn btn-primary mapping-full-btn"
                          onClick={() => mergeWithNeighbor(cand)}
                          title={`Voeg samen met doos #${cand.otherBox.label || cand.otherIndex + 1} tot één ${formatBoxSize(cand.mergedSize)} doos (${cand.mergedRotY}°)`}
                        >
                          <Combine size={14} />
                          <span>
                            Voeg samen met #
                            {cand.otherBox.label || cand.otherIndex + 1} →{" "}
                            {formatBoxSize(cand.mergedSize)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    className={`btn mapping-full-btn ${combineMode && combineFirstBoxId === selectedBox.id ? "btn-primary" : ""}`}
                    onClick={() => {
                      setPlaceOnFloor(false);
                      setCombineMode(true);
                      setCombineFirstBoxId(selectedBox.id);
                      setCombineMessage(null);
                    }}
                    title="Klik hierna op een andere doos in de 3D-ruimte om ze samen te voegen"
                  >
                    <Combine size={14} />
                    <span>Combineer met andere doos…</span>
                  </button>

                  <div className="mapping-field">
                    <span>Afmetingen (units)</span>
                    <div className="mapping-angle-pills">
                      {[
                        { label: "1×1", x: 1, y: 1, z: 1 },
                        { label: "2×1", x: 2, y: 1, z: 1 },
                        { label: "1×2", x: 1, y: 2, z: 1 },
                        { label: "2×2", x: 2, y: 2, z: 1 },
                        { label: "3×1", x: 3, y: 1, z: 1 },
                      ].map((preset) => {
                        const isActive =
                          selectedBoxSize.x === preset.x &&
                          selectedBoxSize.y === preset.y &&
                          selectedBoxSize.z === preset.z;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            className={`mapping-size-pill tabular ${isActive ? "is-active" : ""}`}
                            onClick={() =>
                              updateBoxSize(selectedBox.id, {
                                x: preset.x,
                                y: preset.y,
                                z: preset.z,
                              })
                            }
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="mapping-vec3-grid">
                      <label className="mapping-field">
                        <span>Breedte</span>
                        <input
                          type="number"
                          step={0.5}
                          min={0.5}
                          max={8}
                          className="mapping-input tabular"
                          value={selectedBoxSize.x}
                          onChange={(e) =>
                            updateBoxSize(selectedBox.id, {
                              ...selectedBoxSize,
                              x: Number(e.target.value) || 1,
                            })
                          }
                        />
                      </label>
                      <label className="mapping-field">
                        <span>Hoogte</span>
                        <input
                          type="number"
                          step={0.5}
                          min={0.5}
                          max={8}
                          className="mapping-input tabular"
                          value={selectedBoxSize.y}
                          onChange={(e) =>
                            updateBoxSize(selectedBox.id, {
                              ...selectedBoxSize,
                              y: Number(e.target.value) || 1,
                            })
                          }
                        />
                      </label>
                      <label className="mapping-field">
                        <span>Diepte</span>
                        <input
                          type="number"
                          step={0.5}
                          min={0.5}
                          max={8}
                          className="mapping-input tabular"
                          value={selectedBoxSize.z}
                          onChange={(e) =>
                            updateBoxSize(selectedBox.id, {
                              ...selectedBoxSize,
                              z: Number(e.target.value) || 1,
                            })
                          }
                        />
                      </label>
                    </div>
                  </div>

                  <label className="mapping-field">
                    <div className="mapping-slider-head">
                      <span>Rotatie (Y-as)</span>
                      <strong className="tabular">
                        {Math.round(selectedBox.rotY)}°
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={selectedBox.rotY}
                      onChange={(e) =>
                        updateBox(selectedBox.id, {
                          rotY: Number(e.target.value),
                        })
                      }
                    />
                  </label>

                  <div className="mapping-angle-pills">
                    {[-45, 0, 30, 45, 90].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        className={`mapping-size-pill tabular ${Math.round(selectedBox.rotY) === deg ? "is-active" : ""}`}
                        onClick={() => updateBox(selectedBox.id, { rotY: deg })}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>

                  <div className="mapping-vec3-grid">
                    <label className="mapping-field">
                      <span>X (m)</span>
                      <input
                        type="number"
                        step={0.1}
                        className="mapping-input tabular"
                        value={selectedBox.position.x}
                        onChange={(e) =>
                          updateBox(selectedBox.id, {
                            position: {
                              ...selectedBox.position,
                              x: Number(e.target.value) || 0,
                            },
                          })
                        }
                      />
                    </label>
                    <label className="mapping-field">
                      <span>Hoogte Y</span>
                      <input
                        type="number"
                        step={0.5}
                        min={0}
                        className="mapping-input tabular"
                        value={selectedBox.position.y}
                        onChange={(e) =>
                          updateBox(selectedBox.id, {
                            position: {
                              ...selectedBox.position,
                              y: Math.max(0, Number(e.target.value) || 0),
                            },
                          })
                        }
                      />
                    </label>
                    <label className="mapping-field">
                      <span>Diepte Z</span>
                      <input
                        type="number"
                        step={0.1}
                        className="mapping-input tabular"
                        value={selectedBox.position.z}
                        onChange={(e) =>
                          updateBox(selectedBox.id, {
                            position: {
                              ...selectedBox.position,
                              z: Number(e.target.value) || 0,
                            },
                          })
                        }
                      />
                    </label>
                  </div>

                  <button
                    type="button"
                    className="btn btn-danger mapping-full-btn"
                    onClick={() => {
                      setBoxes((prev) =>
                        prev.filter((b) => b.id !== selectedBox.id),
                      );
                      setPlacements((prev) =>
                        prev.filter((p) => p.boxId !== selectedBox.id),
                      );
                      setSelectedBoxId(null);
                      setSetupDirty(true);
                      setSceneDirty(true);
                    }}
                  >
                    <Trash2 size={14} />
                    <span>Doos verwijderen</span>
                  </button>
                </div>
              ) : (
                <div className="mapping-panel-section">
                  <p className="mapping-muted-note">
                    Klik een doos in de 3D-ruimte aan om ze te verplaatsen, te
                    roteren of een doos erbovenop te stapelen.
                  </p>
                </div>
              )}

              <div className="mapping-panel-section">
                <h3 className="mapping-panel-title">Snelacties</h3>
                <div className="mapping-tool-row">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setBoxes(generateSpatialStarterBoxes());
                      setSelectedBoxId(null);
                      setSetupDirty(true);
                    }}
                  >
                    Voorbeeld (5)
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setBoxes([]);
                      setSelectedBoxId(null);
                      setSetupDirty(true);
                    }}
                  >
                    Leegmaken
                  </button>
                </div>
                <div className="mapping-stat-row">
                  <span>Aantal dozen</span>
                  <strong className="tabular">{boxes.length}</strong>
                </div>
                {activeSetupId && (
                  <button
                    type="button"
                    className="btn btn-danger mapping-full-btn"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Opstelling "${setupName}" en alle bijhorende scènes verwijderen?`,
                        )
                      ) {
                        deleteSetupMut.mutate(activeSetupId);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                    <span>Opstelling verwijderen</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {mode === "calibrate" && (
            <div className="mapping-panel">
              <div className="mapping-panel-section">
                <div className="mapping-selected-header">
                  <h3 className="mapping-panel-title">Virtuele Beamer</h3>
                  <button
                    type="button"
                    className="mapping-clear-brush"
                    onClick={() => {
                      setProjector(DEFAULT_PROJECTOR);
                      setSetupDirty(true);
                    }}
                  >
                    Reset
                  </button>
                </div>

                <label className="mapping-field">
                  <div className="mapping-slider-head">
                    <span>Lens (FOV)</span>
                    <strong className="tabular">{projector.fov}°</strong>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={80}
                    step={1}
                    value={projector.fov}
                    onChange={(e) => {
                      setProjector((p) => ({
                        ...p,
                        fov: Number(e.target.value),
                      }));
                      setSetupDirty(true);
                    }}
                  />
                </label>

                <div className="mapping-field">
                  <span>Beamer positie (m)</span>
                  <div className="mapping-vec3-grid">
                    {(["x", "y", "z"] as const).map((axis) => (
                      <label key={axis} className="mapping-field">
                        <span>{axis.toUpperCase()}</span>
                        <input
                          type="number"
                          step={0.1}
                          className="mapping-input tabular"
                          value={projector.position[axis]}
                          onChange={(e) => {
                            const v = Number(e.target.value) || 0;
                            setProjector((p) => ({
                              ...p,
                              position: { ...p.position, [axis]: v },
                            }));
                            setSetupDirty(true);
                          }}
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div className="mapping-field">
                  <span>Richtpunt (m)</span>
                  <div className="mapping-vec3-grid">
                    {(["x", "y", "z"] as const).map((axis) => (
                      <label key={axis} className="mapping-field">
                        <span>{axis.toUpperCase()}</span>
                        <input
                          type="number"
                          step={0.1}
                          className="mapping-input tabular"
                          value={projector.target[axis]}
                          onChange={(e) => {
                            const v = Number(e.target.value) || 0;
                            setProjector((p) => ({
                              ...p,
                              target: { ...p.target, [axis]: v },
                            }));
                            setSetupDirty(true);
                          }}
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <label className="mapping-checkbox">
                  <input
                    type="checkbox"
                    checked={showTestPattern}
                    onChange={(e) => setShowTestPattern(e.target.checked)}
                  />
                  <span>Testpatroon op dozen tonen</span>
                </label>
              </div>

              <div className="mapping-panel-section">
                <h3 className="mapping-panel-title">
                  4-punts fijnafstelling per vlak
                </h3>
                {selectedProjectedFace ? (
                  <>
                    <div className="mapping-selected-header">
                      <strong>
                        Doos #{selectedProjectedFace.boxLabel} ·{" "}
                        {FACE_LABELS[selectedProjectedFace.face]}
                      </strong>
                      <button
                        type="button"
                        className="mapping-clear-brush"
                        onClick={() => {
                          setBoxes((prev) =>
                            prev.map((b) => {
                              if (b.id !== selectedProjectedFace.boxId) return b;
                              const next = { ...(b.faceWarps ?? {}) };
                              delete next[selectedProjectedFace.face];
                              return { ...b, faceWarps: next };
                            }),
                          );
                          setSetupDirty(true);
                        }}
                      >
                        Reset vlak
                      </button>
                    </div>
                    <div className="mapping-corners-table">
                      {selectedProjectedFace.quad.map((pt, i) => (
                        <div
                          key={CORNER_LABELS[i]}
                          className={`mapping-corner-row ${selectedCornerIdx === i ? "is-selected" : ""}`}
                          onClick={() => setSelectedCornerIdx(i)}
                        >
                          <span className="mapping-corner-tag">
                            {CORNER_LABELS[i]}
                          </span>
                          <span className="tabular">
                            {(pt.x * 100).toFixed(1)}%, {(pt.y * 100).toFixed(1)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="mapping-muted-note">
                    Klik op een zichtbaar doosvlak in de Beamer-view om de 4
                    hoeken fijn bij te trekken.
                  </p>
                )}

                <button
                  type="button"
                  className="btn mapping-full-btn"
                  onClick={() => {
                    setBoxes((prev) =>
                      prev.map((b) => ({ ...b, faceWarps: undefined })),
                    );
                    setSetupDirty(true);
                  }}
                >
                  <RotateCcw size={14} />
                  <span>Reset alle hoekcorrecties</span>
                </button>
              </div>
            </div>
          )}

          {mode === "scene" && (
            <div className="mapping-panel mapping-panel-scene">
              <div className="mapping-panel-section">
                <h3 className="mapping-panel-title">Scène</h3>
                <div className="mapping-scene-meta-row">
                  <input
                    type="text"
                    className="mapping-input"
                    value={sceneName}
                    onChange={(e) => {
                      setSceneName(e.target.value);
                      setSceneDirty(true);
                    }}
                    aria-label="Naam van scène"
                  />
                  <input
                    type="color"
                    className="mapping-color-input"
                    value={sceneBg}
                    onChange={(e) => {
                      setSceneBg(e.target.value);
                      setSceneDirty(true);
                    }}
                    title="Achtergrondkleur beamer (standaard zwart)"
                    aria-label="Achtergrondkleur"
                  />
                </div>
                <div className="mapping-tool-row">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setPlacements([]);
                      setSelectedFaceKey(null);
                      setSceneDirty(true);
                    }}
                    disabled={placements.length === 0}
                  >
                    <Layers size={14} />
                    <span>Scène leegmaken</span>
                  </button>
                  {activeSceneId && serverScenes.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => {
                        if (window.confirm(`Scène "${sceneName}" verwijderen?`)) {
                          deleteSceneMut.mutate(activeSceneId);
                        }
                      }}
                      title="Scène verwijderen"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              {parsedSelectedFace && selectedFacePlacement && selectedFaceItem && (
                <div className="mapping-panel-section mapping-selected-placement">
                  <div className="mapping-selected-header">
                    <strong>{selectedFaceItem.name}</strong>
                    <span className="mapping-dim-pill">
                      {FACE_LABELS[parsedSelectedFace.face]}
                    </span>
                  </div>
                  <div className="mapping-tool-row">
                    <button
                      type="button"
                      className={`btn ${selectedFacePlacement.flipX ? "btn-primary" : ""}`}
                      onClick={() => {
                        setPlacements((prev) =>
                          prev.map((p) =>
                            p.id === selectedFacePlacement.id
                              ? { ...p, flipX: !p.flipX }
                              : p,
                          ),
                        );
                        setSceneDirty(true);
                      }}
                      title="Horizontaal spiegelen"
                    >
                      <FlipHorizontal size={14} />
                    </button>
                    <button
                      type="button"
                      className={`btn ${selectedFacePlacement.flipY ? "btn-primary" : ""}`}
                      onClick={() => {
                        setPlacements((prev) =>
                          prev.map((p) =>
                            p.id === selectedFacePlacement.id
                              ? { ...p, flipY: !p.flipY }
                              : p,
                          ),
                        );
                        setSceneDirty(true);
                      }}
                      title="Verticaal spiegelen"
                    >
                      <FlipVertical size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => {
                        setPlacements((prev) =>
                          prev.filter((p) => p.id !== selectedFacePlacement.id),
                        );
                        setSceneDirty(true);
                      }}
                    >
                      <Trash2 size={14} />
                      <span>Verwijder</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Library picker */}
              <div className="mapping-library-section">
                <div className="mapping-library-head">
                  <h3 className="mapping-panel-title">
                    Beeldbeheer ({filteredLibItems.length})
                  </h3>
                  {activeBrushItemId !== null && (
                    <button
                      type="button"
                      className="mapping-clear-brush"
                      onClick={() => setActiveBrushItemId(null)}
                    >
                      Penseel uit
                    </button>
                  )}
                </div>

                <div className="mapping-lib-search">
                  <Search size={14} aria-hidden="true" />
                  <input
                    type="search"
                    placeholder="Zoek beeld, tag of kleur…"
                    value={libSearch}
                    onChange={(e) => setLibSearch(e.target.value)}
                  />
                </div>

                <div className="mapping-size-pills">
                  <button
                    type="button"
                    className={`mapping-size-pill ${libSizeFilter === "all" ? "is-active" : ""}`}
                    onClick={() => setLibSizeFilter("all")}
                  >
                    Alle
                  </button>
                  {sizeOptions.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      className={`mapping-size-pill tabular ${libSizeFilter === opt.key ? "is-active" : ""}`}
                      onClick={() =>
                        setLibSizeFilter(
                          libSizeFilter === opt.key ? "all" : opt.key,
                        )
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="mapping-lib-grid">
                  {filteredLibItems.map((item) => {
                    const isBrush = activeBrushItemId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(
                            "text/ruimtes-item-id",
                            String(item.id),
                          );
                          e.dataTransfer.effectAllowed = "copy";
                          setIsDraggingItem(true);
                        }}
                        onDragEnd={() => {
                          setIsDraggingItem(false);
                          setHoverFace(null);
                        }}
                        onClick={() =>
                          setActiveBrushItemId(isBrush ? null : item.id)
                        }
                        className={`mapping-lib-card ${isBrush ? "is-active" : ""}`}
                        title={`${item.name} (${item.width}×${item.height}) — klik of sleep naar een 3D-doosvlak`}
                      >
                        <div className="mapping-lib-thumb">
                          <img
                            src={item.thumbUrl || item.imageUrl}
                            alt={item.name}
                            loading="lazy"
                            draggable={false}
                            onError={(e) => {
                              const img = e.currentTarget;
                              if (img.dataset.fallbackApplied) return;
                              img.dataset.fallbackApplied = "1";
                              img.src = item.imageUrl;
                            }}
                          />
                          <span className="mapping-lib-dim tabular">
                            {item.width}×{item.height}
                          </span>
                        </div>
                        <span className="mapping-lib-name">{item.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
