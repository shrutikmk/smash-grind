import { getFighter } from "../data/fighters";
import { isMainSlug, parseStoreId, storeId, type MainSlug } from "../data/mains";
import { scheduleStoreFlush } from "./diskStore";

const VODS_CHANGED = "smash-grind.vods-changed";

export type VodOrigin = "upload" | "link";

export type VodDownloadStatus = "idle" | "downloading" | "ready" | "error";

export type VodTimestamp = {
  start: string;
  end: string;
  label: string;
};

export type Vod = {
  id: string;
  title: string;
  createdAt: number;
  done: boolean;
  origin: VodOrigin;
  mediaId?: string;
  mediaUrl?: string;
  url?: string;
  platform?: string;
  thumbnail?: string;
  durationLabel?: string;
  embedUrl?: string;
  timestamps: VodTimestamp[];
  downloadStatus: VodDownloadStatus;
  downloadPercent: number;
  downloadText: string;
  downloadError?: string;
  cookiesRequired?: boolean;
  /** Last playback position in the local file, in seconds. */
  resumeSeconds?: number;
  /** Main video file was deleted; the card, notes, and clips stay. */
  fileRemoved?: boolean;
  /** start.gg set this review was created from. */
  setId?: string;
  tournamentId?: string;
  tournamentName?: string;
  /** Your character(s) for this review. */
  meSlugs?: string[];
  /** Opponent character(s) — e.g. Pyra/Mythra + Sora vs the same player. */
  oppSlugs?: string[];
  /** Links copies of the same review across matchup stores when there is no start.gg setId. */
  groupId?: string;
};

const PREFIX = "smash-grind.vods";

function listKey(slug: string): string {
  return `${PREFIX}.${slug}`;
}

function isTimestamp(value: unknown): value is VodTimestamp {
  if (!value || typeof value !== "object") return false;
  const row = value as VodTimestamp;
  return typeof row.start === "string" && typeof row.end === "string" && typeof row.label === "string";
}

function isVod(value: unknown): value is Vod {
  if (!value || typeof value !== "object") return false;
  const vod = value as Vod;
  return (
    typeof vod.id === "string" &&
    typeof vod.title === "string" &&
    typeof vod.createdAt === "number" &&
    typeof vod.done === "boolean" &&
    (vod.origin === "upload" || vod.origin === "link") &&
    Array.isArray(vod.timestamps)
  );
}

function normalizeResume(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 2) return undefined;
  return Math.round(value * 10) / 10;
}

function uniqueSlugs(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" && raw ? [raw] : [];
  const out: string[] = [];
  for (const item of list) {
    const fighter = getFighter(String(item || ""));
    if (fighter && !out.includes(fighter.slug)) out.push(fighter.slug);
  }
  return out;
}

function normalize(raw: Vod): Vod {
  return {
    ...raw,
    timestamps: raw.timestamps.filter(isTimestamp),
    downloadStatus:
      raw.downloadStatus === "downloading"
        ? "idle"
        : (raw.downloadStatus ?? (raw.origin === "upload" || raw.done ? "ready" : "idle")),
    downloadPercent: raw.downloadPercent ?? 0,
    downloadText: raw.downloadText ?? "",
    resumeSeconds: normalizeResume(raw.resumeSeconds),
    fileRemoved: Boolean(raw.fileRemoved),
    setId: typeof raw.setId === "string" && raw.setId ? raw.setId : undefined,
    tournamentId: typeof raw.tournamentId === "string" && raw.tournamentId ? raw.tournamentId : undefined,
    tournamentName: typeof raw.tournamentName === "string" && raw.tournamentName ? raw.tournamentName : undefined,
    meSlugs: uniqueSlugs(raw.meSlugs).length ? uniqueSlugs(raw.meSlugs) : undefined,
    oppSlugs: uniqueSlugs(raw.oppSlugs).length ? uniqueSlugs(raw.oppSlugs) : undefined,
    groupId: typeof raw.groupId === "string" && raw.groupId ? raw.groupId : undefined,
  };
}

export function vodMeSlugs(vod: Vod, fallback: MainSlug): MainSlug[] {
  const slugs = uniqueSlugs(vod.meSlugs).filter(isMainSlug);
  return slugs.length ? slugs : [fallback];
}

export function vodOppSlugs(vod: Vod, fallback: string): string[] {
  const slugs = uniqueSlugs(vod.oppSlugs);
  if (slugs.length) return slugs;
  const fighter = getFighter(fallback);
  return fighter ? [fighter.slug] : [];
}

export function listVods(slug: string): Vod[] {
  try {
    const raw = localStorage.getItem(listKey(slug));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isVod).map(normalize);
  } catch {
    return [];
  }
}

export function fighterHasPendingVods(slug: string): boolean {
  return listVods(slug).some((vod) => !vod.done);
}

export type QueuedVod = {
  vod: Vod;
  main: MainSlug;
  fighterSlug: string;
};

