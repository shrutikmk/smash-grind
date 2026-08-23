export const BLOCK_WIDTH_MIN = 32;
export const BLOCK_WIDTH_MAX = 100;

export function clampBlockWidth(value: unknown, fallback = BLOCK_WIDTH_MAX): number {
  if (value == null || value === "") return fallback;
  const n = typeof value === "number" ? value : Number.parseFloat(String(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(BLOCK_WIDTH_MAX, Math.max(BLOCK_WIDTH_MIN, Math.round(n)));
}

export function parseOptionalBlockWidth(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number.parseFloat(String(value));
  if (!Number.isFinite(n)) return null;
  return clampBlockWidth(n);
}
