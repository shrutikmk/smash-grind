import fs from "node:fs";
import path from "node:path";
import { STATS_DIR } from "./db.mjs";

// Durable copy of the per-main practice clocks. The browser keeps a localStorage
// cache; this file survives browser-data clears and machine restarts.
const CLOCKS_FILE = path.join(STATS_DIR, "practice-clocks.json");
const MAINS = ["inkling", "terry", "hero"];

function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeClock(raw) {
  if (!raw || typeof raw !== "object") return null;
  const durationMs = num(raw.durationMs);
  if (durationMs == null || durationMs <= 0) return null;
  const remainingMs = num(raw.remainingMs);
  const startedAt = num(raw.startedAt);
  const running = raw.running === true && startedAt != null && startedAt > 0;
  return {
    durationMs,
    remainingMs: remainingMs == null ? durationMs : Math.max(0, remainingMs),
    running,
    startedAt: running ? startedAt : null,
    done: raw.done === true,
    customized: raw.customized === true,
  };
}

export function normalizeClocks(raw) {
  const doc = { updatedAt: 0 };
  if (!raw || typeof raw !== "object") return doc;
  const updatedAt = num(raw.updatedAt);
  if (updatedAt != null && updatedAt > 0) doc.updatedAt = updatedAt;
  for (const slug of MAINS) {
    const clock = normalizeClock(raw[slug]);
    if (clock) doc[slug] = clock;
  }
  return doc;
}

export function readClocks() {
  try {
    return normalizeClocks(JSON.parse(fs.readFileSync(CLOCKS_FILE, "utf8")));
  } catch {
    return { updatedAt: 0 };
  }
}

export function writeClocks(raw) {
  const doc = normalizeClocks(raw);
  if (!doc.updatedAt) doc.updatedAt = Date.now();
  fs.mkdirSync(STATS_DIR, { recursive: true });
  const tmp = `${CLOCKS_FILE}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(tmp, CLOCKS_FILE);
  return doc;
}
