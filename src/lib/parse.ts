import type {
  FramingAlign,
  FramingSettings,
  NoiseFilterLevel,
} from "../types";

/**
 * Parse a comma/semicolon-separated list or array into deduplicated, trimmed lowercase strings.
 */
export function normalizeStringList(input: unknown): string[] {
  let raw: string[] = [];

  if (Array.isArray(input)) {
    raw = input.map((v) => String(v));
  } else if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          raw = parsed.map((v) => String(v));
        }
      } catch {
        raw = trimmed.split(/[,;]/);
      }
    } else {
      raw = trimmed.split(/[,;]/);
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of raw) {
    const clean = entry.trim().toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

/**
 * Parse a numeric dimension value (strips trailing "m", "u", "units" and handles commas).
 */
export function parseDimension(input: unknown): number | null {
  if (typeof input === "number") {
    return Number.isFinite(input) && input > 0 ? input : null;
  }
  if (typeof input !== "string") return null;
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/(units?|m)\s*$/i, "")
    .replace(",", ".")
    .trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Sanitize a filename for safe URL and R2 key usage.
 */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "image.png";
  const cleaned = base
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._-]/g, "");
  return cleaned || `image-${Date.now()}.png`;
}

export function inferContentType(
  filename: string,
  fallback = "image/png",
): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".avif")) return "image/avif";
  return fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function parseFraming(input: unknown): FramingSettings | null {
  if (input === null || input === undefined || input === "") return null;

  let obj: unknown = input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed || trimmed === "null") return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    return null;
  }

  const record = obj as Record<string, unknown>;
  const enabled = Boolean(record.enabled);
  const rawPadding = Number(record.padding);
  const padding = Number.isFinite(rawPadding) ? clamp(rawPadding, 0, 0.3) : 0.06;
  const align: FramingAlign = record.align === "bottom" ? "bottom" : "center";
  const noiseFilter: NoiseFilterLevel =
    record.noiseFilter === "off" || record.noiseFilter === "strong"
      ? record.noiseFilter
      : "normal";
  const rawZoom = Number(record.zoom);
  const zoom = Number.isFinite(rawZoom) ? clamp(rawZoom, 0.25, 5) : 1;
  const rawOffsetX = Number(record.offsetX);
  const offsetX = Number.isFinite(rawOffsetX) ? clamp(rawOffsetX, -1, 1) : 0;
  const rawOffsetY = Number(record.offsetY);
  const offsetY = Number.isFinite(rawOffsetY) ? clamp(rawOffsetY, -1, 1) : 0;

  return {
    enabled,
    padding: Math.round(padding * 1000) / 1000,
    align,
    noiseFilter,
    zoom: Math.round(zoom * 1000) / 1000,
    offsetX: Math.round(offsetX * 1000) / 1000,
    offsetY: Math.round(offsetY * 1000) / 1000,
  };
}
