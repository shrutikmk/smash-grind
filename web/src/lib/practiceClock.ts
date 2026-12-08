import { MAINS, type MainSlug } from "../data/mains";

/**
 * Per-character practice countdown. Each main keeps its own clock.
 * localStorage is the fast cache; every write also goes to data/stats/practice-clocks.json
 * via the local server so progress survives restarts and cleared browser data.
 */
export const PRACTICE_CLOCK_STORAGE_KEY = "smash-grind.practice-clocks.v1";
/** Same-tab updates. `storage` only fires in other tabs. */
export const PRACTICE_CLOCK_EVENT = "smash-grind:practice-clock";

function notifyPracticeClocks(): void {
  if (typeof window === "undefined") return;
  queueMicrotask(() => window.dispatchEvent(new Event(PRACTICE_CLOCK_EVENT)));
}
const HOUR_MS = 60 * 60 * 1000;
export const DEFAULT_PRACTICE_CLOCK_MS = 10 * HOUR_MS;
const PRACTICE_CLOCK_DEFAULTS: Partial<Record<MainSlug, number>> = {
  inkling: 15 * HOUR_MS,
};
const PRACTICE_CLOCK_API = "/api/stats/practice-clocks";

export function defaultPracticeClockMs(main: MainSlug): number {
  return PRACTICE_CLOCK_DEFAULTS[main] ?? DEFAULT_PRACTICE_CLOCK_MS;
}

export type PracticeClock = {
  durationMs: number;
  remainingMs: number;
  running: boolean;
  startedAt: number | null;
  done: boolean;
  customized: boolean;
};

export function freshPracticeClock(main: MainSlug): PracticeClock {
  const durationMs = defaultPracticeClockMs(main);
  return {
    durationMs,
    remainingMs: durationMs,
    running: false,
    startedAt: null,
    done: false,
    customized: false,
  };
}

function isMain(value: string): value is MainSlug {
  return MAINS.some((main) => main.slug === value);
}

function sanitize(raw: unknown, main: MainSlug): PracticeClock {
  const base = freshPracticeClock(main);
  if (!raw || typeof raw !== "object") return base;
  const row = raw as Record<string, unknown>;
  const durationMs =
    typeof row.durationMs === "number" && Number.isFinite(row.durationMs) && row.durationMs > 0
      ? row.durationMs
      : base.durationMs;
  const remainingMs =
    typeof row.remainingMs === "number" && Number.isFinite(row.remainingMs)
      ? Math.max(0, row.remainingMs)
      : durationMs;
  const startedAt =
    typeof row.startedAt === "number" && Number.isFinite(row.startedAt) && row.startedAt > 0
      ? row.startedAt
      : null;
  const running = row.running === true && startedAt != null;
  const clock: PracticeClock = {
    durationMs,
    remainingMs,
    running,
    startedAt: running ? startedAt : null,
    done: row.done === true,
    customized: row.customized === true,
  };
  // An untouched clock saved under an older default adopts this main's current default.
  const untouched =
    !clock.running &&
    !clock.done &&
    !clock.customized &&
    clock.remainingMs >= clock.durationMs &&
    clock.durationMs === DEFAULT_PRACTICE_CLOCK_MS;
  return untouched ? base : clock;
}

export function readPracticeClocks(): Record<MainSlug, PracticeClock> {
  const clocks: Record<MainSlug, PracticeClock> = {
    inkling: freshPracticeClock("inkling"),
    terry: freshPracticeClock("terry"),
    hero: freshPracticeClock("hero"),
  };
  try {
    const raw = localStorage.getItem(PRACTICE_CLOCK_STORAGE_KEY);
    if (!raw) return clocks;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return clocks;
    for (const [key, value] of Object.entries(parsed)) {
      if (!isMain(key)) continue;
      clocks[key] = sanitize(value, key);
    }
  } catch {
    /* private mode or bad json */
  }
  return clocks;
}

