export interface Bindings {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  ASSETS?: Fetcher;
  GIT_SHA?: string;
  DEPLOYED_AT?: string;
}

export type FramingAlign = "center" | "bottom";
export type NoiseFilterLevel = "off" | "normal" | "strong";

export interface FramingSettings {
  enabled: boolean;
  padding: number;
  align: FramingAlign;
  noiseFilter: NoiseFilterLevel;
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface ItemRow {
  id: number;
  name: string;
  filename: string;
  r2_key: string;
  width: number;
  height: number;
  content_type: string;
  file_size: number;
  framing_json: string | null;
  created_at: string;
  updated_at: string;
}

export interface ItemDTO {
  id: number;
  name: string;
  filename: string;
  r2Key: string;
  imageUrl: string;
  thumbUrl: string;
  potUrl: string;
  potWidth: number;
  potHeight: number;
  width: number;
  height: number;
  contentType: string;
  fileSize: number;
  framing: FramingSettings | null;
  tags: string[];
  colors: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FacetCount {
  value: string;
  count: number;
}

export interface SizeFacet {
  width: number;
  height: number;
  count: number;
}

export interface FacetsResponse {
  tags: FacetCount[];
  colors: FacetCount[];
  widths: number[];
  heights: number[];
  sizes: SizeFacet[];
  total: number;
}

export type BoxFace = "front" | "back" | "left" | "right" | "top";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface QuadPoint {
  x: number;
  y: number;
}

export type QuadCorners = [QuadPoint, QuadPoint, QuadPoint, QuadPoint];

export interface Box3D {
  id: string;
  label?: string;
  position: Vec3;
  size?: Vec3;
  rotY: number;
  faceWarps?: Partial<Record<BoxFace, QuadCorners>>;
}

export interface ProjectorConfig {
  position: Vec3;
  target: Vec3;
  fov: number;
}

export interface SetupRow {
  id: number;
  name: string;
  grid_cols: number;
  grid_rows: number;
  boxes_json: string;
  created_at: string;
  updated_at: string;
}

export interface SetupDTO {
  id: number;
  name: string;
  projector: ProjectorConfig;
  boxes: Box3D[];
  sceneCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface FacePlacement {
  id: string;
  boxId: string;
  face: BoxFace;
  itemId: number;
  opacity?: number;
  flipX?: boolean;
  flipY?: boolean;
}

export interface SceneRow {
  id: number;
  setup_id: number;
  name: string;
  background: string;
  placements_json: string;
  created_at: string;
  updated_at: string;
}

export interface SceneDTO {
  id: number;
  setupId: number;
  name: string;
  background: string;
  placements: FacePlacement[];
  createdAt: string;
  updatedAt: string;
}
