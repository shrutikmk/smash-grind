export type PracticePartner = {
  id: string;
  name: string;
  /** Opponent character this person can run. Empty until you file them. */
  characterSlug: string;
};

export type RecentEvent = {
  key: string;
  name: string;
  scores: { text: string; won: boolean }[];
};

export type SetEventMatch = {
  id: string;
  meWon: boolean;
  games: { me: number; opp: number } | null;
  tournament: { name: string; slug: string };
};

export type DeskVod = {
  id: string;
  title: string;
  meSlug: string;
  oppSlug: string;
  createdAt: number;
};

export type DeskStore = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

const PRACTICE_PREFIX = "smash-grind.throne.practice.";
const PRACTICE_CHAR_PREFIX = "smash-grind.throne.practice.char.";
const PRACTICE_PENDING_PREFIX = "smash-grind.throne.practice.pending.";
const PRACTICE_EVENT = "smash-grind:practice";
const VODS_PREFIX = "smash-grind.throne.desk-vods.";

function vodsKey(playerId: string): string {
  return `${VODS_PREFIX}${playerId}`;
}

function newPartnerId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function isPartner(value: unknown): value is PracticePartner {
  if (!value || typeof value !== "object") return false;
  const row = value as PracticePartner;
  return typeof row.id === "string" && typeof row.name === "string" && typeof row.characterSlug === "string";
}

function isDeskVod(value: unknown): value is DeskVod {
  if (!value || typeof value !== "object") return false;
  const row = value as DeskVod;
  return (
    typeof row.id === "string" &&
    typeof row.title === "string" &&
    typeof row.meSlug === "string" &&
    typeof row.oppSlug === "string" &&
    typeof row.createdAt === "number"
  );
}

function readList<T>(raw: string | null, guard: (value: unknown) => value is T): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(guard);
  } catch {
    return [];
  }
}

function characterKey(slug: string): string {
  return `${PRACTICE_CHAR_PREFIX}${slug}`;
}

function pendingKey(playerId: string): string {
  return `${PRACTICE_PENDING_PREFIX}${playerId}`;
}

function isLegacyPracticeKey(key: string): boolean {
  return (
    key.startsWith(PRACTICE_PREFIX) &&
    !key.startsWith(PRACTICE_CHAR_PREFIX) &&
    !key.startsWith(PRACTICE_PENDING_PREFIX)
  );
}

function listKeys(storage: DeskStore): string[] {
  const listed = storage as DeskStore & {
    keys?: () => string[];
    key?: (index: number) => string | null;
    length?: number;
  };
  if (typeof listed.keys === "function") return listed.keys();
  if (typeof listed.key !== "function" || typeof listed.length !== "number") return [];
  const found: string[] = [];
  for (let index = 0; index < listed.length; index += 1) {
    const key = listed.key(index);
    if (key) found.push(key);
  }
  return found;
}

function uniqueSlugs(characterSlugs: string[]): string[] {
  const seen = new Set<string>();
  const slugs: string[] = [];
  for (const slug of characterSlugs) {
    const trimmed = slug.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    slugs.push(trimmed);
  }
  return slugs;
}

function readCharacterPractice(slug: string, storage: DeskStore): PracticePartner[] {
  if (!slug) return [];
  return readList(storage.getItem(characterKey(slug)), isPartner).map((partner) => ({
    ...partner,
    characterSlug: slug,
  }));
}

function writeCharacterPractice(slug: string, partners: PracticePartner[], storage: DeskStore): void {
  const key = characterKey(slug);
  if (!partners.length) {
    storage.removeItem(key);
    return;
  }
  storage.setItem(
    key,
    JSON.stringify(partners.map((partner) => ({ ...partner, characterSlug: slug }))),
  );
}

function readPendingPractice(playerId: string, storage: DeskStore): PracticePartner[] {
  if (!playerId) return [];
  return readList(storage.getItem(pendingKey(playerId)), isPartner).map((partner) => ({
    ...partner,
    characterSlug: "",
  }));
}

function writePendingPractice(playerId: string, partners: PracticePartner[], storage: DeskStore): void {
  if (!playerId) return;
  const pending = partners.filter((partner) => !partner.characterSlug.trim());
  const key = pendingKey(playerId);
  if (!pending.length) storage.removeItem(key);
  else storage.setItem(key, JSON.stringify(pending));
}