function listStoredVods(): QueuedVod[] {
  const prefix = `${PREFIX}.`;
  const queued: QueuedVod[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    const parsed = parseStoreId(id);
    if (!parsed || !getFighter(parsed.fighterSlug)) continue;
    for (const vod of listVods(id)) {
      queued.push({ vod, ...parsed });
    }
  }
  queued.sort((a, b) => b.vod.createdAt - a.vod.createdAt);
  return queued;
}

export function libraryVodTitle(id: string): string | undefined {
  const hit = listStoredVods().find((item) => item.vod.id === id);
  const title = hit?.vod.title?.trim();
  return title || undefined;
}

export function listPendingVods(): QueuedVod[] {
  return listStoredVods().filter((item) => !item.vod.done);
}

export function listVodsForSet(setId: string): QueuedVod[] {
  if (!setId) return [];
  return listStoredVods().filter((item) => item.vod.setId === setId);
}

export function createLinkedVod(
  slug: string,
  draft: {
    title: string;
    url: string;
    platform?: string;
    thumbnail?: string;
    durationLabel?: string;
    embedUrl?: string;
    timestamps: VodTimestamp[];
    setId?: string;
    tournamentId?: string;
    tournamentName?: string;
    meSlugs?: string[];
    oppSlugs?: string[];
    groupId?: string;
  },
): Vod {
  const vod: Vod = {
    id: newVodId(),
    title: draft.title,
    createdAt: Date.now(),
    done: false,
    origin: "link",
    url: draft.url,
    platform: draft.platform,
    thumbnail: draft.thumbnail,
    durationLabel: draft.durationLabel,
    embedUrl: draft.embedUrl,
    timestamps: draft.timestamps.filter(isTimestamp),
    downloadStatus: "idle",
    downloadPercent: 0,
    downloadText: "",
    setId: draft.setId,
    tournamentId: draft.tournamentId,
    tournamentName: draft.tournamentName,
    meSlugs: uniqueSlugs(draft.meSlugs).length ? uniqueSlugs(draft.meSlugs) : undefined,
    oppSlugs: uniqueSlugs(draft.oppSlugs).length ? uniqueSlugs(draft.oppSlugs) : undefined,
    groupId: draft.groupId || undefined,
  };
  upsertVod(slug, vod);
  return vod;
}

function pairKey(main: MainSlug, opp: string): string {
  return `${main}::${opp}`;
}

function listRelatedVods(vod: Vod): QueuedVod[] {
  const all = listStoredVods();
  if (vod.setId) return all.filter((item) => item.vod.setId === vod.setId);
  if (vod.groupId) {
    return all.filter((item) => item.vod.groupId === vod.groupId || item.vod.id === vod.groupId);
  }
  return all.filter((item) => item.vod.id === vod.id);
}

export type VodCharacterRemoval = {
  store: string;
  vod: Vod;
};

/** Update character labels on a review and keep per-matchup copies in sync. */
export function syncVodCharacters(
  currentStore: string,
  vod: Vod,
  meSlugs: string[],
  oppSlugs: string[],
): { vods: Vod[]; removed: VodCharacterRemoval[] } {
  const parsed = parseStoreId(currentStore);
  if (!parsed) return { vods: listVods(currentStore), removed: [] };

  const mes = uniqueSlugs(meSlugs).filter(isMainSlug);
  const opps = uniqueSlugs(oppSlugs);
  const nextMe = mes.length ? mes : [parsed.main];
  const nextOpp = opps.length ? opps : vodOppSlugs(vod, parsed.fighterSlug);
  const groupId = vod.setId ? vod.groupId : vod.groupId || vod.id;
  const labels: Pick<Vod, "meSlugs" | "oppSlugs" | "groupId"> = {
    meSlugs: nextMe,
    oppSlugs: nextOpp,
    groupId: vod.setId ? vod.groupId : groupId,
  };

  const canClone = vod.origin === "link" && Boolean(vod.url);
  if (!canClone) {
    return { vods: upsertVod(currentStore, { ...vod, ...labels }), removed: [] };
  }

  const desired = new Set<string>();
  for (const me of nextMe) {
    for (const opp of nextOpp) desired.add(pairKey(me, opp));
  }

  const byPair = new Map<string, QueuedVod>();
  byPair.set(pairKey(parsed.main, parsed.fighterSlug), {
    vod,
    main: parsed.main,
    fighterSlug: parsed.fighterSlug,
  });
  for (const item of listRelatedVods({ ...vod, ...labels })) {
    const key = pairKey(item.main, item.fighterSlug);
    if (item.vod.id === vod.id || !byPair.has(key)) byPair.set(key, item);
  }

  const removed: VodCharacterRemoval[] = [];
  for (const [key, item] of byPair) {
    if (!desired.has(key)) continue;
    upsertVod(storeId(item.main, item.fighterSlug), { ...item.vod, ...labels });
  }

  for (const me of nextMe) {
    for (const opp of nextOpp) {
      if (byPair.has(pairKey(me, opp))) continue;
      createLinkedVod(storeId(me, opp), {
        title: vod.title,
        url: vod.url || "",
        platform: vod.platform,
        thumbnail: vod.thumbnail,
        durationLabel: vod.durationLabel,
        embedUrl: vod.embedUrl,
        timestamps: vod.timestamps,
        setId: vod.setId,
        tournamentId: vod.tournamentId,
        tournamentName: vod.tournamentName,
        meSlugs: nextMe,
        oppSlugs: nextOpp,
        groupId: labels.groupId,
      });
    }
  }

  for (const [key, item] of byPair) {
    if (desired.has(key)) continue;
    const sid = storeId(item.main, item.fighterSlug);
    removeVod(sid, item.vod.id);
    removed.push({ store: sid, vod: item.vod });
  }

  return { vods: listVods(currentStore), removed };
}

