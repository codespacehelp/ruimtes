import { Hono } from "hono";
import type {
  Bindings,
  Box3D,
  BoxFace,
  FacePlacement,
  ProjectorConfig,
  QuadCorners,
  QuadPoint,
  SceneDTO,
  SceneRow,
  SetupDTO,
  SetupRow,
  Vec3,
} from "../types";

export const mappingRoutes = new Hono<{ Bindings: Bindings }>();

const VALID_FACES = new Set<BoxFace>(["front", "back", "left", "right", "top"]);

const DEFAULT_PROJECTOR: ProjectorConfig = {
  position: { x: 0, y: 2.2, z: 6.2 },
  target: { x: 0, y: 0.8, z: 0 },
  fov: 38,
};

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function sanitizeVec3(raw: unknown, fallback: Vec3): Vec3 {
  if (!raw || typeof raw !== "object") return { ...fallback };
  const obj = raw as Record<string, unknown>;
  return {
    x: isFiniteNum(obj.x) ? clamp(obj.x, -50, 50) : fallback.x,
    y: isFiniteNum(obj.y) ? clamp(obj.y, -10, 30) : fallback.y,
    z: isFiniteNum(obj.z) ? clamp(obj.z, -50, 50) : fallback.z,
  };
}

function sanitizeProjector(raw: unknown): ProjectorConfig {
  if (!raw || typeof raw !== "object") {
    return {
      position: { ...DEFAULT_PROJECTOR.position },
      target: { ...DEFAULT_PROJECTOR.target },
      fov: DEFAULT_PROJECTOR.fov,
    };
  }
  const obj = raw as Record<string, unknown>;
  return {
    position: sanitizeVec3(obj.position, DEFAULT_PROJECTOR.position),
    target: sanitizeVec3(obj.target, DEFAULT_PROJECTOR.target),
    fov: isFiniteNum(obj.fov) ? clamp(obj.fov, 10, 120) : DEFAULT_PROJECTOR.fov,
  };
}

function sanitizeQuadOffset(raw: unknown): QuadCorners | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const pts: QuadPoint[] = [];
  for (const p of raw) {
    if (!p || typeof p !== "object") return null;
    const x = (p as Record<string, unknown>).x;
    const y = (p as Record<string, unknown>).y;
    if (!isFiniteNum(x) || !isFiniteNum(y)) return null;
    pts.push({ x: clamp(x, -0.5, 0.5), y: clamp(y, -0.5, 0.5) });
  }
  return pts as QuadCorners;
}

function sanitizeBoxSize(raw: unknown): Vec3 | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const x = isFiniteNum(obj.x) ? clamp(Math.round(obj.x * 2) / 2, 0.5, 8) : 1;
  const y = isFiniteNum(obj.y) ? clamp(Math.round(obj.y * 2) / 2, 0.5, 8) : 1;
  const z = isFiniteNum(obj.z) ? clamp(Math.round(obj.z * 2) / 2, 0.5, 8) : 1;
  if (x === 1 && y === 1 && z === 1) return undefined;
  return { x, y, z };
}

function sanitizeBoxes(raw: unknown): Box3D[] {
  if (!Array.isArray(raw)) return [];
  const out: Box3D[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
    if (!id || seen.has(id)) continue;
    if (!obj.position || typeof obj.position !== "object") continue;

    const position = sanitizeVec3(obj.position, { x: 0, y: 0, z: 0 });
    const rotY = isFiniteNum(obj.rotY) ? clamp(obj.rotY, -360, 360) : 0;
    seen.add(id);

    const box: Box3D = { id, position, rotY };
    const size = sanitizeBoxSize(obj.size);
    if (size) {
      box.size = size;
    }
    if (typeof obj.label === "string" && obj.label.trim()) {
      box.label = obj.label.trim().slice(0, 60);
    }

    if (obj.faceWarps && typeof obj.faceWarps === "object") {
      const warps: Partial<Record<BoxFace, QuadCorners>> = {};
      for (const [k, v] of Object.entries(obj.faceWarps as Record<string, unknown>)) {
        if (!VALID_FACES.has(k as BoxFace)) continue;
        const quad = sanitizeQuadOffset(v);
        if (quad) warps[k as BoxFace] = quad;
      }
      if (Object.keys(warps).length > 0) {
        box.faceWarps = warps;
      }
    }

    out.push(box);
  }
  return out;
}

function sanitizePlacements(raw: unknown): FacePlacement[] {
  if (!Array.isArray(raw)) return [];
  const out: FacePlacement[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
    const boxId =
      typeof obj.boxId === "string" && obj.boxId.trim() ? obj.boxId.trim() : "";
    const face = obj.face as BoxFace;
    const itemId = obj.itemId;
    if (
      !id ||
      seen.has(id) ||
      !boxId ||
      !VALID_FACES.has(face) ||
      !isFiniteNum(itemId) ||
      itemId <= 0
    ) {
      continue;
    }
    seen.add(id);
    const placement: FacePlacement = {
      id,
      boxId,
      face,
      itemId: Math.floor(itemId),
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

function parseSetupPayload(raw: string): {
  projector: ProjectorConfig;
  boxes: Box3D[];
} {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      return {
        projector: sanitizeProjector(obj.projector),
        boxes: sanitizeBoxes(obj.boxes),
      };
    }
    // Legacy v1 array -> empty 3D setup with default projector
    return {
      projector: sanitizeProjector(null),
      boxes: [],
    };
  } catch {
    return {
      projector: sanitizeProjector(null),
      boxes: [],
    };
  }
}

function serializeSetupPayload(
  projector: ProjectorConfig,
  boxes: Box3D[],
): string {
  return JSON.stringify({
    version: 2,
    projector,
    boxes,
  });
}

function parsePlacementsJson(raw: string): FacePlacement[] {
  try {
    return sanitizePlacements(JSON.parse(raw));
  } catch {
    return [];
  }
}

function toSetupDTO(row: SetupRow, sceneCount?: number): SetupDTO {
  const { projector, boxes } = parseSetupPayload(row.boxes_json);
  return {
    id: row.id,
    name: row.name,
    projector,
    boxes,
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

  const setups = rows.results.map((r) =>
    toSetupDTO(r, Number(r.scene_count ?? 0)),
  );
  return c.json({ setups });
});

// POST /api/setups
mappingRoutes.post("/setups", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : "Nieuwe 3D-opstelling";
  const projector = sanitizeProjector(body.projector);
  const boxes = sanitizeBoxes(body.boxes);

  const inserted = await c.env.DB.prepare(
    `INSERT INTO setups (name, grid_cols, grid_rows, boxes_json)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(name, 8, 5, serializeSetupPayload(projector, boxes))
    .run();

  const setupId = Number(inserted.meta.last_row_id);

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

  const currentPayload = parseSetupPayload(existing.boxes_json);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : existing.name;
  const projector =
    body.projector !== undefined
      ? sanitizeProjector(body.projector)
      : currentPayload.projector;
  const boxes =
    body.boxes !== undefined ? sanitizeBoxes(body.boxes) : currentPayload.boxes;

  await c.env.DB.prepare(
    `UPDATE setups
     SET name = ?, boxes_json = ?, updated_at = datetime('now')
     WHERE id = ?`,
  )
    .bind(name, serializeSetupPayload(projector, boxes), id)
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