function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function mergeCharacterPractice(slug: string, partner: PracticePartner, storage: DeskStore): void {
  const current = readCharacterPractice(slug, storage);
  if (current.some((row) => sameName(row.name, partner.name))) return;
  writeCharacterPractice(slug, [...current, { ...partner, characterSlug: slug }], storage);
}

/** Move older per-player tags onto the character they were filed under. */
export function migratePracticeStore(storage: DeskStore = localStorage): void {
  for (const key of listKeys(storage)) {
    if (!isLegacyPracticeKey(key)) continue;
    const playerId = key.slice(PRACTICE_PREFIX.length);
    const partners = readList(storage.getItem(key), isPartner);
    const pending: PracticePartner[] = [];
    for (const partner of partners) {
      const slug = partner.characterSlug.trim();
      if (!slug) {
        pending.push({ ...partner, characterSlug: "" });
        continue;
      }
      mergeCharacterPractice(slug, partner, storage);
    }
    storage.removeItem(key);
    writePendingPractice(playerId, pending, storage);
  }
}

function notifyPractice(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PRACTICE_EVENT));
}

export function subscribePractice(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(PRACTICE_EVENT, listener);
  return () => window.removeEventListener(PRACTICE_EVENT, listener);
}

/**
 * Practice partners filed under a character are shared by every player who has it.
 * A name that is not filed yet stays on the player who added it.
 */
export function readPracticeBoard(
  playerId: string,
  characterSlugs: string[],
  storage: DeskStore = localStorage,
): PracticePartner[] {
  migratePracticeStore(storage);
  const pending = readPendingPractice(playerId, storage);
  const filed = uniqueSlugs(characterSlugs).flatMap((slug) => readCharacterPractice(slug, storage));
  return [...pending, ...filed];
}

export function addPracticeFor(
  playerId: string,
  characterSlugs: string[],
  name: string,
  storage: DeskStore = localStorage,
): PracticePartner[] {
  const trimmed = name.trim();
  const slugs = uniqueSlugs(characterSlugs);
  if (!playerId || !trimmed) return readPracticeBoard(playerId, slugs, storage);
  const board = readPracticeBoard(playerId, slugs, storage);
  if (board.some((partner) => sameName(partner.name, trimmed))) return board;
  if (slugs.length === 1) {
    const slug = slugs[0];
    writeCharacterPractice(
      slug,
      [...readCharacterPractice(slug, storage), { id: newPartnerId(), name: trimmed, characterSlug: slug }],
      storage,
    );
  } else {
    writePendingPractice(
      playerId,
      [...readPendingPractice(playerId, storage), { id: newPartnerId(), name: trimmed, characterSlug: "" }],
      storage,
    );
  }
  notifyPractice();
  return readPracticeBoard(playerId, slugs, storage);
}

export function assignPracticeFor(
  playerId: string,
  characterSlugs: string[],
  id: string,
  characterSlug: string,
  storage: DeskStore = localStorage,
): PracticePartner[] {
  const slug = characterSlug.trim();
  const slugs = uniqueSlugs(characterSlugs);
  if (!playerId || !slug) return readPracticeBoard(playerId, slugs, storage);
  migratePracticeStore(storage);
  const pending = readPendingPractice(playerId, storage);
  const found = pending.find((partner) => partner.id === id);
  if (found) {
    writePendingPractice(playerId, removePracticePartner(pending, id), storage);
    mergeCharacterPractice(slug, found, storage);
    notifyPractice();
  }
  return readPracticeBoard(playerId, slugs, storage);
}

function takeFromCharacters(slugs: string[], id: string, storage: DeskStore): PracticePartner | null {
  for (const slug of slugs) {
    const list = readCharacterPractice(slug, storage);
    const found = list.find((partner) => partner.id === id);
    if (!found) continue;
    writeCharacterPractice(slug, removePracticePartner(list, id), storage);
    return found;
  }
  return null;
}

export function clearPracticeFor(
  playerId: string,
  characterSlugs: string[],
  id: string,
  storage: DeskStore = localStorage,
): PracticePartner[] {
  const slugs = uniqueSlugs(characterSlugs);
  if (!playerId) return readPracticeBoard(playerId, slugs, storage);
  migratePracticeStore(storage);
  const found = takeFromCharacters(slugs, id, storage);
  if (found) {
    const pending = readPendingPractice(playerId, storage);
    if (!pending.some((partner) => sameName(partner.name, found.name))) {
      writePendingPractice(playerId, [...pending, { ...found, characterSlug: "" }], storage);
    }
    notifyPractice();
  }
  return readPracticeBoard(playerId, slugs, storage);
}

