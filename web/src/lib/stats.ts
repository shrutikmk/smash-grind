export type VenueFilter = "online" | "offline" | "all";

export type StatsYear = {
  year: number;
  sets: number;
};

export type StatsFilters = {
  venue?: VenueFilter;
  year?: number | null;
  from?: string | null;
  to?: string | null;
};

export type StatsVenues = {
  all: number;
  online: number;
  offline: number;
  unknown: number;
};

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
  venueBackfill?: "idle" | "running" | "done";
  venueClassified?: number;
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
  venues?: StatsVenues;
  years?: StatsYear[];
  venue?: VenueFilter;
  year?: number | null;
  from?: string | null;
  to?: string | null;
  sync: StatsSync;
  error?: string;
};

export type PlayerCharacter = {
  slug: string;
  name: string;
};

export type PlayerAlt = {
  id: string;
  gamerTag: string;
  prefix: string;
  name: string;
};

export function altAccountLabel(alt: PlayerAlt, primaryTag: string): string {
  const tag = alt.gamerTag.trim();
  const prefix = alt.prefix.trim();
  if (tag && tag.toLowerCase() !== primaryTag.trim().toLowerCase()) {
    return prefix ? `${prefix} | ${tag}` : tag;
  }
  return prefix || tag || alt.name || alt.id;
}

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
  /** Saved roster, or the inferred main when you have not edited it. */
  characters?: PlayerCharacter[];
  /** Newest set first. */
  recent?: Array<"W" | "L">;
  alts?: PlayerAlt[];
};

export type PlayerWinratesPayload = {
  player: StatsPlayer | null;
  syncedAt: number | null;
  summary: StatsSummary;
  players: PlayerWinrate[];
  pinned: PlayerWinrate[];
  venues?: StatsVenues;
  years?: StatsYear[];
  venue?: VenueFilter;
  year?: number | null;
  from?: string | null;
  to?: string | null;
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
  online?: boolean | null;
  tournament: { name: string; slug: string; startAt: number; url: string };
};

export type TournamentSet = H2HMatch & {
  eventName: string;
  eventType: number | null;
  videogameId: string;
};

export type TournamentSetsPayload = {
  player: StatsPlayer | null;
  tournament: {
    id: string;
    name: string;
    slug: string;
    startAt: number;
    url: string;
    online: boolean | null;
  } | null;
  matches: TournamentSet[];
  wins: number;
  losses: number;
  sets: number;
  winrate: number;
  games: { me: number; opp: number } | null;
  last5: Array<"W" | "L">;
  scraped?: number;
  source?: "cache" | "live";
  sync: StatsSync;
  error?: string;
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

function statsQuery(filters: StatsFilters = {}): string {
  const params = new URLSearchParams();
  if (filters.venue && filters.venue !== "all") params.set("venue", filters.venue);
  if (filters.year) {
    params.set("year", String(filters.year));
  } else {
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
  }
  const q = params.toString();
  return q ? `?${q}` : "";
}

export async function fetchCharacterWinrates(filters: StatsFilters = {}): Promise<CharacterWinratesPayload> {
  const res = await fetch(`/api/stats/character-winrates${statsQuery(filters)}`);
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

export type ActivityCharacter = {
  slug: string;
  name: string;
};

export type ActivitySet = {
  id: string;
  round: string;
  meWon: boolean;
  games: { me: number; opp: number } | null;
  opponent: { id: string; name: string };
  meCharacter: ActivityCharacter | null;
  oppCharacter: ActivityCharacter | null;
};

export type ActivityTournament = {
  id: string;
  name: string;
  startAt: number;
  imageUrl: string | null;
  url: string;
  placement: number | null;
  numEntrants: number | null;
  wins: number;
  losses: number;
  sets: ActivitySet[];
};

export type ActivityOpponent = {
  id: string;
  name: string;
  wins: number;
  losses: number;
  sets: number;
  winrate: number;
  lastAt: number;
  character: ActivityCharacter | null;
  meCharacter: ActivityCharacter | null;
  oppCharacter: ActivityCharacter | null;
  games: { me: number; opp: number } | null;
  recent: Array<"W" | "L">;
};

export type PlacementSync = "idle" | "running" | "done" | "deferred" | "error";

export type ActivityPayload = {
  tournaments: ActivityTournament[];
  opponents: ActivityOpponent[];
  placementSync: PlacementSync;
  error?: string;
};

export async function fetchActivity(filters: StatsFilters = {}): Promise<ActivityPayload> {
  const res = await fetch(`/api/stats/results${statsQuery(filters)}`);
  const body = await readJson<ActivityPayload>(res);
  if (!res.ok) {
    throw new Error(body.error || `results failed (${res.status})`);
  }
  return body;
}

export async function fetchPlayerWinrates(filters: StatsFilters = {}): Promise<PlayerWinratesPayload> {
  const res = await fetch(`/api/stats/player-winrates${statsQuery(filters)}`);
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

export async function fetchPlayerH2H(playerId: string, filters: StatsFilters = {}): Promise<H2HPayload> {
  const res = await fetch(`/api/stats/players/${encodeURIComponent(playerId)}${statsQuery(filters)}`);
  const body = await readJson<H2HPayload>(res);
  if (!res.ok) {
    throw new Error(body.error || `h2h failed (${res.status})`);
  }
  return body;
}

export async function fetchCharacterH2H(slug: string, filters: StatsFilters = {}): Promise<CharacterH2HPayload> {
  const res = await fetch(`/api/stats/characters/${encodeURIComponent(slug)}${statsQuery(filters)}`);
  const body = await readJson<CharacterH2HPayload>(res);
  if (!res.ok) {
    throw new Error(body.error || `character h2h failed (${res.status})`);
  }
  return body;
}

export async function fetchTournamentSets(opts: {
  id?: string;
  slug?: string;
  refresh?: boolean;
}): Promise<TournamentSetsPayload> {
  const params = new URLSearchParams();
  if (opts.id) params.set("id", opts.id);
  if (opts.slug) params.set("slug", opts.slug);
  if (opts.refresh) params.set("refresh", "1");
  const res = await fetch(`/api/stats/tournament-sets?${params}`);
  const body = await readJson<TournamentSetsPayload>(res);
  if (!res.ok) {
    throw new Error(body.error || `tournament sets failed (${res.status})`);
  }
  return body;
}

export async function mergePlayerAlt(primaryId: string, altId: string): Promise<void> {
  const res = await fetch(`/api/stats/players/${encodeURIComponent(primaryId)}/alts`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ altId }),
  });
  const body = await readJson<{ error?: string }>(res);
  if (!res.ok) throw new Error(body.error || `merge failed (${res.status})`);
}

