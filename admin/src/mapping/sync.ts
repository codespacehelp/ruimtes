import type { Box3D, FacePlacement, ProjectorConfig } from "../types";

export const MAPPING_CHANNEL_NAME = "ruimtes-mapping-live";

export interface LiveMappingState {
  setupId: number | null;
  setupName: string;
  projector: ProjectorConfig;
  boxes: Box3D[];
  sceneId: number | null;
  sceneName: string;
  background: string;
  placements: FacePlacement[];
  showTestPattern: boolean;
  selectedFaceKey: string | null;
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