export function subscribeVodsChanged(onChange: () => void): () => void {
  window.addEventListener(VODS_CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(VODS_CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function emitVodsChanged(): void {
  window.dispatchEvent(new Event(VODS_CHANGED));
}

function saveList(slug: string, vods: Vod[]): void {
  if (vods.length === 0) {
    localStorage.removeItem(listKey(slug));
  } else {
    localStorage.setItem(listKey(slug), JSON.stringify(vods));
  }
  scheduleStoreFlush(slug);
  emitVodsChanged();
}

export function newVodId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

export function saveVods(slug: string, vods: Vod[]): void {
  saveList(slug, vods);
}

export function upsertVod(slug: string, vod: Vod): Vod[] {
  const current = listVods(slug);
  const index = current.findIndex((item) => item.id === vod.id);
  const next = index >= 0 ? current.map((item) => (item.id === vod.id ? vod : item)) : [vod, ...current];
  saveList(slug, next);
  return next;
}

/** Rename a review. Copies of the same set or group pick up the same title. */
export function renameVod(storeKey: string, vodId: string, title: string): Vod[] {
  const current = listVods(storeKey);
  const vod = current.find((item) => item.id === vodId);
  if (!vod) return current;
  const nextTitle = title.trim();
  if (!nextTitle || nextTitle === vod.title) return current;

  for (const item of listRelatedVods(vod)) {
    const sid = storeId(item.main, item.fighterSlug);
    if (sid === storeKey && item.vod.id === vod.id) continue;
    upsertVod(sid, { ...item.vod, title: nextTitle });
  }
  return upsertVod(storeKey, { ...vod, title: nextTitle });
}

export function removeVod(slug: string, id: string): Vod[] {
  const next = listVods(slug).filter((item) => item.id !== id);
  saveList(slug, next);
  return next;
}

export function getVodResume(slug: string, id: string): number | undefined {
  return listVods(slug).find((item) => item.id === id)?.resumeSeconds;
}

/** Persist watch position without a React state update (avoids re-render / re-download loops). */
export function setVodResume(slug: string, id: string, seconds: number | undefined): void {
  const current = listVods(slug);
  const index = current.findIndex((item) => item.id === id);
  if (index < 0) return;
  const nextVal = normalizeResume(seconds);
  if (current[index].resumeSeconds === nextVal) return;
  saveList(
    slug,
    current.map((item) => (item.id === id ? { ...item, resumeSeconds: nextVal } : item)),
  );
}

/** File-relative seek target, or undefined to start at the beginning / first stamp. */
export function resumeSeekSeconds(saved: number | undefined, duration?: number): number | undefined {
  const seconds = normalizeResume(saved);
  if (seconds === undefined) return undefined;
  if (typeof duration === "number" && Number.isFinite(duration) && seconds >= duration - 1) {
    return undefined;
  }
  return seconds;
}

export function parseTimestamp(value: string): number | null {
  const raw = value.trim();
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const parts = raw.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => Number.isNaN(n))) return null;
  return nums.reduce((total, n) => total * 60 + n, 0);
}

export function formatTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

export function spanRange(timestamps: VodTimestamp[]): { start: string; end: string } {
  const filled = timestamps.filter((row) => row.start.trim() || row.end.trim());
  if (filled.length === 0) return { start: "", end: "" };
  const starts = filled.map((row) => row.start.trim()).filter(Boolean);
  const ends = filled.map((row) => row.end.trim()).filter(Boolean);
  return { start: starts[0] ?? "", end: ends[ends.length - 1] ?? "" };
}

export function firstStartSeconds(timestamps: VodTimestamp[]): number {
  for (const row of timestamps) {
    const start = parseTimestamp(row.start);
    if (start !== null) return start;
  }
  return 0;
}

export function emptyTimestamp(): VodTimestamp {
  return { start: "", end: "", label: "" };
}

/** Parse `/clip` args: `1:23 1:45`, `1:23-1:45`, or seconds. */
export function parseClipCommand(raw: string): { start: string; end: string } | null {
  const text = raw.trim().replace(/^clip\s+/i, "");
  if (!text) return null;
  const dashed = text.split(/\s*[-–—]\s*/);
  const parts = dashed.length === 2 ? dashed : text.split(/\s+/);
  if (parts.length !== 2) return null;
  const start = parts[0]?.trim() ?? "";
  const end = parts[1]?.trim() ?? "";
  const startSec = parseTimestamp(start);
  const endSec = parseTimestamp(end);
  if (startSec === null || endSec === null || startSec >= endSec) return null;
  return { start, end };
}