export function removePracticeFor(
  playerId: string,
  characterSlugs: string[],
  id: string,
  storage: DeskStore = localStorage,
): PracticePartner[] {
  const slugs = uniqueSlugs(characterSlugs);
  if (!playerId) return readPracticeBoard(playerId, slugs, storage);
  migratePracticeStore(storage);
  const pending = readPendingPractice(playerId, storage);
  if (pending.some((partner) => partner.id === id)) {
    writePendingPractice(playerId, removePracticePartner(pending, id), storage);
  }
  takeFromCharacters(slugs, id, storage);
  notifyPractice();
  return readPracticeBoard(playerId, slugs, storage);
}

/** Add a practice tag. A repeated name stays as the existing tag. */
export function addPracticePartner(partners: PracticePartner[], name: string, autoSlug = ""): PracticePartner[] {
  const trimmed = name.trim();
  if (!trimmed) return partners;
  const existing = partners.find((partner) => partner.name.toLowerCase() === trimmed.toLowerCase());
  if (existing) {
    if (autoSlug && !existing.characterSlug) {
      return partners.map((partner) =>
        partner.id === existing.id ? { ...partner, characterSlug: autoSlug } : partner,
      );
    }
    return partners;
  }
  return [...partners, { id: newPartnerId(), name: trimmed, characterSlug: autoSlug }];
}

export function assignPracticePartner(partners: PracticePartner[], id: string, characterSlug: string): PracticePartner[] {
  const slug = characterSlug.trim();
  if (!slug) return partners;
  return partners.map((partner) => (partner.id === id ? { ...partner, characterSlug: slug } : partner));
}

export function clearPracticePartner(partners: PracticePartner[], id: string): PracticePartner[] {
  return partners.map((partner) => (partner.id === id ? { ...partner, characterSlug: "" } : partner));
}

export function removePracticePartner(partners: PracticePartner[], id: string): PracticePartner[] {
  return partners.filter((partner) => partner.id !== id);
}

function setCount(match: SetEventMatch): { text: string; won: boolean } {
  const games = match.games;
  const text =
    games && Number.isFinite(games.me) && Number.isFinite(games.opp)
      ? `${games.me}–${games.opp}`
      : match.meWon
        ? "W"
        : "L";
  return { text, won: match.meWon };
}

/**
 * Last few events against this player, newest event first.
 * Each line keeps every set at that event, newest set first.
 */
export function recentEvents(matches: SetEventMatch[], limit = 3): RecentEvent[] {
  const groups = new Map<string, RecentEvent & { order: number }>();
  matches.forEach((match, index) => {
    const slug = match.tournament?.slug?.trim() || "";
    const name = match.tournament?.name?.trim() || "Unknown event";
    const key = slug || (name === "Unknown event" ? match.id : name.toLowerCase());
    const score = setCount(match);
    const existing = groups.get(key);
    if (!existing) {
      if (groups.size >= limit) return;
      groups.set(key, { key, name, scores: [score], order: index });
      return;
    }
    existing.scores.push(score);
  });
  return [...groups.values()]
    .sort((a, b) => a.order - b.order)
    .map(({ key, name, scores }) => ({ key, name, scores }));
}

/** Player notes are filed under the first character on their card. */
export function playerNoteTarget(characters: { slug: string; name?: string }[]): { slug: string; name: string } | null {
  const first = characters.find((character) => character.slug.trim());
  if (!first) return null;
  return { slug: first.slug, name: first.name?.trim() || first.slug };
}

export function readDeskVods(playerId: string, storage: DeskStore = localStorage): DeskVod[] {
  if (!playerId) return [];
  return readList(storage.getItem(vodsKey(playerId)), isDeskVod);
}

export function rememberDeskVod(playerId: string, vod: DeskVod, storage: DeskStore = localStorage): DeskVod[] {
  const next = [vod, ...readDeskVods(playerId, storage).filter((row) => row.id !== vod.id)];
  storage.setItem(vodsKey(playerId), JSON.stringify(next));
  return next;
}
