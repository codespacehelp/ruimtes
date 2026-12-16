import type {
  BoxDef,
  FacetsResponse,
  FramingSettings,
  Item,
  ItemFilters,
  Scene,
  ScenePlacement,
  Setup,
} from "../types";

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // ignore parse errors
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function fetchItems(
  filters: ItemFilters,
): Promise<{ items: Item[]; total: number }> {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.width.trim()) params.set("width", filters.width.trim());
  if (filters.height.trim()) params.set("height", filters.height.trim());
  for (const tag of filters.tags) {
    params.append("tag", tag);
  }
  for (const color of filters.colors) {
    params.append("color", color);
  }
  const qs = params.toString();
  const res = await fetch(qs ? `/api/items?${qs}` : "/api/items");
  return handleJson<{ items: Item[]; total: number }>(res);
}

export async function fetchFacets(): Promise<FacetsResponse> {
  const res = await fetch("/api/facets");
  return handleJson<FacetsResponse>(res);
}

export interface CreateItemPayload {
  file: File;
  thumb?: File | null;
  pot?: File | null;
  name: string;
  filename?: string;
  width: number;
  height: number;
  tags: string[];
  colors: string[];
  framing?: FramingSettings | null;
}

export async function createItem(
  payload: CreateItemPayload,
): Promise<{ item: Item }> {
  const form = new FormData();
  form.append("file", payload.file);
  if (payload.thumb) form.append("thumb", payload.thumb);
  if (payload.pot) form.append("pot", payload.pot);
  form.append("name", payload.name);
  if (payload.filename) form.append("filename", payload.filename);
  form.append("width", String(payload.width));
  form.append("height", String(payload.height));
  form.append("tags", JSON.stringify(payload.tags));
  form.append("colors", JSON.stringify(payload.colors));
  if (payload.framing !== undefined) {
    form.append("framing", payload.framing ? JSON.stringify(payload.framing) : "");
  }

  const res = await fetch("/api/items", {
    method: "POST",
    body: form,
  });
  return handleJson<{ item: Item }>(res);
}

export interface UpdateItemPayload {
  id: number;
  name: string;
  filename: string;
  width: number;
  height: number;
  tags: string[];
  colors: string[];
  file?: File | null;
  thumb?: File | null;
  pot?: File | null;
  framing?: FramingSettings | null;
}

export async function updateItem(
  payload: UpdateItemPayload,
): Promise<{ item: Item }> {
  if (payload.file || payload.thumb || payload.pot) {
    const form = new FormData();
    if (payload.file) form.append("file", payload.file);
    if (payload.thumb) form.append("thumb", payload.thumb);
    if (payload.pot) form.append("pot", payload.pot);
    form.append("name", payload.name);
    form.append("filename", payload.filename);
    form.append("width", String(payload.width));
    form.append("height", String(payload.height));
    form.append("tags", JSON.stringify(payload.tags));
    form.append("colors", JSON.stringify(payload.colors));
    if (payload.framing !== undefined) {
      form.append(
        "framing",
        payload.framing ? JSON.stringify(payload.framing) : "",
      );
    }

    const res = await fetch(`/api/items/${payload.id}`, {
      method: "PUT",
      body: form,
    });
    return handleJson<{ item: Item }>(res);
  }

  const res = await fetch(`/api/items/${payload.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: payload.name,
      filename: payload.filename,
      width: payload.width,
      height: payload.height,
      tags: payload.tags,
      colors: payload.colors,
      ...(payload.framing !== undefined ? { framing: payload.framing } : {}),
    }),
  });
  return handleJson<{ item: Item }>(res);
}

export async function deleteItem(
  id: number,
): Promise<{ deleted: boolean; id: number }> {
  const res = await fetch(`/api/items/${id}`, { method: "DELETE" });
  return handleJson<{ deleted: boolean; id: number }>(res);
}

// --- Mapping: Setups & Scenes ---

export async function fetchSetups(): Promise<{ setups: Setup[] }> {
  const res = await fetch("/api/setups");
  return handleJson<{ setups: Setup[] }>(res);
}

export async function fetchSetupDetail(
  id: number,
): Promise<{ setup: Setup; scenes: Scene[] }> {
  const res = await fetch(`/api/setups/${id}`);
  return handleJson<{ setup: Setup; scenes: Scene[] }>(res);
}

export async function createSetup(payload: {
  name: string;
  gridCols: number;
  gridRows: number;
  boxes: BoxDef[];
}): Promise<{ setup: Setup; scenes: Scene[] }> {
  const res = await fetch("/api/setups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return handleJson<{ setup: Setup; scenes: Scene[] }>(res);
}

export async function updateSetup(payload: {
  id: number;
  name?: string;
  gridCols?: number;
  gridRows?: number;
  boxes?: BoxDef[];
}): Promise<{ setup: Setup }> {
  const { id, ...body } = payload;
  const res = await fetch(`/api/setups/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return handleJson<{ setup: Setup }>(res);
}

export async function deleteSetup(
  id: number,
): Promise<{ deleted: boolean; id: number }> {
  const res = await fetch(`/api/setups/${id}`, { method: "DELETE" });
  return handleJson<{ deleted: boolean; id: number }>(res);
}

export async function createScene(payload: {
  setupId: number;
  name: string;
  background?: string;
  placements?: ScenePlacement[];
}): Promise<{ scene: Scene }> {
  const { setupId, ...body } = payload;
  const res = await fetch(`/api/setups/${setupId}/scenes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return handleJson<{ scene: Scene }>(res);
}

export async function updateScene(payload: {
  id: number;
  name?: string;
  background?: string;
  placements?: ScenePlacement[];
}): Promise<{ scene: Scene }> {
  const { id, ...body } = payload;
  const res = await fetch(`/api/scenes/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return handleJson<{ scene: Scene }>(res);
}

export async function deleteScene(
  id: number,
): Promise<{ deleted: boolean; id: number }> {
  const res = await fetch(`/api/scenes/${id}`, { method: "DELETE" });
  return handleJson<{ deleted: boolean; id: number }>(res);
}
