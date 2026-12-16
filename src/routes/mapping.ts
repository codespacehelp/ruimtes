import { Hono } from "hono";
import type {
  Bindings,
  BoxDef,
  QuadCorners,
  QuadPoint,
  SceneDTO,
  ScenePlacement,
  SceneRow,
  SetupDTO,
  SetupRow,
} from "../types";

export const mappingRoutes = new Hono<{ Bindings: Bindings }>();

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function sanitizeQuad(raw: unknown): QuadCorners | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const pts: QuadPoint[] = [];
  for (const p of raw) {
    if (!p || typeof p !== "object") return null;
    const x = (p as Record<string, unknown>).x;
    const y = (p as Record<string, unknown>).y;
    if (!isFiniteNum(x) || !isFiniteNum(y)) return null;
    pts.push({ x: clamp(x, -0.5, 1.5), y: clamp(y, -0.5, 1.5) });
  }
  return pts as QuadCorners;
}

function sanitizeBoxes(raw: unknown): BoxDef[] {
  if (!Array.isArray(raw)) return [];
  const out: BoxDef[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
    if (!id || seen.has(id)) continue;
    const x = obj.x;
    const y = obj.y;
    if (!isFiniteNum(x) || !isFiniteNum(y)) continue;
    const quad = sanitizeQuad(obj.quad);
    if (!quad) continue;
    seen.add(id);
    const box: BoxDef = { id, x, y, quad };
    if (typeof obj.label === "string" && obj.label.trim()) {
      box.label = obj.label.trim().slice(0, 60);
    }
    out.push(box);
  }
  return out;
}

function sanitizePlacements(raw: unknown): ScenePlacement[] {
  if (!Array.isArray(raw)) return [];
  const out: ScenePlacement[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
    if (!id || seen.has(id)) continue;
    const itemId = obj.itemId;
    const x = obj.x;
    const y = obj.y;
    const spanW = obj.spanW;
    const spanH = obj.spanH;
    if (
      !isFiniteNum(itemId) ||
      itemId <= 0 ||
      !isFiniteNum(x) ||
      !isFiniteNum(y) ||
      !isFiniteNum(spanW) ||
      spanW <= 0 ||
      !isFiniteNum(spanH) ||
      spanH <= 0
    ) {
      continue;
    }
    seen.add(id);
    const placement: ScenePlacement = {
      id,
      itemId: Math.floor(itemId),
      x,
      y,
      spanW,
      spanH,
    };
    if (isFiniteNum(obj.opacity)) {
      placement.opacity = clamp(obj.opacity, 0, 1);
    }
    if (typeof obj.flipX === "boolean") placement.flipX = obj.flipX;
    if (typeof obj.flipY === "boolean") placement.flipY = obj.flipY;
    out.push(placement);
  }
  return out;
}

function parseBoxesJson(raw: string): BoxDef[] {
  try {
    return sanitizeBoxes(JSON.parse(raw));
  } catch {
    return [];
  }
}

function parsePlacementsJson(raw: string): ScenePlacement[] {
  try {
    return sanitizePlacements(JSON.parse(raw));
  } catch {
    return [];
  }
}

