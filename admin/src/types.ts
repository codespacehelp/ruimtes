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
