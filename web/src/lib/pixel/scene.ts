import { blit, contactRow, fillRect, putPixel, type Sprite } from "./compile";
import { getSprite } from "./sprites";

export const SCENE_W = 192;
export const SCENE_H = 76;
export const LOOP_MS = 7800;

const PLATFORM_Y = 66;
const LEFT_SLOT = 16;
const RIGHT_SLOT = 148;
const SLOT_W = 28;

type SceneInput = {
  mainSlug: string;
  fighterSlug: string;
  accent: string;
  accentDeep: string;
  reducedMotion: boolean;
};

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mix(a: string, b: string, t: number): string {
  const na = parseInt(a.slice(1), 16);
  const nb = parseInt(b.slice(1), 16);
  const u = Math.max(0, Math.min(1, t));
  const ch = (shift: number) =>
    Math.round((((na >> shift) & 255) * (1 - u) + ((nb >> shift) & 255) * u));
  const r = ch(16);
  const g = ch(8);
  const bl = ch(0);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

function feetY(sprite: Sprite): number {
  const contact = contactRow(sprite.idle);
  return PLATFORM_Y - (contact + 1) + (sprite.float ? -3 : 0);
}

function slotX(slotLeft: number, spriteW: number): number {
  return slotLeft + Math.max(0, Math.floor((SLOT_W - spriteW) / 2));
}

function hop(phase: number): number {
  if (phase < 0.6 || phase > 0.78) return 0;
  const u = (phase - 0.6) / 0.18;
  return -Math.round(Math.sin(u * Math.PI) * 4);
}

/** Mid-air sprites bob as a whole — squatting a jump pose reads as a stiff hover. */
function hover(t: number): number {
  return -Math.round(1 + (Math.sin(t / 200) + 1) * 1.5);
}

function airY(sprite: Sprite, t: number, phase: number): number {
  if (sprite.planted) return 0;
  if (sprite.float) return hover(t);
  return hop(phase);
}

function pose(sprite: Sprite, bob: boolean, acting: boolean): (string | null)[][] {
  if (sprite.float) return sprite.idle;
  if ((acting || bob) && sprite.act) return sprite.act;
  return sprite.idle;
}

export function paintScene(pixels: Uint32Array, ms: number, input: SceneInput): void {
  pixels.fill(0);
  const { mainSlug, fighterSlug, accent, accentDeep, reducedMotion } = input;
  const main = getSprite(mainSlug);
  const other = getSprite(fighterSlug);
  const t = reducedMotion ? 0 : ms;
  const phase = reducedMotion ? 0.12 : (t % LOOP_MS) / LOOP_MS;
  const bobL = !reducedMotion && Math.floor(t / 260) % 2 === 1;
  const bobR = !reducedMotion && Math.floor((t + 130) / 260) % 2 === 1;
  const acting = !reducedMotion && phase >= 0.3 && phase < 0.58;
  const replying = !reducedMotion && mainSlug === "inkling" && fighterSlug === "mario" && phase >= 0.6 && phase < 0.86;
  const seed = hash(`${mainSlug}:${fighterSlug}`);

  drawSky(pixels, accent, accentDeep);
  drawClouds(pixels, t, seed);
  drawBattlefield(pixels, accent, t);

  const leftX = slotX(LEFT_SLOT, main.w) + (acting && mainSlug === "terry" ? 5 : 0);
  const rightX = slotX(RIGHT_SLOT, other.w) - (replying ? 2 : 0);
  drawShadow(pixels, leftX, main.w);
  drawShadow(pixels, rightX, other.w);

  blit(pixels, SCENE_W, SCENE_H, pose(main, bobL, acting), leftX, feetY(main) + airY(main, t, 0), true);
  blit(
    pixels,
    SCENE_W,
    SCENE_H,
    pose(other, bobR && !replying, replying),
    rightX,
    feetY(other) + (replying ? 0 : airY(other, t, phase)),
    false,
  );

  if (!reducedMotion) {
    drawModeFx(pixels, mainSlug, fighterSlug, phase, accent);
  }
}

function drawSky(pixels: Uint32Array, accent: string, accentDeep: string): void {
  const top = mix("#4a6a88", accentDeep, 0.18);
  const mid = mix("#7a9ab0", accent, 0.12);
  const bot = mix("#c4d4dc", "#a8c8c8", 0.35);
  const topD = mix(top, "#2a4058", 0.22);
  const midD = mix(mid, accentDeep, 0.1);
  const botD = mix(bot, "#88b0b0", 0.15);
  for (let y = 0; y < SCENE_H; y++) {
    const u = y / (SCENE_H - 1);
    const a = u < 0.55 ? mix(top, mid, u / 0.55) : mix(mid, bot, (u - 0.55) / 0.45);
    const b = u < 0.55 ? mix(topD, midD, u / 0.55) : mix(midD, botD, (u - 0.55) / 0.45);
    for (let x = 0; x < SCENE_W; x++) {
      putPixel(pixels, SCENE_W, SCENE_H, x, y, (x + y) % 2 === 0 ? a : b);
    }
  }
}

function drawClouds(pixels: Uint32Array, ms: number, seed: number): void {
  const drift = Math.floor(ms / 480) % 2;
  const clouds = [
    { x: 8 + (seed % 7), y: 8, w: 16 },
    { x: 124 + ((seed >>> 6) % 9), y: 6, w: 20 },
    { x: 70 + ((seed >>> 12) % 5), y: 11, w: 12 },
  ];
  for (const cloud of clouds) {
    const x = cloud.x + drift;
    fillRect(pixels, SCENE_W, SCENE_H, x + 2, cloud.y, cloud.w - 4, 1, "#e8eef4");
    fillRect(pixels, SCENE_W, SCENE_H, x, cloud.y + 1, cloud.w, 2, "#e8eef4");
    fillRect(pixels, SCENE_W, SCENE_H, x + 1, cloud.y + 3, cloud.w - 2, 1, "#d0d8e4");
  }
}

const STONE = "#c8d0c0";
const STONE_H = "#e4ece0";
const CYAN = "#3ce8d4";
const CYAN_D = "#1aa898";
const HULL = "#2c3c4c";
const HULL_H = "#3e5466";
const HULL_D = "#182430";
const HEX = "#243040";
const GLOW = "#2ec8bc";

function drawSoftPlat(pixels: Uint32Array, x: number, y: number, w: number, rim: string): void {
  fillRect(pixels, SCENE_W, SCENE_H, x + 1, y, w - 2, 1, STONE_H);
  putPixel(pixels, SCENE_W, SCENE_H, x, y, STONE);
  putPixel(pixels, SCENE_W, SCENE_H, x + w - 1, y, STONE);
  fillRect(pixels, SCENE_W, SCENE_H, x, y + 1, w, 1, rim);
  fillRect(pixels, SCENE_W, SCENE_H, x + 1, y + 2, w - 2, 1, HULL);
  putPixel(pixels, SCENE_W, SCENE_H, x + 2, y + 2, HULL_D);
  putPixel(pixels, SCENE_W, SCENE_H, x + w - 3, y + 2, HULL_D);
}

function drawBattlefield(pixels: Uint32Array, accent: string, ms: number): void {
  const pulse = Math.floor(ms / 380) % 2 === 0;
  const rim = pulse ? CYAN : mix(CYAN, accent, 0.22);
  const rimDeep = pulse ? CYAN_D : mix(CYAN_D, accent, 0.18);

  drawSoftPlat(pixels, 78, 18, 36, rim);
  drawSoftPlat(pixels, 24, 34, 28, rim);
  drawSoftPlat(pixels, 140, 34, 28, rim);

  const x0 = 18;
  const span = 156;
  const py = PLATFORM_Y;

  fillRect(pixels, SCENE_W, SCENE_H, x0 + 3, py, span - 6, 1, STONE_H);
  fillRect(pixels, SCENE_W, SCENE_H, x0 + 2, py, 1, 1, STONE);
  fillRect(pixels, SCENE_W, SCENE_H, x0 + span - 3, py, 1, 1, STONE);
  fillRect(pixels, SCENE_W, SCENE_H, x0, py + 1, span, 1, rim);
  putPixel(pixels, SCENE_W, SCENE_H, x0 + 1, py, rim);
  putPixel(pixels, SCENE_W, SCENE_H, x0 + span - 2, py, rim);

  fillRect(pixels, SCENE_W, SCENE_H, x0, py + 2, span, 1, HULL_H);
  fillRect(pixels, SCENE_W, SCENE_H, x0 + 1, py + 3, span - 2, 1, HULL);
  fillRect(pixels, SCENE_W, SCENE_H, x0 + 3, py + 4, span - 6, 1, HULL);
  fillRect(pixels, SCENE_W, SCENE_H, x0 + 6, py + 5, span - 12, 1, HULL_D);
  fillRect(pixels, SCENE_W, SCENE_H, x0 + 11, py + 6, span - 22, 1, HULL_D);
  fillRect(pixels, SCENE_W, SCENE_H, x0 + 18, py + 7, span - 36, 1, "#101820");

  for (let x = x0 + 8; x < x0 + span - 8; x += 7) {
    putPixel(pixels, SCENE_W, SCENE_H, x, py + 3, HEX);
    putPixel(pixels, SCENE_W, SCENE_H, x + 2, py + 3, HEX);
    putPixel(pixels, SCENE_W, SCENE_H, x + 1, py + 4, HEX);
  }

  const cx = x0 + Math.floor(span / 2);
  fillRect(pixels, SCENE_W, SCENE_H, cx - 10, py + 5, 20, 1, rimDeep);
  fillRect(pixels, SCENE_W, SCENE_H, cx - 7, py + 6, 14, 1, GLOW);
  fillRect(pixels, SCENE_W, SCENE_H, cx - 4, py + 7, 8, 1, mix(GLOW, "#104848", 0.35));
  putPixel(pixels, SCENE_W, SCENE_H, cx, py + 4, rim);

  putPixel(pixels, SCENE_W, SCENE_H, x0, py + 2, HULL_D);
  putPixel(pixels, SCENE_W, SCENE_H, x0 + span - 1, py + 2, HULL_D);
  putPixel(pixels, SCENE_W, SCENE_H, x0 + 2, py + 4, HULL_D);
  putPixel(pixels, SCENE_W, SCENE_H, x0 + span - 3, py + 4, HULL_D);
}

function drawShadow(pixels: Uint32Array, x: number, spriteW: number): void {
  const w = Math.max(10, spriteW - 6);
  fillRect(pixels, SCENE_W, SCENE_H, x + 2, PLATFORM_Y + 1, w, 1, "#1a1824");
}

function drawModeFx(
  pixels: Uint32Array,
  mainSlug: string,
  fighterSlug: string,
  phase: number,
  accent: string,
): void {
  if (mainSlug === "inkling") drawInk(pixels, phase);
  else if (mainSlug === "terry") drawPunch(pixels, phase);
  else if (mainSlug === "hero") drawSpell(pixels, phase, accent);
  if (mainSlug === "inkling" && fighterSlug === "mario") drawFireball(pixels, phase);
}

function drawInk(pixels: Uint32Array, phase: number): void {
  const orange = "#ff6a22";
  const deep = "#d44a12";
  if (phase >= 0.34 && phase < 0.56) {
    const u = (phase - 0.34) / 0.22;
    const x = 52 + Math.round(u * 64);
    const y = 44 - Math.round(Math.sin(u * Math.PI) * 12);
    fillRect(pixels, SCENE_W, SCENE_H, x, y, 2, 2, orange);
    putPixel(pixels, SCENE_W, SCENE_H, x + 2, y, "#ff8a4a");
    putPixel(pixels, SCENE_W, SCENE_H, x, y + 2, deep);
  }
  if (phase >= 0.48 && phase < 0.9) {
    const fade = phase < 0.7 ? 1 : 1 - (phase - 0.7) / 0.2;
    if (fade > 0.35) {
      fillRect(pixels, SCENE_W, SCENE_H, 108, PLATFORM_Y, 12, 1, orange);
      putPixel(pixels, SCENE_W, SCENE_H, 107, PLATFORM_Y, deep);
      putPixel(pixels, SCENE_W, SCENE_H, 120, PLATFORM_Y, deep);
      fillRect(pixels, SCENE_W, SCENE_H, 110, PLATFORM_Y - 1, 6, 1, orange);
    }
  }
}

/** Mario answers the ink with a fireball on the same lob, traveling back toward Inkling. */
function drawFireball(pixels: Uint32Array, phase: number): void {
  const yellow = "#ffe14a";
  const orange = "#ff6a18";
  const red = "#e02010";
  const dark = "#a81808";

  if (phase >= 0.6 && phase < 0.82) {
    const u = (phase - 0.6) / 0.22;
    const x = 140 - Math.round(u * 64);
    const y = 44 - Math.round(Math.sin(u * Math.PI) * 12);
    const spin = Math.floor(u * 8) % 2 === 0;
    // Same blob as the ink shot, mirrored so the hot pixel leads toward Inkling.
    fillRect(pixels, SCENE_W, SCENE_H, x + 1, y, 2, 2, spin ? orange : red);
    putPixel(pixels, SCENE_W, SCENE_H, x + 1, y + 1, spin ? yellow : orange);
    putPixel(pixels, SCENE_W, SCENE_H, x, y, spin ? yellow : orange);
    putPixel(pixels, SCENE_W, SCENE_H, x + 2, y + 2, dark);
  }

  if (phase >= 0.74 && phase < 0.92) {
    const fade = phase < 0.84 ? 1 : 1 - (phase - 0.84) / 0.08;
    if (fade > 0.4) {
      fillRect(pixels, SCENE_W, SCENE_H, 72, PLATFORM_Y, 12, 1, red);
      putPixel(pixels, SCENE_W, SCENE_H, 71, PLATFORM_Y, dark);
      putPixel(pixels, SCENE_W, SCENE_H, 84, PLATFORM_Y, dark);
      fillRect(pixels, SCENE_W, SCENE_H, 76, PLATFORM_Y - 1, 6, 1, orange);
      putPixel(pixels, SCENE_W, SCENE_H, 78, PLATFORM_Y - 2, yellow);
    }
  }
}

function drawPunch(pixels: Uint32Array, phase: number): void {
  if (phase < 0.36 || phase > 0.5) return;
  const u = (phase - 0.36) / 0.14;
  const x = 58 + Math.round(u * 18);
  const y = 46;
  fillRect(pixels, SCENE_W, SCENE_H, x, y, 2, 2, "#f0d060");
  putPixel(pixels, SCENE_W, SCENE_H, x + 2, y, "#fff0c0");
  putPixel(pixels, SCENE_W, SCENE_H, x + 2, y + 1, "#e04020");
  putPixel(pixels, SCENE_W, SCENE_H, x - 1, y + 1, "#c03018");
}

function drawSpell(pixels: Uint32Array, phase: number, accent: string): void {
  if (phase < 0.32 || phase > 0.68) return;
  const sparkle = ["#fff6c0", "#f0d060", "#ffe8a0", accent];
  for (let i = 0; i < 8; i++) {
    const local = (phase * 8 + i * 0.17) % 1;
    if (local < 0.3 || local > 0.95) continue;
    const x = 50 + ((i * 14) % 86);
    const y = 22 + Math.round(local * 26) + (i % 3);
    putPixel(pixels, SCENE_W, SCENE_H, x, y, sparkle[i % sparkle.length]!);
    putPixel(pixels, SCENE_W, SCENE_H, x, y - 1, "#fffce8");
    putPixel(pixels, SCENE_W, SCENE_H, x + 1, y, "#fffce8");
  }
}
