export type Pal = Record<string, string>;

export type Sprite = {
  w: number;
  h: number;
  idle: (string | null)[][];
  act: (string | null)[][] | null;
  mark: (string | null)[][] | null;
  float: boolean;
  planted: boolean;
};

const TRANSPARENT = new Set([".", " ", ""]);

function parseGrid(raw: string, pal: Pal, label: string): (string | null)[][] {
  const rows = raw
    .replace(/^\n/, "")
    .replace(/\n[ \t]*$/, "")
    .split("\n")
    .map((row) => row.trim());
  if (rows.length === 0 || rows.every((row) => row.length === 0)) {
    throw new Error(`Empty pixel art: ${label}`);
  }
  const w = Math.max(...rows.map((row) => row.length));
  const grid: (string | null)[][] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]!.padEnd(w, ".");
    const out: (string | null)[] = [];
    for (let x = 0; x < w; x++) {
      const ch = row[x]!;
      if (TRANSPARENT.has(ch)) {
        out.push(null);
        continue;
      }
      const color = pal[ch];
      if (!color) {
        throw new Error(`Unknown pixel '${ch}' in ${label} at ${x},${y}`);
      }
      out.push(color);
    }
    grid.push(out);
  }
  return grid;
}

const INDEX_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function paleHex(hex: string | null): boolean {
  if (!hex) return true;
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const L = 0.299 * r + 0.587 * g + 0.114 * b;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const S = mx === 0 ? 0 : (mx - mn) / mx;
  return L >= 236 && S < 0.08 || L >= 200 && S < 0.14;
}

/** Drop leftover white halo connected to the canvas edge. Interior whites stay. */
function stripHalo(grid: (string | null)[][]): (string | null)[][] {
  const h = grid.length;
  const w = grid[0]?.length ?? 0;
  const out = grid.map((row) => row.slice());
  const seen: boolean[][] = Array.from({ length: h }, () => Array(w).fill(false));
  const q: [number, number][] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h || seen[y]![x]) return;
    const color = out[y]![x] ?? null;
    if (color && !paleHex(color)) return;
    seen[y]![x] = true;
    out[y]![x] = null;
    q.push([x, y]);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  while (q.length > 0) {
    const [x, y] = q.pop()!;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
  return out;
}

/** Lowest row that still looks like feet / a body, not a 1–3px weapon sliver. */
export function contactRow(grid: (string | null)[][]): number {
  const h = grid.length;
  if (h === 0) return 0;
  const counts = grid.map((row) => row.reduce((n, color) => n + (color ? 1 : 0), 0));
  const peak = Math.max(...counts, 1);
  const minWide = Math.max(5, Math.round(peak * 0.28));
  for (let y = h - 1; y >= 0; y--) {
    if (counts[y]! >= minWide) return y;
  }
  return h - 1;
}

function squat(grid: (string | null)[][]): (string | null)[][] {
  const h = grid.length;
  const w = grid[0]?.length ?? 0;
  if (h < 5) return grid;
  const out = grid.map((row) => row.slice());
  const feet = contactRow(grid);
  for (let y = feet - 1; y >= 1; y--) {
    out[y] = grid[y - 1]!.slice();
  }
  out[0] = Array.from({ length: w }, () => null);
  return out;
}

/** Flip the propeller rows so a clown-car idle spins instead of squatting. */
function spinRotor(grid: (string | null)[][]): (string | null)[][] {
  const h = grid.length;
  if (h < 4) return grid;
  const out = grid.map((row) => row.slice());
  const rotor = Math.min(3, Math.max(2, Math.round(h * 0.12)));
  for (let y = h - rotor; y < h; y++) {
    out[y] = grid[y]!.slice().reverse();
  }
  return out;
}

export function fromIndexed(
  id: string,
  palList: string[],
  art: string,
  extra?: { float?: boolean; keepHalo?: boolean; rotor?: boolean },
): Sprite {
  const pal: Pal = {};
  palList.forEach((hex, i) => {
    const ch = INDEX_DIGITS[i];
    if (ch) pal[ch] = hex;
  });
  const parsed = parseGrid(art, pal, id);
  const idle = extra?.keepHalo ? parsed : stripHalo(parsed);
  return {
    w: idle[0]?.length ?? 0,
    h: idle.length,
    idle,
    act: extra?.rotor ? spinRotor(idle) : extra?.float ? idle : squat(idle),
    mark: null,
    float: extra?.float ?? false,
    planted: extra?.rotor ?? false,
  };
}

export function compile(
  pal: Pal,
  body: string,
  extra?: { act?: string; mark?: string; float?: boolean; planted?: boolean; id?: string },
): Sprite {
  const id = extra?.id ?? "sprite";
  const idle = parseGrid(body, pal, id);
  return {
    w: idle[0]?.length ?? 0,
    h: idle.length,
    idle,
    act: extra?.act ? parseGrid(extra.act, pal, `${id}:act`) : extra?.float ? idle : squat(idle),
    mark: extra?.mark ? parseGrid(extra.mark, pal, `${id}:mark`) : null,
    float: extra?.float ?? false,
    planted: extra?.planted ?? false,
  };
}

export function pack(hex: string): number {
  const h = hex.startsWith("#") ? hex.slice(1) : hex;
  const n = h.length === 3
    ? parseInt(h[0]! + h[0] + h[1] + h[1] + h[2] + h[2], 16)
    : parseInt(h.slice(0, 6), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (255 << 24) | (b << 16) | (g << 8) | r;
}

const SHADOW = pack("#07050a");

export function blit(
  pixels: Uint32Array,
  stride: number,
  height: number,
  grid: (string | null)[][],
  originX: number,
  originY: number,
  flip: boolean,
  shadow = true,
): void {
  const h = grid.length;
  const w = grid[0]?.length ?? 0;
  if (shadow) {
    for (let y = 0; y < h; y++) {
      const row = grid[y]!;
      const dy = originY + y + 1;
      if (dy < 0 || dy >= height) continue;
      for (let x = 0; x < w; x++) {
        if (!row[x]) continue;
        const dx = originX + (flip ? w - 1 - x : x) + 1;
        if (dx < 0 || dx >= stride) continue;
        pixels[dy * stride + dx] = SHADOW;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    const row = grid[y]!;
    const dy = originY + y;
    if (dy < 0 || dy >= height) continue;
    for (let x = 0; x < w; x++) {
      const color = row[x];
      if (!color) continue;
      const dx = originX + (flip ? w - 1 - x : x);
      if (dx < 0 || dx >= stride) continue;
      pixels[dy * stride + dx] = pack(color);
    }
  }
}

export function putPixel(pixels: Uint32Array, stride: number, height: number, x: number, y: number, hex: string): void {
  if (x < 0 || y < 0 || x >= stride || y >= height) return;
  pixels[y * stride + x] = pack(hex);
}

export function fillRect(
  pixels: Uint32Array,
  stride: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
  hex: string,
): void {
  const color = pack(hex);
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(stride, x + w);
  const y1 = Math.min(height, y + h);
  for (let py = y0; py < y1; py++) {
    const row = py * stride;
    for (let px = x0; px < x1; px++) pixels[row + px] = color;
  }
}
