import { scheduleStoreFlush } from "./diskStore";
import { noteIsEmpty } from "./notes";

const PREFIX = "smash-grind.players";

export type Player = {
  id: string;
  name: string;
};

function listKey(slug: string): string {
  return `${PREFIX}.${slug}.list`;
}

function noteKey(slug: string, playerId: string): string {
  return `${PREFIX}.${slug}.note.${playerId}`;
}

export function listPlayers(slug: string): Player[] {
  try {
    const raw = localStorage.getItem(listKey(slug));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Player =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as Player).id === "string" &&
        typeof (item as Player).name === "string",
    );
  } catch {
    return [];
  }
}

function saveList(slug: string, players: Player[]): void {
  if (players.length === 0) {
    localStorage.removeItem(listKey(slug));
  } else {
    localStorage.setItem(listKey(slug), JSON.stringify(players));
  }
  scheduleStoreFlush(slug);
}

function slugifyPlayer(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "player"
  );
}

export function getPlayer(slug: string, playerId: string): Player | undefined {
  return listPlayers(slug).find((player) => player.id === playerId);
}

export function addPlayer(slug: string, name: string): Player | null {
  const trimmed = name.trim();
  if (!trimmed) return null;

  const players = listPlayers(slug);
  const existing = players.find((player) => player.name.toLowerCase() === trimmed.toLowerCase());
  if (existing) return existing;

  let id = slugifyPlayer(trimmed);
  const used = new Set(players.map((player) => player.id));
  if (used.has(id)) {
    let n = 2;
    while (used.has(`${id}-${n}`)) n += 1;
    id = `${id}-${n}`;
  }

  const player = { id, name: trimmed };
  saveList(slug, [...players, player]);
  return player;
}

export function removePlayer(slug: string, playerId: string): void {
  saveList(
    slug,
    listPlayers(slug).filter((player) => player.id !== playerId),
  );
  localStorage.removeItem(noteKey(slug, playerId));
  scheduleStoreFlush(slug);
}

export function getPlayerNote(slug: string, playerId: string): string {
  return localStorage.getItem(noteKey(slug, playerId)) ?? "";
}

export function setPlayerNote(slug: string, playerId: string, value: string): void {
  const key = noteKey(slug, playerId);
  if (noteIsEmpty(value)) {
    localStorage.removeItem(key);
  } else {
    localStorage.setItem(key, value);
  }
  scheduleStoreFlush(slug);
}

export function fighterHasPlayerNotes(slug: string): boolean {
  const prefix = `${PREFIX}.${slug}.note.`;
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix) && !noteIsEmpty(localStorage.getItem(key) ?? "")) {
      return true;
    }
  }
  return false;
}