function localUpdatedAt(): number | null {
  try {
    const raw = localStorage.getItem(PRACTICE_CLOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { updatedAt?: unknown };
    return typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0;
  } catch {
    return null;
  }
}

function pushToServer(payload: string): void {
  void fetch(PRACTICE_CLOCK_API, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch(() => {
    /* server offline; localStorage still holds it and hydrate re-pushes later */
  });
}

function writeAll(clocks: Record<MainSlug, PracticeClock>): void {
  const payload = JSON.stringify({ ...clocks, updatedAt: Date.now() });
  try {
    localStorage.setItem(PRACTICE_CLOCK_STORAGE_KEY, payload);
  } catch {
    /* quota / private mode */
  }
  notifyPracticeClocks();
  pushToServer(payload);
}

/**
 * Reconcile with the on-disk copy. Newer side wins: server data is adopted into
 * localStorage (returns true); otherwise local data is pushed to the server.
 */
export async function hydratePracticeClocks(): Promise<boolean> {
  try {
    const res = await fetch(PRACTICE_CLOCK_API);
    if (!res.ok) return false;
    const server = (await res.json()) as { updatedAt?: number };
    const serverAt = typeof server.updatedAt === "number" ? server.updatedAt : 0;
    const localAt = localUpdatedAt();
    if (serverAt > 0 && (localAt == null || serverAt > localAt)) {
      localStorage.setItem(PRACTICE_CLOCK_STORAGE_KEY, JSON.stringify(server));
      notifyPracticeClocks();
      return true;
    }
    if (localAt != null && localAt >= serverAt) {
      const raw = localStorage.getItem(PRACTICE_CLOCK_STORAGE_KEY);
      if (raw) pushToServer(raw);
    }
  } catch {
    /* offline */
  }
  return false;
}

export function readPracticeClock(main: MainSlug): PracticeClock {
  return readPracticeClocks()[main];
}

export function writePracticeClock(main: MainSlug, clock: PracticeClock): void {
  const clocks = readPracticeClocks();
  clocks[main] = clock;
  writeAll(clocks);
}

/** Minutes from `45`, `10h`, `1h30m`, or `30m`. */
export function parseDurationInput(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = parseInt(s, 10);
    return n > 0 ? n : null;
  }
  const hm = s.match(/^(\d+)h(\d+)m$/);
  if (hm) {
    const total = parseInt(hm[1], 10) * 60 + parseInt(hm[2], 10);
    return total > 0 ? total : null;
  }
  const hOnly = s.match(/^(\d+)h$/);
  if (hOnly) {
    const total = parseInt(hOnly[1], 10) * 60;
    return total > 0 ? total : null;
  }
  const mOnly = s.match(/^(\d+)m$/);
  if (mOnly) {
    const total = parseInt(mOnly[1], 10);
    return total > 0 ? total : null;
  }
  return null;
}

/** Milliseconds from `H:MM:SS`, `MM:SS`, a bare minute count, or `10h` / `30m`. */
export function parseTimerClockInput(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  const hms = s.match(/^(\d{1,3}):([0-5]?\d):([0-5]?\d)$/);
  if (hms) {
    const ms = (parseInt(hms[1], 10) * 3600 + parseInt(hms[2], 10) * 60 + parseInt(hms[3], 10)) * 1000;
    return ms > 0 ? ms : null;
  }
  const msOnly = s.match(/^(\d{1,4}):([0-5]?\d)$/);
  if (msOnly) {
    const ms = (parseInt(msOnly[1], 10) * 60 + parseInt(msOnly[2], 10)) * 1000;
    return ms > 0 ? ms : null;
  }
  if (/^\d{1,4}$/.test(s)) {
    const mins = parseInt(s, 10);
    return mins > 0 ? mins * 60 * 1000 : null;
  }
  const parsedMins = parseDurationInput(s);
  return parsedMins && parsedMins > 0 ? parsedMins * 60 * 1000 : null;
}

export function formatPracticeClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function liveRemainingMs(clock: PracticeClock, now = Date.now()): number {
  if (!clock.running || clock.startedAt == null) return clock.remainingMs;
  return Math.max(0, clock.remainingMs - (now - clock.startedAt));
}

export function settlePracticeClock(clock: PracticeClock, now = Date.now()): PracticeClock {
  if (!clock.running || clock.startedAt == null) return clock;
  if (clock.remainingMs - (now - clock.startedAt) > 0) return clock;
  return { ...clock, remainingMs: 0, running: false, startedAt: null, done: true };
}

/** Mark any clock that reached zero while this page was closed or showing another main. */
export function settlePracticeClocks(now = Date.now()): boolean {
  const clocks = readPracticeClocks();
  let changed = false;
  for (const main of MAINS) {
    const next = settlePracticeClock(clocks[main.slug], now);
    if (next !== clocks[main.slug]) {
      clocks[main.slug] = next;
      changed = true;
    }
  }
  if (changed) writeAll(clocks);
  return changed;
}

export function pausePracticeClock(clock: PracticeClock, now = Date.now()): PracticeClock {
  if (!clock.running) return clock;
  return {
    ...clock,
    remainingMs: liveRemainingMs(clock, now),
    running: false,
    startedAt: null,
  };
}

export function startPracticeClock(clock: PracticeClock, now = Date.now()): PracticeClock {
  const live = liveRemainingMs(clock, now);
  const remaining = clock.done || live <= 0 ? clock.durationMs : live;
  return {
    ...clock,
    remainingMs: remaining,
    running: true,
    startedAt: now,
    done: false,
  };
}

export function resetPracticeClock(main: MainSlug): PracticeClock {
  return freshPracticeClock(main);
}

export function commitPracticeClock(main: MainSlug, ms: number): PracticeClock {
  return {
    durationMs: ms,
    remainingMs: ms,
    running: false,
    startedAt: null,
    done: false,
    customized: ms !== defaultPracticeClockMs(main),
  };
}
