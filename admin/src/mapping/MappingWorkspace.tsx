import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Box,
  Check,
  Copy,
  Crosshair,
  ExternalLink,
  FlipHorizontal,
  FlipVertical,
  Grid,
  Image as ImageIcon,
  Layers,
  Move,
  Plus,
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
  BoxDef,
  Item,
  QuadCorners,
  Scene,
  ScenePlacement,
  Setup,
} from "../types";
import { QuadWarpCanvas } from "./QuadWarpCanvas";
import {
  computeStageLayout,
  createBoxAt,
  createDefaultQuad,
  generateCheckerboardBoxes,
  generateFullWallBoxes,
  generatePyramidBoxes,
  makeId,
  normalizedToUnit,
  pointInQuad,
  resolveBoxSlice,
  translateQuadByUnits,
  unitToNormalized,
} from "./geometry";
import {
  createMappingChannel,
  type LiveMappingState,
  type MappingChannelMessage,
} from "./sync";

type WorkspaceMode = "setup" | "calibrate" | "scene";
type SetupTool = "paint" | "move";

const EMPTY_FILTERS = {
  q: "",
  tags: [] as string[],
  colors: [] as string[],
  width: "",
  height: "",
};

const CORNER_LABELS = ["TL", "TR", "BR", "BL"] as const;

interface DragState {
  kind: "box" | "corner" | "quad";
  boxId: string;
  cornerIndex?: number;
  startNx: number;
  startNy: number;
  origX: number;
  origY: number;
  origQuad: QuadCorners;
}

