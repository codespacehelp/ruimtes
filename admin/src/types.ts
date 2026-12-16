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

export interface Item {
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

export interface ItemFilters {
  q: string;
  tags: string[];
  colors: string[];
  width: string;
  height: string;
}

export interface QuadPoint {
  x: number;
  y: number;
}

export type QuadCorners = [QuadPoint, QuadPoint, QuadPoint, QuadPoint];

export interface BoxDef {
  id: string;
  label?: string;
  x: number;
  y: number;
  quad: QuadCorners;
}

export interface Setup {
  id: number;
  name: string;
  gridCols: number;
  gridRows: number;
  boxes: BoxDef[];
  sceneCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScenePlacement {
  id: string;
  itemId: number;
  x: number;
  y: number;
  spanW: number;
  spanH: number;
  opacity?: number;
  flipX?: boolean;
  flipY?: boolean;
}

export interface Scene {
  id: number;
  setupId: number;
  name: string;
  background: string;
  placements: ScenePlacement[];
  createdAt: string;
  updatedAt: string;
}