export async function splitPlayerAlt(primaryId: string, altId: string): Promise<void> {
  const res = await fetch(`/api/stats/players/${encodeURIComponent(primaryId)}/alts/${encodeURIComponent(altId)}`, {
    method: "DELETE",
  });
  const body = await readJson<{ error?: string }>(res);
  if (!res.ok) throw new Error(body.error || `split failed (${res.status})`);
}

export async function setPlayerCharacters(playerId: string, slugs: string[]): Promise<PlayerCharacter[]> {
  const res = await fetch(`/api/stats/players/${encodeURIComponent(playerId)}/characters`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slugs }),
  });
  const body = await readJson<{ characters?: PlayerCharacter[]; error?: string }>(res);
  if (!res.ok) throw new Error(body.error || `characters failed (${res.status})`);
  return body.characters ?? [];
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

let catchupInflight: Promise<void> | null = null;
let catchupAt = 0;

export function ensureStatsCatchup(): Promise<void> {
  const now = Date.now();
  if (catchupInflight) return catchupInflight;
  if (now - catchupAt < 60_000) return Promise.resolve();
  catchupAt = now;
  catchupInflight = fetch("/api/stats/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ catchup: true }),
  })
    .then((res) => {
      if (!res.ok) catchupAt = 0;
    })
    .catch(() => {
      catchupAt = 0;
    })
    .finally(() => {
      catchupInflight = null;
    });
  return catchupInflight;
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

export function parseVenue(value: string | null): VenueFilter {
  if (value === "online" || value === "offline") return value;
  return "all";
}

export function parseYearParam(value: string | null): number | null {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 2015 || n > 2100) return null;
  return n;
}

export function parseDayParam(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return value;
}

export function yearToRange(year: number): { from: string; to: string } {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export function rangeIsYear(from: string | null | undefined, to: string | null | undefined): number | null {
  const start = String(from || "");
  const end = String(to || "");
  const match = /^(\d{4})-01-01$/.exec(start);
  if (!match || end !== `${match[1]}-12-31`) return null;
  return Number(match[1]);
}

export function parseStatsFilters(params: URLSearchParams): StatsFilters {
  const venue = parseVenue(params.get("venue"));
  const yearParam = parseYearParam(params.get("year"));
  let from = parseDayParam(params.get("from"));
  let to = parseDayParam(params.get("to"));
  let year = yearParam;
  if (year) {
    const range = yearToRange(year);
    from = range.from;
    to = range.to;
  } else {
    year = rangeIsYear(from, to);
  }
  return { venue, year, from, to };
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