export function MappingWorkspace() {
  const qc = useQueryClient();

  // Library items (for scene placement & rendering)
  const allItemsQuery = useItems(EMPTY_FILTERS);
  const facetsQuery = useFacets();
  const allItems = allItemsQuery.data?.items ?? [];
  const itemsById = useMemo(() => {
    const map = new Map<number, Item>();
    for (const it of allItems) map.set(it.id, it);
    return map;
  }, [allItems]);

  // Setups list
  const setupsQuery = useQuery({
    queryKey: ["mapping-setups"],
    queryFn: fetchSetups,
  });
  const setups = setupsQuery.data?.setups ?? [];

  const [activeSetupId, setActiveSetupId] = useState<number | null>(null);
  const [activeSceneId, setActiveSceneId] = useState<number | null>(null);

  // Auto-select first setup when list loads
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

  // Active setup detail + scenes
  const detailQuery = useQuery({
    queryKey: ["mapping-setup-detail", activeSetupId],
    queryFn: () => fetchSetupDetail(activeSetupId!),
    enabled: activeSetupId !== null,
  });

  const serverSetup: Setup | null = detailQuery.data?.setup ?? null;
  const serverScenes: Scene[] = detailQuery.data?.scenes ?? [];

  // Local editable working copy of setup & active scene
  const [setupName, setSetupName] = useState("");
  const [gridCols, setGridCols] = useState(8);
  const [gridRows, setGridRows] = useState(5);
  const [boxes, setBoxes] = useState<BoxDef[]>([]);
  const [setupDirty, setSetupDirty] = useState(false);

  const [sceneName, setSceneName] = useState("");
  const [sceneBg, setSceneBg] = useState("#000000");
  const [placements, setPlacements] = useState<ScenePlacement[]>([]);
  const [sceneDirty, setSceneDirty] = useState(false);

  // Sync from server when setup changes
  useEffect(() => {
    if (!serverSetup) return;
    setSetupName(serverSetup.name);
    setGridCols(serverSetup.gridCols);
    setGridRows(serverSetup.gridRows);
    setBoxes(serverSetup.boxes);
    setSetupDirty(false);
  }, [serverSetup?.id, serverSetup?.updatedAt]);

  // Auto-select scene when setup detail loads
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
    setPlacements(activeServerScene.placements);
    setSceneDirty(false);
  }, [activeServerScene?.id, activeServerScene?.updatedAt]);

  // UI workspace state
  const [mode, setMode] = useState<WorkspaceMode>("setup");
  const [setupTool, setSetupTool] = useState<SetupTool>("paint");
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [showTestPattern, setShowTestPattern] = useState(false);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [selectedCornerIdx, setSelectedCornerIdx] = useState<number | null>(
    null,
  );
  const [selectedPlacementId, setSelectedPlacementId] = useState<string | null>(
    null,
  );
  const [activeBrushItemId, setActiveBrushItemId] = useState<number | null>(
    null,
  );
  const [hoverBoxId, setHoverBoxId] = useState<string | null>(null);
  const [draggingItemId, setDraggingItemId] = useState<number | null>(null);

  // Library sidebar filters (in Scene mode)
  const [libSearch, setLibSearch] = useState("");
  const [libSizeFilter, setLibSizeFilter] = useState<string>("all");

  const filteredLibItems = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return allItems.filter((it) => {
      if (libSizeFilter !== "all") {
        const key = `${it.width}x${it.height}`;
        if (key !== libSizeFilter) return false;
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

  const sizeOptions = useMemo(() => {
    const sizes = facetsQuery.data?.sizes ?? [];
    return sizes.map((s) => ({
      key: `${s.width}x${s.height}`,
      label: `${s.width}×${s.height}`,
      count: s.count,
    }));
  }, [facetsQuery.data?.sizes]);

  // Stage pointer drag state
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  // Live BroadcastChannel sync with Beamer Output window
  const channelRef = useRef<BroadcastChannel | null>(null);
  const [outputConnected, setOutputConnected] = useState(false);

  const liveState: LiveMappingState = useMemo(
    () => ({
      setupId: activeSetupId,
      setupName,
      gridCols,
      gridRows,
      boxes,
      sceneId: activeSceneId,
      sceneName,
      background: sceneBg,
      placements,
      showTestPattern,
      selectedBoxId: mode === "calibrate" ? selectedBoxId : null,
    }),
    [
      activeSetupId,
      setupName,
      gridCols,
      gridRows,
      boxes,
      activeSceneId,
      sceneName,
      sceneBg,
      placements,
      showTestPattern,
      mode,
      selectedBoxId,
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
          gridCols,
          gridRows,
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
    gridCols,
    gridRows,
    boxes,
    activeSceneId,
    sceneDirty,
    sceneName,
    sceneBg,
    placements,
    saveSetupMut,
    saveSceneMut,
  ]);

  // Keyboard shortcuts (Cmd+S, Delete/Backspace, Arrow nudge in Calibrate mode)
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
        setSelectedPlacementId(null);
        setSelectedCornerIdx(null);
        return;
      }

      if (e.key === "Backspace" || e.key === "Delete") {
        if (mode === "setup" && selectedBoxId) {
          e.preventDefault();
          setBoxes((prev) => prev.filter((b) => b.id !== selectedBoxId));
          setSelectedBoxId(null);
          setSetupDirty(true);
        } else if (mode === "scene" && selectedPlacementId) {
          e.preventDefault();
          setPlacements((prev) =>
            prev.filter((p) => p.id !== selectedPlacementId),
          );
          setSelectedPlacementId(null);
          setSceneDirty(true);
        }
        return;
      }

      if (
        mode === "calibrate" &&
        selectedBoxId &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 0.005 : 0.001;
        const dx =
          e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy =
          e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        setBoxes((prev) =>
          prev.map((b) => {
            if (b.id !== selectedBoxId) return b;
            const nextQuad: QuadCorners = [
              { ...b.quad[0] },
              { ...b.quad[1] },
              { ...b.quad[2] },
              { ...b.quad[3] },
            ];
            if (selectedCornerIdx !== null) {
              nextQuad[selectedCornerIdx] = {
                x: nextQuad[selectedCornerIdx].x + dx,
                y: nextQuad[selectedCornerIdx].y + dy,
              };
            } else {
              for (let i = 0; i < 4; i++) {
                nextQuad[i] = {
                  x: nextQuad[i].x + dx,
                  y: nextQuad[i].y + dy,
                };
              }
            }
            return { ...b, quad: nextQuad };
          }),
        );
        setSetupDirty(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSaveAll, mode, selectedBoxId, selectedCornerIdx, selectedPlacementId]);

  // Stage pointer coordinate helper
  const getNormalizedCoords = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { nx: 0, ny: 0 };
    const rect = el.getBoundingClientRect();
    return {
      nx: (clientX - rect.left) / Math.max(1, rect.width),
      ny: (clientY - rect.top) / Math.max(1, rect.height),
    };
  };

  // Drag move & up listeners
  useEffect(() => {
    if (!drag) return;

    const onMove = (e: PointerEvent) => {
      const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);
      const dnx = nx - drag.startNx;
      const dny = ny - drag.startNy;

      if (drag.kind === "corner" && drag.cornerIndex !== undefined) {
        setBoxes((prev) =>
          prev.map((b) => {
            if (b.id !== drag.boxId) return b;
            const nextQuad: QuadCorners = [
              { ...drag.origQuad[0] },
              { ...drag.origQuad[1] },
              { ...drag.origQuad[2] },
              { ...drag.origQuad[3] },
            ];
            nextQuad[drag.cornerIndex!] = {
              x: drag.origQuad[drag.cornerIndex!].x + dnx,
              y: drag.origQuad[drag.cornerIndex!].y + dny,
            };
            return { ...b, quad: nextQuad };
          }),
        );
        setSetupDirty(true);
      } else if (drag.kind === "quad") {
        setBoxes((prev) =>
          prev.map((b) => {
            if (b.id !== drag.boxId) return b;
            const nextQuad: QuadCorners = [
              { x: drag.origQuad[0].x + dnx, y: drag.origQuad[0].y + dny },
              { x: drag.origQuad[1].x + dnx, y: drag.origQuad[1].y + dny },
              { x: drag.origQuad[2].x + dnx, y: drag.origQuad[2].y + dny },
              { x: drag.origQuad[3].x + dnx, y: drag.origQuad[3].y + dny },
            ];
            return { ...b, quad: nextQuad };
          }),
        );
        setSetupDirty(true);
      } else if (drag.kind === "box") {
        const layout = computeStageLayout(gridCols, gridRows);
        let newX = drag.origX + dnx / layout.cellW;
        let newY = drag.origY + dny / layout.cellH;
        if (snapToGrid) {
          newX = Math.round(newX);
          newY = Math.round(newY);
        } else {
          newX = Math.round(newX * 20) / 20;
          newY = Math.round(newY * 20) / 20;
        }
        const dxU = newX - drag.origX;
        const dyU = newY - drag.origY;
        const nextQuad = translateQuadByUnits(
          drag.origQuad,
          dxU,
          dyU,
          gridCols,
          gridRows,
        );
        setBoxes((prev) =>
          prev.map((b) =>
            b.id === drag.boxId ? { ...b, x: newX, y: newY, quad: nextQuad } : b,
          ),
        );
        setSetupDirty(true);
      }
    };

    const onUp = () => setDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [drag, gridCols, gridRows, snapToGrid]);

  // Helpers for setup presets & grid resize
  const handleGridResize = (nextCols: number, nextRows: number) => {
    const c = Math.max(1, Math.min(24, Math.round(nextCols)));
    const r = Math.max(1, Math.min(16, Math.round(nextRows)));
    setGridCols(c);
    setGridRows(r);
    setBoxes((prev) =>
      prev.map((b) => ({
        ...b,
        quad: createDefaultQuad(b.x, b.y, c, r),
      })),
    );
    setSetupDirty(true);
  };

  const applyPreset = (kind: "checkerboard" | "wall" | "pyramid" | "clear") => {
    let next: BoxDef[] = [];
    if (kind === "checkerboard") next = generateCheckerboardBoxes(gridCols, gridRows);
    else if (kind === "wall") next = generateFullWallBoxes(gridCols, gridRows);
    else if (kind === "pyramid") next = generatePyramidBoxes(gridCols, gridRows);
    setBoxes(next);
    setSelectedBoxId(null);
    setSetupDirty(true);
  };

  const resetAllWarps = () => {
    setBoxes((prev) =>
      prev.map((b) => ({
        ...b,
        quad: createDefaultQuad(b.x, b.y, gridCols, gridRows),
      })),
    );
    setSetupDirty(true);
  };

  const resetSelectedWarp = () => {
    if (!selectedBoxId) return;
    setBoxes((prev) =>
      prev.map((b) =>
        b.id === selectedBoxId
          ? { ...b, quad: createDefaultQuad(b.x, b.y, gridCols, gridRows) }
          : b,
      ),
    );
    setSetupDirty(true);
  };

  // Place an image on a box
  const placeItemAtBox = (item: Item, box: BoxDef) => {
    const newPlacement: ScenePlacement = {
      id: makeId("pl"),
      itemId: item.id,
      x: box.x,
      y: box.y,
      spanW: Math.max(1, item.width),
      spanH: Math.max(1, item.height),
      opacity: 1,
    };
    setPlacements((prev) => {
      // Remove any existing placement with the exact same footprint to keep list tidy
      const filtered = prev.filter(
        (p) =>
          !(
            Math.abs(p.x - newPlacement.x) < 0.01 &&
            Math.abs(p.y - newPlacement.y) < 0.01 &&
            p.spanW === newPlacement.spanW &&
            p.spanH === newPlacement.spanH
          ),
      );
      return [...filtered, newPlacement];
    });
    setSelectedPlacementId(newPlacement.id);
    setSceneDirty(true);
  };

  // Stage click handler (Setup paint mode, Calibrate select, Scene place/select)
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);

    if (mode === "setup") {
      // Check if clicking on an existing box first
      const hitBox = [...boxes]
        .reverse()
        .find((b) => pointInQuad(nx, ny, b.quad));

      if (setupTool === "move") {
        if (hitBox) {
          setSelectedBoxId(hitBox.id);
          setDrag({
            kind: "box",
            boxId: hitBox.id,
            startNx: nx,
            startNy: ny,
            origX: hitBox.x,
            origY: hitBox.y,
            origQuad: hitBox.quad,
          });
        } else {
          setSelectedBoxId(null);
        }
        return;
      }

      // Paint mode (Minecraft style): toggle 1x1 box on grid cell
      const u = normalizedToUnit(nx, ny, gridCols, gridRows);
      const gx = Math.floor(u.x);
      const gy = Math.floor(u.y);
      if (gx < 0 || gy < 0 || gx >= gridCols || gy >= gridRows) return;

      const existing = boxes.find(
        (b) => Math.abs(b.x - gx) < 0.25 && Math.abs(b.y - gy) < 0.25,
      );
      if (existing) {
        setBoxes((prev) => prev.filter((b) => b.id !== existing.id));
        if (selectedBoxId === existing.id) setSelectedBoxId(null);
      } else {
        const nextNum = String(boxes.length + 1);
        const created = createBoxAt(gx, gy, gridCols, gridRows, nextNum);
        setBoxes((prev) => [...prev, created]);
        setSelectedBoxId(created.id);
      }
      setSetupDirty(true);
      return;
    }

    if (mode === "calibrate") {
      const hitBox = [...boxes]
        .reverse()
        .find((b) => pointInQuad(nx, ny, b.quad));
      if (hitBox) {
        setSelectedBoxId(hitBox.id);
        setSelectedCornerIdx(null);
        setDrag({
          kind: "quad",
          boxId: hitBox.id,
          startNx: nx,
          startNy: ny,
          origX: hitBox.x,
          origY: hitBox.y,
          origQuad: hitBox.quad,
        });
      } else {
        setSelectedBoxId(null);
        setSelectedCornerIdx(null);
      }
      return;
    }

    if (mode === "scene") {
      const hitBox = [...boxes]
        .reverse()
        .find((b) => pointInQuad(nx, ny, b.quad));
      if (!hitBox) {
        setSelectedPlacementId(null);
        return;
      }
      if (activeBrushItemId !== null) {
        const item = itemsById.get(activeBrushItemId);
        if (item) placeItemAtBox(item, hitBox);
        return;
      }
      const slice = resolveBoxSlice(hitBox, placements);
      setSelectedPlacementId(slice ? slice.placement.id : null);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== "scene") {
      if (hoverBoxId) setHoverBoxId(null);
      return;
    }
    const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);
    const hit = [...boxes].reverse().find((b) => pointInQuad(nx, ny, b.quad));
    setHoverBoxId(hit ? hit.id : null);
  };

  const handleStageDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (mode !== "scene") return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);
    const hit = [...boxes].reverse().find((b) => pointInQuad(nx, ny, b.quad));
    setHoverBoxId(hit ? hit.id : null);
  };

  const handleStageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (mode !== "scene") return;
    e.preventDefault();
    const rawId = e.dataTransfer.getData("text/ruimtes-item-id");
    const itemId = Number(rawId) || draggingItemId;
    setDraggingItemId(null);
    setHoverBoxId(null);
    if (!itemId) return;
    const item = itemsById.get(itemId);
    if (!item) return;
    const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);
    const hit = [...boxes].reverse().find((b) => pointInQuad(nx, ny, b.quad));
    if (hit) placeItemAtBox(item, hit);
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
    preset: "checkerboard" | "wall" | "empty",
    customName?: string,
  ) => {
    const cols = 6;
    const rows = 4;
    const initialBoxes =
      preset === "checkerboard"
        ? generateCheckerboardBoxes(cols, rows)
        : preset === "wall"
          ? generateFullWallBoxes(cols, rows)
          : [];
    const defaultLabel =
      preset === "checkerboard"
        ? `Checkerboard ${cols}×${rows}`
        : preset === "wall"
          ? `Muur ${cols}×${rows}`
          : `Opstelling ${setups.length + 1}`;
    createSetupMut.mutate({
      name: customName || defaultLabel,
      gridCols: cols,
      gridRows: rows,
      boxes: initialBoxes,
    });
  };

  const handleNewSetupPrompt = () => {
    const name = window.prompt(
      "Naam voor de nieuwe opstelling:",
      `Opstelling ${setups.length + 1}`,
    );
    if (!name || !name.trim()) return;
    handleCreateSetup("checkerboard", name.trim());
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
  const selectedPlacement = useMemo(
    () => placements.find((p) => p.id === selectedPlacementId) ?? null,
    [placements, selectedPlacementId],
  );
  const selectedPlacementItem = selectedPlacement
    ? itemsById.get(selectedPlacement.itemId) ?? null
    : null;

  const previewItemId = draggingItemId ?? activeBrushItemId;
  const previewItem = previewItemId ? itemsById.get(previewItemId) ?? null : null;
  const hoverBox = hoverBoxId ? boxes.find((b) => b.id === hoverBoxId) ?? null : null;

  const stageLayout = useMemo(
    () => computeStageLayout(gridCols, gridRows),
    [gridCols, gridRows],
  );

  const isDirty = setupDirty || sceneDirty;
  const isSaving = saveSetupMut.isPending || saveSceneMut.isPending;

  // Empty state when no setups exist yet in D1
  if (!setupsQuery.isLoading && setups.length === 0) {
    return (
      <div className="mapping-empty-root">
        <div className="mapping-empty-card">
          <div className="mapping-empty-eyebrow">Projection Mapping</div>
          <h2 className="mapping-empty-title">Start je eerste opstelling</h2>
          <p className="mapping-empty-desc">
            Een <strong>opstelling</strong> bepaalt waar de fysieke 1×1-dozen in
            de ruimte staan en hoe ze gekalibreerd worden voor de beamer.
            Daarbovenop bouw je een of meer <strong>scènes</strong> met beelden
            uit Beeldbeheer.
          </p>
          <div className="mapping-empty-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleCreateSetup("checkerboard")}
              disabled={createSetupMut.isPending}
            >
              <Grid size={15} />
              <span>Start met Checkerboard (6×4)</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => handleCreateSetup("wall")}
              disabled={createSetupMut.isPending}
            >
              <Box size={15} />
              <span>Volledige muur (6×4)</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => handleCreateSetup("empty")}
              disabled={createSetupMut.isPending}
            >
              <Plus size={15} />
              <span>Lege opstelling</span>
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
                  {s.name} ({s.boxes.length} dozen)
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
            onClick={() => setMode("setup")}
          >
            <Box size={14} />
            <span>1. Opstelling</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "calibrate"}
            className={`mapping-mode-tab ${mode === "calibrate" ? "is-active" : ""}`}
            onClick={() => setMode("calibrate")}
          >
            <Crosshair size={14} />
            <span>2. Kalibratie</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "scene"}
            className={`mapping-mode-tab ${mode === "scene" ? "is-active" : ""}`}
            onClick={() => setMode("scene")}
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
            title="Kalibratie-testpatroon tonen op canvas en beamer"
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

      {/* Main workspace: Stage + Context Sidebar */}
      <div className="mapping-body">
        <div className="mapping-stage-column">
          <div className="mapping-stage-frame">
            <div
              ref={stageRef}
              className={`mapping-stage ${mode === "setup" && setupTool === "paint" ? "cursor-crosshair" : ""}`}
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerLeave={() => setHoverBoxId(null)}
              onDragOver={handleStageDragOver}
              onDrop={handleStageDrop}
            >
              <QuadWarpCanvas
                boxes={boxes}
                placements={placements}
                itemsById={itemsById}
                background={sceneBg}
                showTestPattern={showTestPattern}
                showEmptyBoxes={true}
                selectedBoxId={selectedBoxId}
                className="mapping-gl-canvas"
              />

              {/* Interactive SVG overlay */}
              <svg
                className="mapping-overlay-svg"
                viewBox="0 0 1000 562.5"
                preserveAspectRatio="none"
              >
                {/* Unit grid lines in Setup mode */}
                {mode === "setup" && (
                  <g className="mapping-grid-lines">
                    {Array.from({ length: gridCols + 1 }).map((_, col) => {
                      const x = (stageLayout.originX + col * stageLayout.cellW) * 1000;
                      const y0 = stageLayout.originY * 562.5;
                      const y1 =
                        (stageLayout.originY + gridRows * stageLayout.cellH) * 562.5;
                      return (
                        <line
                          key={`vc-${col}`}
                          x1={x}
                          y1={y0}
                          x2={x}
                          y2={y1}
                          stroke="rgba(255,255,255,0.18)"
                          strokeWidth="1"
                          strokeDasharray="3 3"
                        />
                      );
                    })}
                    {Array.from({ length: gridRows + 1 }).map((_, row) => {
                      const y = (stageLayout.originY + row * stageLayout.cellH) * 562.5;
                      const x0 = stageLayout.originX * 1000;
                      const x1 =
                        (stageLayout.originX + gridCols * stageLayout.cellW) * 1000;
                      return (
                        <line
                          key={`hr-${row}`}
                          x1={x0}
                          y1={y}
                          x2={x1}
                          y2={y}
                          stroke="rgba(255,255,255,0.18)"
                          strokeWidth="1"
                          strokeDasharray="3 3"
                        />
                      );
                    })}
                  </g>
                )}

                {/* Box outlines & labels */}
                {boxes.map((box, idx) => {
                  const pts = box.quad
                    .map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 562.5).toFixed(1)}`)
                    .join(" ");
                  const cx =
                    ((box.quad[0].x + box.quad[1].x + box.quad[2].x + box.quad[3].x) /
                      4) *
                    1000;
                  const cy =
                    ((box.quad[0].y + box.quad[1].y + box.quad[2].y + box.quad[3].y) /
                      4) *
                    562.5;

                  const isSelected = box.id === selectedBoxId && mode !== "scene";
                  const slice = resolveBoxSlice(box, placements);
                  const isPlacementSelected =
                    mode === "scene" &&
                    selectedPlacementId !== null &&
                    slice?.placement.id === selectedPlacementId;

                  // Highlight boxes that would be covered by hovered brush/dragged item
                  let isPreviewCovered = false;
                  if (mode === "scene" && previewItem && hoverBox) {
                    const bxC = box.x + 0.5;
                    const byC = box.y + 0.5;
                    isPreviewCovered =
                      bxC >= hoverBox.x &&
                      bxC <= hoverBox.x + previewItem.width &&
                      byC >= hoverBox.y &&
                      byC <= hoverBox.y + previewItem.height;
                  }

                  const stroke = isPreviewCovered
                    ? "#38bdf8"
                    : isSelected || isPlacementSelected
                      ? "#facc15"
                      : mode === "calibrate"
                        ? "rgba(255,255,255,0.55)"
                        : "rgba(255,255,255,0.22)";

                  const strokeWidth =
                    isPreviewCovered || isSelected || isPlacementSelected ? 2.2 : 1;

                  return (
                    <g key={box.id}>
                      <polygon
                        points={pts}
                        fill={
                          isPreviewCovered
                            ? "rgba(56, 189, 248, 0.22)"
                            : "transparent"
                        }
                        stroke={stroke}
                        strokeWidth={strokeWidth}
                      />
                      {(mode === "setup" || mode === "calibrate") && (
                        <text
                          x={cx}
                          y={cy + 4}
                          textAnchor="middle"
                          fontSize="11"
                          fontFamily="ui-monospace, monospace"
                          fill={isSelected ? "#facc15" : "rgba(255,255,255,0.75)"}
                        >
                          {box.label || idx + 1}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Preview bounding rect in Scene mode for multi-box items */}
                {mode === "scene" && previewItem && hoverBox && (
                  (() => {
                    const tl = unitToNormalized(
                      hoverBox.x,
                      hoverBox.y,
                      gridCols,
                      gridRows,
                    );
                    const br = unitToNormalized(
                      hoverBox.x + previewItem.width,
                      hoverBox.y + previewItem.height,
                      gridCols,
                      gridRows,
                    );
                    return (
                      <rect
                        x={tl.x * 1000}
                        y={tl.y * 562.5}
                        width={(br.x - tl.x) * 1000}
                        height={(br.y - tl.y) * 562.5}
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="2"
                        strokeDasharray="6 4"
                      />
                    );
                  })()
                )}
              </svg>

              {/* Corner handles in Calibrate mode */}
              {mode === "calibrate" &&
                selectedBox &&
                selectedBox.quad.map((pt, cornerIdx) => {
                  const isCornerSelected = selectedCornerIdx === cornerIdx;
                  return (
                    <button
                      key={`${selectedBox.id}-c-${cornerIdx}`}
                      type="button"
                      className={`mapping-corner-handle ${isCornerSelected ? "is-selected" : ""}`}
                      style={{
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`,
                      }}
                      title={`Hoek ${CORNER_LABELS[cornerIdx]} — sleep of gebruik pijltjestoetsen`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        const { nx, ny } = getNormalizedCoords(
                          e.clientX,
                          e.clientY,
                        );
                        setSelectedCornerIdx(cornerIdx);
                        setDrag({
                          kind: "corner",
                          boxId: selectedBox.id,
                          cornerIndex: cornerIdx,
                          startNx: nx,
                          startNy: ny,
                          origX: selectedBox.x,
                          origY: selectedBox.y,
                          origQuad: selectedBox.quad,
                        });
                      }}
                    >
                      <span>{CORNER_LABELS[cornerIdx]}</span>
                    </button>
                  );
                })}
            </div>
          </div>

          <div className="mapping-stage-hint">
            {mode === "setup" && setupTool === "paint" && (
              <span>
                Klik op het raster om 1×1-dozen te plaatsen of weg te halen
                (Minecraft-stijl). Aansluitende dozen vormen samen één doorlopend
                projectievlak.
              </span>
            )}
            {mode === "setup" && setupTool === "move" && (
              <span>
                Sleep een doos om ze te verplaatsen. Zet <strong>Snap op raster</strong>{" "}
                uit om dozen volledig vrij in de ruimte te positioneren.
              </span>
            )}
            {mode === "calibrate" && (
              <span>
                Selecteer een doos en sleep de 4 hoeken (TL, TR, BR, BL) op je
                fysieke doos. Pijltjestoetsen voor fijnafstelling (Shift = grotere
                stap).
              </span>
            )}
            {mode === "scene" && (
              <span>
                Sleep een beeld uit Beeldbeheer op een doos, of klik een beeld
                rechts en klik op het canvas. Grotere beelden (bv. 2×1, 4×3) lopen
                automatisch door over aangrenzende dozen.
              </span>
            )}
          </div>
        </div>

        {/* Context-sensitive right sidebar */}
        <aside className="mapping-sidebar">
          {mode === "setup" && (
            <div className="mapping-panel">
              <div className="mapping-panel-section">
                <h3 className="mapping-panel-title">Opstelling</h3>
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

                <div className="mapping-grid-dims">
                  <label className="mapping-field">
                    <span>Kolommen</span>
                    <input
                      type="number"
                      min={1}
                      max={24}
                      className="mapping-input tabular"
                      value={gridCols}
                      onChange={(e) =>
                        handleGridResize(Number(e.target.value) || 1, gridRows)
                      }
                    />
                  </label>
                  <label className="mapping-field">
                    <span>Rijen</span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      className="mapping-input tabular"
                      value={gridRows}
                      onChange={(e) =>
                        handleGridResize(gridCols, Number(e.target.value) || 1)
                      }
                    />
                  </label>
                </div>
              </div>

              <div className="mapping-panel-section">
                <h3 className="mapping-panel-title">Gereedschap</h3>
                <div className="mapping-tool-row">
                  <button
                    type="button"
                    className={`btn ${setupTool === "paint" ? "btn-primary" : ""}`}
                    onClick={() => setSetupTool("paint")}
                  >
                    <Box size={14} />
                    <span>Bouwen</span>
                  </button>
                  <button
                    type="button"
                    className={`btn ${setupTool === "move" ? "btn-primary" : ""}`}
                    onClick={() => setSetupTool("move")}
                  >
                    <Move size={14} />
                    <span>Verplaatsen</span>
                  </button>
                </div>

                {setupTool === "move" && (
                  <label className="mapping-checkbox">
                    <input
                      type="checkbox"
                      checked={snapToGrid}
                      onChange={(e) => setSnapToGrid(e.target.checked)}
                    />
                    <span>Snap op raster (uit = vrij bewegen)</span>
                  </label>
                )}
              </div>

              <div className="mapping-panel-section">
                <h3 className="mapping-panel-title">Patronen (1×1 dozen)</h3>
                <div className="mapping-preset-grid">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => applyPreset("checkerboard")}
                  >
                    Checkerboard
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => applyPreset("wall")}
                  >
                    Volledige muur
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => applyPreset("pyramid")}
                  >
                    Piramide
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => applyPreset("clear")}
                  >
                    Leegmaken
                  </button>
                </div>
              </div>

              <div className="mapping-panel-section">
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
                <h3 className="mapping-panel-title">Kalibratie (Quad-Warp)</h3>
                <label className="mapping-checkbox">
                  <input
                    type="checkbox"
                    checked={showTestPattern}
                    onChange={(e) => setShowTestPattern(e.target.checked)}
                  />
                  <span>Testpatroon op dozen tonen</span>
                </label>

                <div className="mapping-tool-row">
                  <button
                    type="button"
                    className="btn"
                    onClick={resetSelectedWarp}
                    disabled={!selectedBox}
                  >
                    <RotateCcw size={14} />
                    <span>Reset doos</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={resetAllWarps}
                    disabled={boxes.length === 0}
                  >
                    <RotateCcw size={14} />
                    <span>Reset alles</span>
                  </button>
                </div>
              </div>

              {selectedBox ? (
                <div className="mapping-panel-section">
                  <h3 className="mapping-panel-title">
                    Doos #{selectedBox.label || "?"} (x: {selectedBox.x}, y:{" "}
                    {selectedBox.y})
                  </h3>
                  <div className="mapping-corners-table">
                    {selectedBox.quad.map((pt, i) => (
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
                </div>
              ) : (
                <div className="mapping-panel-section">
                  <p className="mapping-muted-note">
                    Klik op een doos op het canvas om de 4 hoekpunten te
                    verslepen.
                  </p>
                </div>
              )}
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
                      setSelectedPlacementId(null);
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

              {selectedPlacement && selectedPlacementItem && (
                <div className="mapping-panel-section mapping-selected-placement">
                  <div className="mapping-selected-header">
                    <strong>{selectedPlacementItem.name}</strong>
                    <span className="tabular mapping-dim-pill">
                      {selectedPlacement.spanW}×{selectedPlacement.spanH}
                    </span>
                  </div>
                  <div className="mapping-tool-row">
                    <button
                      type="button"
                      className={`btn ${selectedPlacement.flipX ? "btn-primary" : ""}`}
                      onClick={() => {
                        setPlacements((prev) =>
                          prev.map((p) =>
                            p.id === selectedPlacement.id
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
                      className={`btn ${selectedPlacement.flipY ? "btn-primary" : ""}`}
                      onClick={() => {
                        setPlacements((prev) =>
                          prev.map((p) =>
                            p.id === selectedPlacement.id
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
                          prev.filter((p) => p.id !== selectedPlacement.id),
                        );
                        setSelectedPlacementId(null);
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
                          setDraggingItemId(item.id);
                        }}
                        onDragEnd={() => {
                          setDraggingItemId(null);
                          setHoverBoxId(null);
                        }}
                        onClick={() =>
                          setActiveBrushItemId(isBrush ? null : item.id)
                        }
                        className={`mapping-lib-card ${isBrush ? "is-active" : ""}`}
                        title={`${item.name} (${item.width}×${item.height}) — klik of sleep naar een doos`}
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
