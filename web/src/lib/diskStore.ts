/** Persist notes / lists to data/notes/ via the local media API.
 *  localStorage stays the synchronous cache; disk is the durable copy.
 */

const NOTES_PREFIX = "smash-grind.notes.";
const PLAYERS_PREFIX = "smash-grind.players.";
const VODS_PREFIX = "smash-grind.vods.";
const STAGES_PREFIX = "smash-grind.stages.";
const REV_PREFIX = "smash-grind.store.rev.";

const FLUSH_MS = 400;

export type StoreDocument = {
  id: string;
  updatedAt?: string;
  general?: string;
  combos?: string;
  matchups?: Record<string, string>;
  players?: { id: string; name: string }[];
  playerNotes?: Record<string, string>;
  vods?: unknown[];
  vodNotes?: Record<string, string>;
  stages?: string[];
};

const pending = new Map<string, number>();
let hydrating = false;
let listening = false;

function revKey(id: string): string {
  return `${REV_PREFIX}${id}`;
}

function readRev(id: string): string {
  return localStorage.getItem(revKey(id)) ?? "";
}

function writeRev(id: string, updatedAt: string): void {
  if (updatedAt) localStorage.setItem(revKey(id), updatedAt);
  else localStorage.removeItem(revKey(id));
}

function parseTime(value: string | undefined): number {
  if (!value) return 0;
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : 0;
}

function setMap(target: Record<string, string>, key: string, value: string): void {
  if (!value.trim()) return;
  target[key] = value;
}

function collectIds(): Set<string> {
  const ids = new Set<string>();
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (key.startsWith(NOTES_PREFIX)) {
      const rest = key.slice(NOTES_PREFIX.length);
      const general = rest.match(/^(.+)\.general$/);
      const combos = rest.match(/^(.+)\.combos$/);
      const vs = rest.match(/^(.+)\.vs\.(.+)$/);
      const vod = rest.match(/^(.+)\.vod\.(.+)$/);
      if (general) ids.add(general[1] ?? "");
      else if (combos) ids.add(combos[1] ?? "");
      else if (vs) ids.add(vs[1] ?? "");
      else if (vod) ids.add(vod[1] ?? "");
      continue;
    }
    if (key.startsWith(PLAYERS_PREFIX)) {
      const rest = key.slice(PLAYERS_PREFIX.length);
      if (rest.endsWith(".list")) ids.add(rest.slice(0, -5));
      else {
        const note = rest.match(/^(.+)\.note\.(.+)$/);
        if (note) ids.add(note[1] ?? "");
      }
      continue;
    }
    if (key.startsWith(VODS_PREFIX)) {
      ids.add(key.slice(VODS_PREFIX.length));
      continue;
    }
    if (key.startsWith(STAGES_PREFIX) && key.endsWith(".order")) {
      ids.add(key.slice(STAGES_PREFIX.length, -6));
    }
  }
  ids.delete("");
  return ids;
}

export function collectDocument(id: string): StoreDocument | null {
  const doc: StoreDocument = { id };
  const general = localStorage.getItem(`${NOTES_PREFIX}${id}.general`);
  const combos = localStorage.getItem(`${NOTES_PREFIX}${id}.combos`);
  if (general) doc.general = general;
  if (combos) doc.combos = combos;

  const matchups: Record<string, string> = {};
  const vodNotes: Record<string, string> = {};
  const vsPrefix = `${NOTES_PREFIX}${id}.vs.`;
  const vodPrefix = `${NOTES_PREFIX}${id}.vod.`;
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (key.startsWith(vsPrefix)) setMap(matchups, key.slice(vsPrefix.length), localStorage.getItem(key) ?? "");
    if (key.startsWith(vodPrefix)) setMap(vodNotes, key.slice(vodPrefix.length), localStorage.getItem(key) ?? "");
  }
  if (Object.keys(matchups).length) doc.matchups = matchups;
  if (Object.keys(vodNotes).length) doc.vodNotes = vodNotes;

  try {
    const rawPlayers = localStorage.getItem(`${PLAYERS_PREFIX}${id}.list`);
    if (rawPlayers) {
      const parsed = JSON.parse(rawPlayers) as unknown;
      if (Array.isArray(parsed)) doc.players = parsed as StoreDocument["players"];
    }
  } catch {
    /* ignore */
  }
  const playerNotes: Record<string, string> = {};
  const playerNotePrefix = `${PLAYERS_PREFIX}${id}.note.`;
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(playerNotePrefix)) continue;
    setMap(playerNotes, key.slice(playerNotePrefix.length), localStorage.getItem(key) ?? "");
  }
  if (Object.keys(playerNotes).length) doc.playerNotes = playerNotes;

  try {
    const rawVods = localStorage.getItem(`${VODS_PREFIX}${id}`);
    if (rawVods) {
      const parsed = JSON.parse(rawVods) as unknown;
      if (Array.isArray(parsed) && parsed.length) doc.vods = parsed;
    }
  } catch {
    /* ignore */
  }

  try {
    const rawStages = localStorage.getItem(`${STAGES_PREFIX}${id}.order`);
    if (rawStages) {
      const parsed = JSON.parse(rawStages) as unknown;
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        doc.stages = parsed as string[];
      }
    }
  } catch {
    /* ignore */
  }

  const updatedAt = readRev(id);
  if (updatedAt) doc.updatedAt = updatedAt;

  const hasBody = Boolean(
    doc.general ||
      doc.combos ||
      doc.matchups ||
      doc.players ||
      doc.playerNotes ||
      doc.vods ||
      doc.vodNotes ||
      doc.stages,
  );
  if (!hasBody) return updatedAt ? doc : null;
  return doc;
}

