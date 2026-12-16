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
