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