function writeOrRemove(key: string, value: string | null): void {
  if (value == null || value === "") localStorage.removeItem(key);
  else localStorage.setItem(key, value);
}

function clearPrefix(prefix: string): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  for (const key of keys) localStorage.removeItem(key);
}

export function applyDocument(doc: StoreDocument): void {
  const id = doc.id;
  writeOrRemove(`${NOTES_PREFIX}${id}.general`, doc.general ?? null);
  writeOrRemove(`${NOTES_PREFIX}${id}.combos`, doc.combos ?? null);

  clearPrefix(`${NOTES_PREFIX}${id}.vs.`);
  for (const [opponent, html] of Object.entries(doc.matchups ?? {})) {
    writeOrRemove(`${NOTES_PREFIX}${id}.vs.${opponent}`, html);
  }

  clearPrefix(`${NOTES_PREFIX}${id}.vod.`);
  for (const [vodId, html] of Object.entries(doc.vodNotes ?? {})) {
    writeOrRemove(`${NOTES_PREFIX}${id}.vod.${vodId}`, html);
  }

  if (doc.players?.length) {
    localStorage.setItem(`${PLAYERS_PREFIX}${id}.list`, JSON.stringify(doc.players));
  } else {
    localStorage.removeItem(`${PLAYERS_PREFIX}${id}.list`);
  }
  clearPrefix(`${PLAYERS_PREFIX}${id}.note.`);
  for (const [playerId, html] of Object.entries(doc.playerNotes ?? {})) {
    writeOrRemove(`${PLAYERS_PREFIX}${id}.note.${playerId}`, html);
  }

  if (doc.vods?.length) {
    localStorage.setItem(`${VODS_PREFIX}${id}`, JSON.stringify(doc.vods));
  } else {
    localStorage.removeItem(`${VODS_PREFIX}${id}`);
  }

  if (doc.stages?.length) {
    localStorage.setItem(`${STAGES_PREFIX}${id}.order`, JSON.stringify(doc.stages));
  } else {
    localStorage.removeItem(`${STAGES_PREFIX}${id}.order`);
  }

  writeRev(id, doc.updatedAt ?? "");
}

async function fetchDocuments(): Promise<Record<string, StoreDocument>> {
  const res = await fetch("/api/store");
  if (!res.ok) throw new Error(`store read failed (${res.status})`);
  const body = (await res.json()) as { documents?: Record<string, StoreDocument> };
  return body.documents ?? {};
}

async function putDocuments(documents: Record<string, StoreDocument>): Promise<void> {
  const res = await fetch("/api/store", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ documents }),
    keepalive: true,
  });
  if (!res.ok) throw new Error(`store write failed (${res.status})`);
}

async function putDocument(doc: StoreDocument): Promise<void> {
  const res = await fetch(`/api/store/${encodeURIComponent(doc.id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(doc),
    keepalive: true,
  });
  if (!res.ok) throw new Error(`store write failed (${res.status})`);
}

export async function flushStore(id: string): Promise<void> {
  const timer = pending.get(id);
  if (timer) {
    window.clearTimeout(timer);
    pending.delete(id);
  }
  const doc = collectDocument(id) ?? { id, updatedAt: new Date().toISOString() };
  try {
    await putDocument(doc);
  } catch (err) {
    console.warn(`Smash Grind: could not write data/notes/${id}.json`, err);
  }
}

export function scheduleStoreFlush(id: string): void {
  if (hydrating || !id) return;
  writeRev(id, new Date().toISOString());
  const prev = pending.get(id);
  if (prev) window.clearTimeout(prev);
  pending.set(
    id,
    window.setTimeout(() => {
      pending.delete(id);
      void flushStore(id);
    }, FLUSH_MS),
  );
}

export function flushPendingStores(): void {
  const ids = [...pending.keys()];
  for (const id of ids) void flushStore(id);
}

function listenForFlush(): void {
  if (listening) return;
  listening = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPendingStores();
  });
  window.addEventListener("pagehide", flushPendingStores);
}

export async function hydrateLocalLibrary(): Promise<void> {
  listenForFlush();
  hydrating = true;
  try {
    let disk: Record<string, StoreDocument> = {};
    try {
      disk = await fetchDocuments();
    } catch (err) {
      console.warn("Smash Grind: could not read data/notes — using browser cache", err);
      return;
    }

    const localIds = collectIds();
    const allIds = new Set([...Object.keys(disk), ...localIds]);
    const toPush: Record<string, StoreDocument> = {};

    for (const id of allIds) {
      const diskDoc = disk[id];
      const localDoc = collectDocument(id);
      const diskAt = parseTime(diskDoc?.updatedAt);
      const localAt = parseTime(localDoc?.updatedAt);
      if (diskDoc && (!localDoc || diskAt >= localAt)) {
        applyDocument(diskDoc);
      } else if (localDoc && (!diskDoc || localAt > diskAt)) {
        if (!localDoc.updatedAt) localDoc.updatedAt = new Date().toISOString();
        writeRev(id, localDoc.updatedAt);
        toPush[id] = localDoc;
      }
    }

    if (Object.keys(toPush).length) {
      try {
        await putDocuments(toPush);
      } catch (err) {
        console.warn("Smash Grind: could not migrate browser notes into data/notes", err);
      }
    }
  } finally {
    hydrating = false;
  }
}
