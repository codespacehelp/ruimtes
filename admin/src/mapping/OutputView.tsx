import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { useItems } from "../api/queries";
import { fetchSetupDetail } from "../api/client";
import type { Item } from "../types";
import { QuadWarpCanvas } from "./QuadWarpCanvas";
import { DEFAULT_PROJECTOR, projectBoxesForBeamer } from "./geometry";
import {
  createMappingChannel,
  type LiveMappingState,
  type MappingChannelMessage,
} from "./sync";

const EMPTY_FILTERS = {
  q: "",
  tags: [] as string[],
  colors: [] as string[],
  width: "",
  height: "",
};

export function OutputView() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const setupIdParam = Number(params.get("setup") || "0") || null;
  const sceneIdParam = Number(params.get("scene") || "0") || null;

  const itemsQuery = useItems(EMPTY_FILTERS);
  const itemsById = useMemo(() => {
    const map = new Map<number, Item>();
    for (const item of itemsQuery.data?.items ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [itemsQuery.data?.items]);

  const [state, setState] = useState<LiveMappingState>({
    setupId: setupIdParam,
    setupName: "",
    projector: DEFAULT_PROJECTOR,
    boxes: [],
    sceneId: sceneIdParam,
    sceneName: "",
    background: "#000000",
    placements: [],
    showTestPattern: false,
    selectedFaceKey: null,
  });
  const [connected, setConnected] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const hasLiveUpdateRef = useRef(false);

  useEffect(() => {
    if (!setupIdParam) return;
    let cancelled = false;
    fetchSetupDetail(setupIdParam)
      .then(({ setup, scenes }) => {
        if (cancelled || hasLiveUpdateRef.current) return;
        const activeScene =
          scenes.find((s) => s.id === sceneIdParam) ?? scenes[0] ?? null;
        setState((prev) => ({
          ...prev,
          setupId: setup.id,
          setupName: setup.name,
          projector: setup.projector,
          boxes: setup.boxes,
          sceneId: activeScene?.id ?? null,
          sceneName: activeScene?.name ?? "",
          background: activeScene?.background ?? "#000000",
          placements: activeScene?.placements ?? [],
        }));
      })
      .catch(() => {
        // Ignore if setup does not exist
      });
    return () => {
      cancelled = true;
    };
  }, [setupIdParam, sceneIdParam]);

  useEffect(() => {
    const channel = createMappingChannel();
    if (!channel) return;

    channel.onmessage = (ev: MessageEvent<MappingChannelMessage>) => {
      const msg = ev.data;
      if (msg.type === "STATE_UPDATE") {
        hasLiveUpdateRef.current = true;
        setConnected(true);
        setState(msg.payload);
      } else if (msg.type === "EDITOR_PONG") {
        setConnected(true);
      }
    };

    channel.postMessage({ type: "OUTPUT_HELLO" } satisfies MappingChannelMessage);

    return () => {
      channel.close();
    };
  }, []);

  useEffect(() => {
    let timer = window.setTimeout(() => setHudVisible(false), 3000);
    const onMove = () => {
      setHudVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHudVisible(false), 2500);
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        if (document.fullscreenElement) {
          void document.exitFullscreen();
        } else {
          void document.documentElement.requestFullscreen();
        }
      }
    };

    window.addEventListener("mousemove", onMove);
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("mousemove", onMove);
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const projectedFaces = useMemo(
    () =>
      projectBoxesForBeamer(state.boxes, state.projector, state.placements),
    [state.boxes, state.projector, state.placements],
  );

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen();
    }
  };

  return (
    <div
      className={`output-root ${hudVisible ? "" : "is-cursor-hidden"}`}
      style={{ backgroundColor: state.background }}
      onDoubleClick={toggleFullscreen}
    >
      <div className="output-stage-wrap">
        <QuadWarpCanvas
          faces={projectedFaces}
          itemsById={itemsById}
          background={state.background}
          showTestPattern={state.showTestPattern}
          showEmptyFaces={false}
          selectedFaceKey={state.showTestPattern ? state.selectedFaceKey : null}
          className="output-canvas"
        />
      </div>

      <div className={`output-hud ${hudVisible ? "is-visible" : ""}`}>
        <span className="output-hud-status">
          <span
            className={`output-dot ${connected ? "is-live" : ""}`}
            aria-hidden="true"
          />
          {connected ? "Live gesynchroniseerd" : "D1-weergave"}
          {state.setupName ? ` · ${state.setupName}` : ""}
          {state.sceneName ? ` / ${state.sceneName}` : ""}
        </span>
        <button
          type="button"
          className="output-hud-btn"
          onClick={toggleFullscreen}
          title="Volledig scherm (F of dubbelklik)"
        >
          {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          <span>{isFullscreen ? "Sluit fullscreen" : "Fullscreen (F)"}</span>
        </button>
      </div>
    </div>
  );
}