function toSetupDTO(row: SetupRow, sceneCount?: number): SetupDTO {
  return {
    id: row.id,
    name: row.name,
    gridCols: row.grid_cols,
    gridRows: row.grid_rows,
    boxes: parseBoxesJson(row.boxes_json),
    ...(sceneCount !== undefined ? { sceneCount } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSceneDTO(row: SceneRow): SceneDTO {
  return {
    id: row.id,
    setupId: row.setup_id,
    name: row.name,
    background: row.background || "#000000",
    placements: parsePlacementsJson(row.placements_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseId(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

// GET /api/setups
mappingRoutes.get("/setups", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT s.*, (SELECT COUNT(*) FROM scenes sc WHERE sc.setup_id = s.id) AS scene_count
     FROM setups s
     ORDER BY s.updated_at DESC, s.id DESC`,
  ).all<SetupRow & { scene_count: number }>();

  const setups = rows.results.map((r) => toSetupDTO(r, Number(r.scene_count ?? 0)));
  return c.json({ setups });
});

// POST /api/setups
mappingRoutes.post("/setups", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : "Nieuwe opstelling";
  const gridCols = isFiniteNum(body.gridCols)
    ? Math.round(clamp(body.gridCols, 1, 24))
    : 8;
  const gridRows = isFiniteNum(body.gridRows)
    ? Math.round(clamp(body.gridRows, 1, 16))
    : 5;
  const boxes = sanitizeBoxes(body.boxes);

  const inserted = await c.env.DB.prepare(
    `INSERT INTO setups (name, grid_cols, grid_rows, boxes_json)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(name, gridCols, gridRows, JSON.stringify(boxes))
    .run();

  const setupId = Number(inserted.meta.last_row_id);

  // Create a default initial scene for the new setup
  await c.env.DB.prepare(
    `INSERT INTO scenes (setup_id, name, background, placements_json)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(setupId, "Scène 1", "#000000", "[]")
    .run();

  const setupRow = await c.env.DB.prepare("SELECT * FROM setups WHERE id = ?")
    .bind(setupId)
    .first<SetupRow>();
  const scenesRows = await c.env.DB.prepare(
    "SELECT * FROM scenes WHERE setup_id = ? ORDER BY id ASC",
  )
    .bind(setupId)
    .all<SceneRow>();

  if (!setupRow) {
    return c.json({ error: "Opstelling kon niet worden aangemaakt" }, 500);
  }

  return c.json(
    {
      setup: toSetupDTO(setupRow, scenesRows.results.length),
      scenes: scenesRows.results.map(toSceneDTO),
    },
    201,
  );
});

// GET /api/setups/:id
mappingRoutes.get("/setups/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "Ongeldig opstelling-ID" }, 400);

  const setupRow = await c.env.DB.prepare("SELECT * FROM setups WHERE id = ?")
    .bind(id)
    .first<SetupRow>();
  if (!setupRow) return c.json({ error: "Opstelling niet gevonden" }, 404);

  const scenesRows = await c.env.DB.prepare(
    "SELECT * FROM scenes WHERE setup_id = ? ORDER BY id ASC",
  )
    .bind(id)
    .all<SceneRow>();

  return c.json({
    setup: toSetupDTO(setupRow, scenesRows.results.length),
    scenes: scenesRows.results.map(toSceneDTO),
  });
});

// PUT /api/setups/:id
mappingRoutes.put("/setups/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "Ongeldig opstelling-ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT * FROM setups WHERE id = ?")
    .bind(id)
    .first<SetupRow>();
  if (!existing) return c.json({ error: "Opstelling niet gevonden" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : existing.name;
  const gridCols = isFiniteNum(body.gridCols)
    ? Math.round(clamp(body.gridCols, 1, 24))
    : existing.grid_cols;
  const gridRows = isFiniteNum(body.gridRows)
    ? Math.round(clamp(body.gridRows, 1, 16))
    : existing.grid_rows;
  const boxesJson =
    body.boxes !== undefined
      ? JSON.stringify(sanitizeBoxes(body.boxes))
      : existing.boxes_json;

  await c.env.DB.prepare(
    `UPDATE setups
     SET name = ?, grid_cols = ?, grid_rows = ?, boxes_json = ?, updated_at = datetime('now')
     WHERE id = ?`,
  )
    .bind(name, gridCols, gridRows, boxesJson, id)
    .run();

  const updated = await c.env.DB.prepare("SELECT * FROM setups WHERE id = ?")
    .bind(id)
    .first<SetupRow>();

  return c.json({ setup: updated ? toSetupDTO(updated) : toSetupDTO(existing) });
});

// DELETE /api/setups/:id
mappingRoutes.delete("/setups/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "Ongeldig opstelling-ID" }, 400);

  await c.env.DB.prepare("DELETE FROM setups WHERE id = ?").bind(id).run();
  return c.json({ deleted: true, id });
});

// POST /api/setups/:id/scenes
mappingRoutes.post("/setups/:id/scenes", async (c) => {
  const setupId = parseId(c.req.param("id"));
  if (!setupId) return c.json({ error: "Ongeldig opstelling-ID" }, 400);

  const setup = await c.env.DB.prepare("SELECT id FROM setups WHERE id = ?")
    .bind(setupId)
    .first<{ id: number }>();
  if (!setup) return c.json({ error: "Opstelling niet gevonden" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : "Nieuwe scène";
  const background =
    typeof body.background === "string" && /^#[0-9a-fA-F]{6}$/.test(body.background)
      ? body.background
      : "#000000";
  const placements = sanitizePlacements(body.placements);

  const inserted = await c.env.DB.prepare(
    `INSERT INTO scenes (setup_id, name, background, placements_json)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(setupId, name, background, JSON.stringify(placements))
    .run();

  const sceneId = Number(inserted.meta.last_row_id);
  const row = await c.env.DB.prepare("SELECT * FROM scenes WHERE id = ?")
    .bind(sceneId)
    .first<SceneRow>();

  if (!row) {
    return c.json({ error: "Scène kon niet worden aangemaakt" }, 500);
  }

  return c.json({ scene: toSceneDTO(row) }, 201);
});

// PUT /api/scenes/:id
mappingRoutes.put("/scenes/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "Ongeldig scène-ID" }, 400);

  const existing = await c.env.DB.prepare("SELECT * FROM scenes WHERE id = ?")
    .bind(id)
    .first<SceneRow>();
  if (!existing) return c.json({ error: "Scène niet gevonden" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : existing.name;
  const background =
    typeof body.background === "string" && /^#[0-9a-fA-F]{6}$/.test(body.background)
      ? body.background
      : existing.background;
  const placementsJson =
    body.placements !== undefined
      ? JSON.stringify(sanitizePlacements(body.placements))
      : existing.placements_json;

  await c.env.DB.prepare(
    `UPDATE scenes
     SET name = ?, background = ?, placements_json = ?, updated_at = datetime('now')
     WHERE id = ?`,
  )
    .bind(name, background, placementsJson, id)
    .run();

  const updated = await c.env.DB.prepare("SELECT * FROM scenes WHERE id = ?")
    .bind(id)
    .first<SceneRow>();

  return c.json({ scene: updated ? toSceneDTO(updated) : toSceneDTO(existing) });
});

// DELETE /api/scenes/:id
mappingRoutes.delete("/scenes/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (!id) return c.json({ error: "Ongeldig scène-ID" }, 400);

  await c.env.DB.prepare("DELETE FROM scenes WHERE id = ?").bind(id).run();
  return c.json({ deleted: true, id });
});
