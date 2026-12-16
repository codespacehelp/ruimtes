import type { BoxDef, ScenePlacement } from "../types";

export const MAPPING_CHANNEL_NAME = "ruimtes-mapping-live";

export interface LiveMappingState {
  setupId: number | null;
  setupName: string;
  gridCols: number;
  gridRows: number;
  boxes: BoxDef[];
  sceneId: number | null;
  sceneName: string;
  background: string;
  placements: ScenePlacement[];
  showTestPattern: boolean;
  selectedBoxId: string | null;
}

export type MappingChannelMessage =
  | { type: "STATE_UPDATE"; payload: LiveMappingState }
  | { type: "OUTPUT_HELLO" }
  | { type: "OUTPUT_PING" }
  | { type: "EDITOR_PONG" };

export function createMappingChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return null;
  }
  return new BroadcastChannel(MAPPING_CHANNEL_NAME);
}
