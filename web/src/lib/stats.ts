export type CharacterWinrate = {
  slug: string;
  name: string;
  wins: number;
  losses: number;
  sets: number;
  winrate: number;
  reported: number;
  inferred: number;
};

export type StatsSummary = {
  sets: number;
  reported: number;
  inferred: number;
  unknown: number;
  opponents: number;
  tournaments: number;
  unknownWins?: number;
  unknownLosses?: number;
  unknownSets?: number;
};

export type StatsSync = {
  status: "idle" | "running" | "error";
  phase: string;
  message: string;
  error: string;
  refresh: boolean;
  startedAt: number;
  finishedAt: number;
  pages: number;
  setsSeen: number;
  setsStored: number;
  opponentsQueued: number;
  opponentsFetched: number;
  inferredFilled?: number;
  deep?: boolean;
  currentOpponent?: string;
  currentPage?: number;
  currentTotalPages?: number;
  cache?: { complete: number; pending: number; pages: number };
};

export type StatsPlayer = {
  playerId: string;
  userSlug: string;
  gamerTag: string;
  prefix: string;
};

export type CharacterWinratesPayload = {
  player: StatsPlayer | null;
  syncedAt: number | null;
  summary: StatsSummary;
  characters: CharacterWinrate[];
  unknown: CharacterWinrate | null;
  sync: StatsSync;
  error?: string;
};

export type PlayerCharacter = {
  slug: string;
  name: string;
};

export type PlayerWinrate = {
  id: string;
  gamerTag: string;
  prefix: string;
  userSlug: string;
  name: string;
  pinned: boolean;
  pinnedAt: number;
  wins: number;
  losses: number;
  sets: number;
  winrate: number;
  character: PlayerCharacter | null;
};

export type PlayerWinratesPayload = {
  player: StatsPlayer | null;
  syncedAt: number | null;
  summary: StatsSummary;
  players: PlayerWinrate[];
  pinned: PlayerWinrate[];
  sync: StatsSync;
  error?: string;
};

export type H2HOpponent = {
  id: string;
  gamerTag: string;
  prefix: string;
  userSlug: string;
  name: string;
};

export type H2HMatch = {
  id: string;
  completedAt: number;
  round: string;
  displayScore: string;
  meWon: boolean;
  games: { me: number; opp: number } | null;
  meCharacter: PlayerCharacter | null;
  oppCharacter: PlayerCharacter | null;
  opponent?: H2HOpponent | null;
  tournament: { name: string; slug: string; startAt: number; url: string };
};

export type H2HPayload = {
  player: StatsPlayer | null;
  meCharacter: PlayerCharacter | null;
  opponent: {
    id: string;
    gamerTag: string;
    prefix: string;
    userSlug: string;
    name: string;
    pinned: boolean;
    character: PlayerCharacter | null;
  };
  wins: number;
  losses: number;
  sets: number;
  winrate: number;
  games: { me: number; opp: number } | null;
  last5: Array<"W" | "L">;
  matches: H2HMatch[];
  error?: string;
};

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json().catch(() => ({}))) as T;
}

export async function fetchCharacterWinrates(): Promise<CharacterWinratesPayload> {
  const res = await fetch("/api/stats/character-winrates");
  const body = await readJson<CharacterWinratesPayload>(res);
  if (!res.ok) {
    throw new Error(body.error || `stats failed (${res.status})`);
  }
  return body;
}

export async function fetchStatsSync(): Promise<StatsSync> {
  const res = await fetch("/api/stats/sync");
  const body = await readJson<StatsSync & { error?: string }>(res);
  if (!res.ok) {
    throw new Error(body.error || `sync status failed (${res.status})`);
  }
  return body;
}

export async function fetchPlayerWinrates(): Promise<PlayerWinratesPayload> {
  const res = await fetch("/api/stats/player-winrates");
  const body = await readJson<PlayerWinratesPayload>(res);
  if (!res.ok) {
    throw new Error(body.error || `player stats failed (${res.status})`);
  }
  return body;
}

export type CharacterH2HPayload = {
  player: StatsPlayer | null;
  meCharacter: PlayerCharacter | null;
  character: PlayerCharacter;
  wins: number;
  losses: number;
  sets: number;
  winrate: number;
  games: { me: number; opp: number } | null;
  last5: Array<"W" | "L">;
  opponents: number;
  matches: H2HMatch[];
  error?: string;
};

export async function fetchPlayerH2H(playerId: string): Promise<H2HPayload> {
  const res = await fetch(`/api/stats/players/${encodeURIComponent(playerId)}`);
  const body = await readJson<H2HPayload>(res);
  if (!res.ok) {
    throw new Error(body.error || `h2h failed (${res.status})`);
  }
  return body;
}

export async function fetchCharacterH2H(slug: string): Promise<CharacterH2HPayload> {
  const res = await fetch(`/api/stats/characters/${encodeURIComponent(slug)}`);
  const body = await readJson<CharacterH2HPayload>(res);
  if (!res.ok) {
    throw new Error(body.error || `character h2h failed (${res.status})`);
  }
  return body;
}

export async function setPlayerPinned(playerId: string, pinned: boolean): Promise<void> {
  const res = await fetch(`/api/stats/players/${encodeURIComponent(playerId)}/pin`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pinned }),
  });
  const body = await readJson<{ error?: string }>(res);
  if (!res.ok) {
    throw new Error(body.error || `pin failed (${res.status})`);
  }
}

export async function startStatsSync(opts?: { refresh?: boolean; deep?: boolean }): Promise<StatsSync> {
  const res = await fetch("/api/stats/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh: Boolean(opts?.refresh), deep: Boolean(opts?.deep) }),
  });
  const body = await readJson<StatsSync & { error?: string }>(res);
  if (!res.ok) {
    throw new Error(body.error || `sync failed (${res.status})`);
  }
  return body;
}

export function formatWinrate(rate: number): string {
  if (!Number.isFinite(rate)) return "—";
  return `${Math.round(rate * 1000) / 10}%`;
}

export function formatSetDate(unix: number): string {
  if (!unix) return "";
  return new Date(unix * 1000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatSyncedAt(ms: number | null): string {
  if (!ms) return "Never synced";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
