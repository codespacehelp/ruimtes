import { Hono } from "hono";
import type { Bindings, FacetsResponse, ItemDTO, ItemRow } from "../types";
import {
  inferContentType,
  normalizeStringList,
  parseDimension,
  parseFraming,
  sanitizeFilename,
} from "../lib/parse";
import {
  computePotDimensions,
  getPotKey,
  getThumbKey,
} from "../lib/variants";

export const apiRoutes = new Hono<{ Bindings: Bindings }>();

function encodeR2Path(key: string): string {
  return key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function buildMediaUrl(key: string, updatedAt: string): string {
  const version = encodeURIComponent(updatedAt);
  return `/media/${encodeR2Path(key)}?v=${version}`;
}

async function moveR2Object(
  bucket: R2Bucket,
  oldKey: string,
  newKey: string,
  fallbackContentType: string,
): Promise<void> {
  if (oldKey === newKey) return;
  const currentObj = await bucket.get(oldKey);
  if (!currentObj) return;
  const buf = await currentObj.arrayBuffer();
  await bucket.put(newKey, buf, {
    httpMetadata: currentObj.httpMetadata ?? {
      contentType: fallbackContentType,
    },
  });
  await bucket.delete(oldKey);
}

async function hydrateItems(
  db: D1Database,
  rows: ItemRow[],
): Promise<ItemDTO[]> {
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => "?").join(",");

  const [tagsResult, colorsResult] = await Promise.all([
    db
      .prepare(
        `SELECT item_id, tag FROM item_tags WHERE item_id IN (${placeholders}) ORDER BY tag ASC`,
      )
      .bind(...ids)
      .all<{ item_id: number; tag: string }>(),
    db
      .prepare(
        `SELECT item_id, color FROM item_colors WHERE item_id IN (${placeholders}) ORDER BY color ASC`,
      )
      .bind(...ids)
      .all<{ item_id: number; color: string }>(),
  ]);

  const tagsByItem = new Map<number, string[]>();
  for (const row of tagsResult.results) {
    const list = tagsByItem.get(row.item_id) ?? [];
    list.push(row.tag);
    tagsByItem.set(row.item_id, list);
  }

  const colorsByItem = new Map<number, string[]>();
  for (const row of colorsResult.results) {
    const list = colorsByItem.get(row.item_id) ?? [];
    list.push(row.color);
    colorsByItem.set(row.item_id, list);
  }

  return rows.map((row) => {
    const pot = computePotDimensions(row.width, row.height);
    return {
      id: row.id,
      name: row.name,
      filename: row.filename,
      r2Key: row.r2_key,
      imageUrl: buildMediaUrl(row.r2_key, row.updated_at),
      thumbUrl: buildMediaUrl(getThumbKey(row.r2_key), row.updated_at),
      potUrl: buildMediaUrl(getPotKey(row.r2_key), row.updated_at),
      potWidth: pot.width,
      potHeight: pot.height,
      width: row.width,
      height: row.height,
      contentType: row.content_type,
      fileSize: row.file_size,
      framing: parseFraming(row.framing_json),
      tags: tagsByItem.get(row.id) ?? [],
      colors: colorsByItem.get(row.id) ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

async function getItemById(
  db: D1Database,
  id: number,
): Promise<ItemDTO | null> {
  const row = await db
    .prepare("SELECT * FROM items WHERE id = ?")
    .bind(id)
    .first<ItemRow>();
  if (!row) return null;
  const [item] = await hydrateItems(db, [row]);
  return item ?? null;
}

/**
 * GET /api/items
 * Query params:
 *   q      - free-text search across name, filename, tags, colors
 *   tag    - one or more tags (comma-separated or repeated), OR-matched
 *   color  - one or more colors (comma-separated or repeated), OR-matched
 *   width  - exact width in units
 *   height - exact height in units
 */
apiRoutes.get("/items", async (c) => {
  const q = (c.req.query("q") ?? "").trim().toLowerCase();
  const tagParams = c.req.queries("tag") ?? [];
  const colorParams = c.req.queries("color") ?? [];
  const widthParam = c.req.query("width");
  const heightParam = c.req.query("height");

  const tags = normalizeStringList(tagParams.join(","));
  const colors = normalizeStringList(colorParams.join(","));
  const width = widthParam ? parseDimension(widthParam) : null;
  const height = heightParam ? parseDimension(heightParam) : null;

  const conditions: string[] = [];
  const bindings: unknown[] = [];

  if (width !== null) {
    conditions.push("i.width = ?");
    bindings.push(width);
  }
  if (height !== null) {
    conditions.push("i.height = ?");
    bindings.push(height);
  }

  if (tags.length > 0) {
    const placeholders = tags.map(() => "?").join(", ");
    conditions.push(
      `EXISTS (SELECT 1 FROM item_tags t WHERE t.item_id = i.id AND t.tag IN (${placeholders}))`,
    );
    bindings.push(...tags);
  }

  if (colors.length > 0) {
    const placeholders = colors.map(() => "?").join(", ");
    conditions.push(
      `EXISTS (SELECT 1 FROM item_colors cl WHERE cl.item_id = i.id AND cl.color IN (${placeholders}))`,
    );
    bindings.push(...colors);
  }

  if (q) {
    const terms = q.split(/\s+/).filter(Boolean);
    for (const term of terms) {
      const pattern = `%${term}%`;
      conditions.push(`(
        LOWER(i.name) LIKE ?
        OR LOWER(i.filename) LIKE ?
        OR EXISTS (SELECT 1 FROM item_tags t WHERE t.item_id = i.id AND LOWER(t.tag) LIKE ?)
        OR EXISTS (SELECT 1 FROM item_colors cl WHERE cl.item_id = i.id AND LOWER(cl.color) LIKE ?)
      )`);
      bindings.push(pattern, pattern, pattern, pattern);
    }
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `SELECT i.* FROM items i ${whereClause} ORDER BY i.id ASC`;

  const { results } = await c.env.DB.prepare(sql)
    .bind(...bindings)
    .all<ItemRow>();
  const items = await hydrateItems(c.env.DB, results);

  return c.json({ items, total: items.length });
});

/**
 * GET /api/facets
 * Returns available tags, colors, widths, heights, and size pairs with counts.
 */
apiRoutes.get("/facets", async (c) => {
  const [tagsRes, colorsRes, widthsRes, heightsRes, sizesRes, totalRes] =
    await Promise.all([
      c.env.DB.prepare(
        "SELECT tag AS value, COUNT(*) AS count FROM item_tags GROUP BY tag ORDER BY count DESC, tag ASC",
      ).all<{
        value: string;
        count: number;
      }>(),
      c.env.DB.prepare(
        "SELECT color AS value, COUNT(*) AS count FROM item_colors GROUP BY color ORDER BY count DESC, color ASC",
      ).all<{ value: string; count: number }>(),
      c.env.DB.prepare(
        "SELECT DISTINCT width FROM items ORDER BY width ASC",
      ).all<{ width: number }>(),
      c.env.DB.prepare(
        "SELECT DISTINCT height FROM items ORDER BY height ASC",
      ).all<{ height: number }>(),
      c.env.DB.prepare(
        "SELECT width, height, COUNT(*) AS count FROM items GROUP BY width, height ORDER BY count DESC, width ASC, height ASC",
      ).all<{ width: number; height: number; count: number }>(),
      c.env.DB.prepare("SELECT COUNT(*) AS total FROM items").first<{
        total: number;
      }>(),
    ]);

  const payload: FacetsResponse = {
    tags: tagsRes.results,
    colors: colorsRes.results,
    widths: widthsRes.results.map((r) => r.width),
    heights: heightsRes.results.map((r) => r.height),
    sizes: sizesRes.results,
    total: totalRes?.total ?? 0,
  };

  return c.json(payload);
});

/**
 * GET /api/items/:id
 */
apiRoutes.get("/items/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: "Ongeldig ID" }, 400);
  }

  const item = await getItemById(c.env.DB, id);
  if (!item) {
    return c.json({ error: "Beeld niet gevonden" }, 404);
  }
  return c.json({ item });
});

/**
 * POST /api/items
 * Upload a new image to R2 and store metadata in D1.
 */
apiRoutes.post("/items", async (c) => {
  const formData = await c.req.formData();
  const file = formData.get("file");
  const thumbFile = formData.get("thumb");
  const potFile = formData.get("pot");
  const rawName = String(formData.get("name") ?? "").trim();
  const rawFilename = String(formData.get("filename") ?? "").trim();
  const width = parseDimension(formData.get("width"));
  const height = parseDimension(formData.get("height"));
  const tags = normalizeStringList(formData.get("tags"));
  const colors = normalizeStringList(formData.get("colors"));
  const framing = parseFraming(formData.get("framing"));
  const framingJson = framing ? JSON.stringify(framing) : null;

  if (!(file instanceof File) || file.size === 0) {
    return c.json({ error: "Een afbeeldingsbestand is verplicht." }, 400);
  }
  if (!rawName) {
    return c.json({ error: "Naam is verplicht." }, 400);
  }
  if (width === null || height === null) {
    return c.json(
      { error: "Breedte en hoogte moeten geldige getallen groter dan 0 zijn." },
      400,
    );
  }

  let filename = sanitizeFilename(rawFilename || file.name);

  // Ensure unique filename if collision exists
  const existing = await c.env.DB.prepare(
    "SELECT id FROM items WHERE filename = ?",
  )
    .bind(filename)
    .first();
  if (existing) {
    const dotIdx = filename.lastIndexOf(".");
    const stem = dotIdx > 0 ? filename.slice(0, dotIdx) : filename;
    const ext = dotIdx > 0 ? filename.slice(dotIdx) : ".png";
    filename = `${stem}-${Date.now()}${ext}`;
  }

  const contentType = file.type || inferContentType(filename);
  const buffer = await file.arrayBuffer();

  const uploads: Promise<unknown>[] = [
    c.env.MEDIA_BUCKET.put(filename, buffer, {
      httpMetadata: { contentType },
    }),
  ];

  if (thumbFile instanceof File && thumbFile.size > 0) {
    const thumbBuf = await thumbFile.arrayBuffer();
    uploads.push(
      c.env.MEDIA_BUCKET.put(getThumbKey(filename), thumbBuf, {
        httpMetadata: { contentType: thumbFile.type || "image/webp" },
      }),
    );
  }

  if (potFile instanceof File && potFile.size > 0) {
    const potBuf = await potFile.arrayBuffer();
    uploads.push(
      c.env.MEDIA_BUCKET.put(getPotKey(filename), potBuf, {
        httpMetadata: { contentType: potFile.type || "image/png" },
      }),
    );
  }

  await Promise.all(uploads);

  const insertResult = await c.env.DB.prepare(
    `INSERT INTO items (name, filename, r2_key, width, height, content_type, file_size, framing_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      rawName,
      filename,
      filename,
      width,
      height,
      contentType,
      buffer.byteLength,
      framingJson,
    )
    .run();

  const newId = Number(insertResult.meta.last_row_id);

  const statements: D1PreparedStatement[] = [];
  for (const tag of tags) {
    statements.push(
      c.env.DB.prepare(
        "INSERT OR IGNORE INTO item_tags (item_id, tag) VALUES (?, ?)",
      ).bind(newId, tag),
    );
  }
  for (const color of colors) {
    statements.push(
      c.env.DB.prepare(
        "INSERT OR IGNORE INTO item_colors (item_id, color) VALUES (?, ?)",
      ).bind(newId, color),
    );
  }
  if (statements.length > 0) {
    await c.env.DB.batch(statements);
  }

  const item = await getItemById(c.env.DB, newId);
  return c.json({ item }, 201);
});

/**
 * PUT /api/items/:id
 * Update metadata (JSON or multipart/form-data with optional replacement image).
 */
apiRoutes.put("/items/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: "Ongeldig ID" }, 400);
  }

  const existing = await c.env.DB.prepare("SELECT * FROM items WHERE id = ?")
    .bind(id)
    .first<ItemRow>();
  if (!existing) {
    return c.json({ error: "Beeld niet gevonden" }, 404);
  }

  const contentTypeHeader = c.req.header("content-type") ?? "";
  let name = existing.name;
  let filename = existing.filename;
  let width: number | null = existing.width;
  let height: number | null = existing.height;
  let tags: string[] | null = null;
  let colors: string[] | null = null;
  let replacementFile: File | null = null;
  let thumbFile: File | null = null;
  let potFile: File | null = null;
  let framingJson: string | null = existing.framing_json ?? null;

  if (contentTypeHeader.includes("multipart/form-data")) {
    const formData = await c.req.formData();
    if (formData.has("name")) name = String(formData.get("name") ?? "").trim();
    if (formData.has("filename")) {
      const f = String(formData.get("filename") ?? "").trim();
      if (f) filename = sanitizeFilename(f);
    }
    if (formData.has("width")) width = parseDimension(formData.get("width"));
    if (formData.has("height")) height = parseDimension(formData.get("height"));
    if (formData.has("tags")) tags = normalizeStringList(formData.get("tags"));
    if (formData.has("colors"))
      colors = normalizeStringList(formData.get("colors"));
    if (formData.has("framing")) {
      const parsedFraming = parseFraming(formData.get("framing"));
      framingJson = parsedFraming ? JSON.stringify(parsedFraming) : null;
    }

    const maybeFile = formData.get("file");
    if (maybeFile instanceof File && maybeFile.size > 0) {
      replacementFile = maybeFile;
    }
    const maybeThumb = formData.get("thumb");
    if (maybeThumb instanceof File && maybeThumb.size > 0) {
      thumbFile = maybeThumb;
    }
    const maybePot = formData.get("pot");
    if (maybePot instanceof File && maybePot.size > 0) {
      potFile = maybePot;
    }
  } else {
    const body = await c.req.json<Record<string, unknown>>();
    if ("name" in body) name = String(body.name ?? "").trim();
    if (
      "filename" in body &&
      typeof body.filename === "string" &&
      body.filename.trim()
    ) {
      filename = sanitizeFilename(body.filename);
    }
    if ("width" in body) width = parseDimension(body.width);
    if ("height" in body) height = parseDimension(body.height);
    if ("tags" in body) tags = normalizeStringList(body.tags);
    if ("colors" in body) colors = normalizeStringList(body.colors);
    if ("framing" in body) {
      const parsedFraming = parseFraming(body.framing);
      framingJson = parsedFraming ? JSON.stringify(parsedFraming) : null;
    }
  }

  if (!name) {
    return c.json({ error: "Naam is verplicht." }, 400);
  }
  if (width === null || height === null) {
    return c.json(
      { error: "Breedte en hoogte moeten geldige getallen groter dan 0 zijn." },
      400,
    );
  }

  // Check filename conflict if renamed
  if (filename !== existing.filename) {
    const clash = await c.env.DB.prepare(
      "SELECT id FROM items WHERE filename = ? AND id != ?",
    )
      .bind(filename, id)
      .first();
    if (clash) {
      return c.json({ error: `Bestandsnaam '${filename}' bestaat al.` }, 409);
    }
  }

  let r2Key = existing.r2_key;
  let fileContentType = existing.content_type;
  let fileSize = existing.file_size;

  if (replacementFile) {
    const newKey = filename;
    const buffer = await replacementFile.arrayBuffer();
    fileContentType = replacementFile.type || inferContentType(newKey);
    fileSize = buffer.byteLength;

    await c.env.MEDIA_BUCKET.put(newKey, buffer, {
      httpMetadata: { contentType: fileContentType },
    });

    if (existing.r2_key !== newKey) {
      await c.env.MEDIA_BUCKET.delete(existing.r2_key);
    }
    r2Key = newKey;
  } else if (filename !== existing.r2_key) {
    // Copy R2 object to new key if user renamed filename
    await moveR2Object(
      c.env.MEDIA_BUCKET,
      existing.r2_key,
      filename,
      existing.content_type,
    );
    r2Key = filename;
  }

  const oldThumbKey = getThumbKey(existing.r2_key);
  const newThumbKey = getThumbKey(r2Key);
  if (thumbFile) {
    const thumbBuf = await thumbFile.arrayBuffer();
    await c.env.MEDIA_BUCKET.put(newThumbKey, thumbBuf, {
      httpMetadata: { contentType: thumbFile.type || "image/webp" },
    });
    if (oldThumbKey !== newThumbKey) {
      await c.env.MEDIA_BUCKET.delete(oldThumbKey);
    }
  } else if (oldThumbKey !== newThumbKey) {
    await moveR2Object(
      c.env.MEDIA_BUCKET,
      oldThumbKey,
      newThumbKey,
      "image/webp",
    );
  }

  const oldPotKey = getPotKey(existing.r2_key);
  const newPotKey = getPotKey(r2Key);
  if (potFile) {
    const potBuf = await potFile.arrayBuffer();
    await c.env.MEDIA_BUCKET.put(newPotKey, potBuf, {
      httpMetadata: { contentType: potFile.type || "image/png" },
    });
    if (oldPotKey !== newPotKey) {
      await c.env.MEDIA_BUCKET.delete(oldPotKey);
    }
  } else if (oldPotKey !== newPotKey) {
    await moveR2Object(c.env.MEDIA_BUCKET, oldPotKey, newPotKey, "image/png");
  }

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE items
       SET name = ?, filename = ?, r2_key = ?, width = ?, height = ?, content_type = ?, file_size = ?, framing_json = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).bind(
      name,
      filename,
      r2Key,
      width,
      height,
      fileContentType,
      fileSize,
      framingJson,
      id,
    ),
  ];

  if (tags !== null) {
    statements.push(
      c.env.DB.prepare("DELETE FROM item_tags WHERE item_id = ?").bind(id),
    );
    for (const tag of tags) {
      statements.push(
        c.env.DB.prepare(
          "INSERT OR IGNORE INTO item_tags (item_id, tag) VALUES (?, ?)",
        ).bind(id, tag),
      );
    }
  }

  if (colors !== null) {
    statements.push(
      c.env.DB.prepare("DELETE FROM item_colors WHERE item_id = ?").bind(id),
    );
    for (const color of colors) {
      statements.push(
        c.env.DB.prepare(
          "INSERT OR IGNORE INTO item_colors (item_id, color) VALUES (?, ?)",
        ).bind(id, color),
      );
    }
  }

  await c.env.DB.batch(statements);

  const item = await getItemById(c.env.DB, id);
  return c.json({ item });
});

/**
 * DELETE /api/items/:id
 * Removes item from D1 (cascading tags & colors) and deletes original image from R2.
 */
apiRoutes.delete("/items/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: "Ongeldig ID" }, 400);
  }

  const existing = await c.env.DB.prepare(
    "SELECT r2_key FROM items WHERE id = ?",
  )
    .bind(id)
    .first<{ r2_key: string }>();
  if (!existing) {
    return c.json({ error: "Beeld niet gevonden" }, 404);
  }

  await c.env.DB.prepare("DELETE FROM items WHERE id = ?").bind(id).run();
  await Promise.all([
    c.env.MEDIA_BUCKET.delete(existing.r2_key),
    c.env.MEDIA_BUCKET.delete(getThumbKey(existing.r2_key)),
    c.env.MEDIA_BUCKET.delete(getPotKey(existing.r2_key)),
  ]);

  return c.json({ deleted: true, id });
});
