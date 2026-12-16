/**
 * Map Dutch color names to perceptual OKLCH swatches for quick visual scanning.
 */
const COLOR_SWATCHES: Record<string, string> = {
  geel: "oklch(86% 0.17 95)",
  blauw: "oklch(58% 0.16 250)",
  grijs: "oklch(62% 0 0)",
  oranje: "oklch(70% 0.18 50)",
  zwart: "oklch(18% 0 0)",
  rood: "oklch(58% 0.21 25)",
  wit: "oklch(97% 0 0)",
  bruin: "oklch(48% 0.08 55)",
  roos: "oklch(74% 0.14 350)",
  roze: "oklch(74% 0.14 350)",
  groen: "oklch(60% 0.15 145)",
  paars: "oklch(55% 0.17 300)",
  zilver: "oklch(78% 0.01 250)",
  goud: "oklch(76% 0.14 85)",
  beige: "oklch(85% 0.04 80)",
};

export function getColorSwatch(colorName: string): string {
  return (
    COLOR_SWATCHES[colorName.trim().toLowerCase()] ?? "oklch(65% 0.03 250)"
  );
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatUnits(width: number, height: number): string {
  return `${width} × ${height} u`;
}
