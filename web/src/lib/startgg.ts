export type StartggPlacementKind = "singles" | "doubles" | "other";

export type StartggPlacement = {
  placement: number;
  numEntrants: number | null;
  eventName: string;
  videogameId: string;
  kind: StartggPlacementKind;
};

export type StartggTournament = {
  id: string;
  name: string;
  slug: string;
  url: string;
  startAt: number;
  endAt: number;
  imageUrl: string | null;
  placements: StartggPlacement[];
};

export type StartggSchedule = {
  player: { gamerTag: string; slug: string };
  upcoming: StartggTournament[];
  recent: StartggTournament[];
  dismissed: string[];
  stale?: boolean;
  warning?: string;
};

const DISMISSED_KEY = "smash-grind.schedule.dismissed";
const COLLAPSED_KEY = "smash-grind.schedule.collapsed";
const CACHE_KEY = "smash-grind.schedule.cache";

function scheduleFromBody(body: Partial<StartggSchedule>): StartggSchedule {
  return {
    player: body.player ?? { gamerTag: "", slug: "" },
    upcoming: Array.isArray(body.upcoming)
      ? body.upcoming.map(normalizeTournament).filter((row) => tournamentStillUpcoming(row))
      : [],
    recent: Array.isArray(body.recent) ? body.recent.map(normalizeTournament) : [],
    dismissed: normalizeDismissedIds(body.dismissed),
    stale: Boolean(body.stale),
    warning: typeof body.warning === "string" ? body.warning : "",
  };
}

export function readCachedSchedule(): StartggSchedule | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const schedule = scheduleFromBody(parsed as StartggSchedule);
    if (!schedule.upcoming.length && !schedule.recent.length) return null;
    return schedule;
  } catch {
    return null;
  }
}

export function writeCachedSchedule(schedule: StartggSchedule): void {
  localStorage.setItem(
    CACHE_KEY,
    JSON.stringify({
      player: schedule.player,
      upcoming: schedule.upcoming,
      recent: schedule.recent,
      dismissed: schedule.dismissed,
    }),
  );
}

export async function fetchStartggSchedule(opts?: { refresh?: boolean }): Promise<StartggSchedule> {
  const qs = opts?.refresh ? "?refresh=1" : "";
  const res = await fetch(`/api/startgg/schedule${qs}`);
  const body = (await res.json().catch(() => ({}))) as StartggSchedule & { error?: string };
  if (!res.ok) {
    const cached = readCachedSchedule();
    if (cached) {
      return {
        ...cached,
        stale: true,
        warning: body.error || (res.status === 502 ? "Schedule API is down" : `schedule failed (${res.status})`),
      };
    }
    if (body.error) throw new Error(body.error);
    if (res.status === 502) {
      throw new Error("Schedule API is down. Restart with ./scripts/smash-grind-local-stack.sh restart");
    }
    throw new Error(`schedule failed (${res.status})`);
  }
  const schedule = scheduleFromBody(body);
  writeCachedSchedule(schedule);
  return schedule;
}

export async function persistDismissedTournamentIds(ids: string[]): Promise<string[]> {
  const extra = uniqueIds(ids);
  const local = uniqueIds([...readDismissedTournamentIds(), ...extra]);
  writeDismissedTournamentIds(local);
  const res = await fetch("/api/startgg/dismissed", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids: extra }),
    keepalive: true,
  });
  const body = (await res.json().catch(() => ({}))) as { dismissed?: unknown; error?: string };
  if (!res.ok) {
    throw new Error(body.error || `dismissed save failed (${res.status})`);
  }
  const saved = uniqueIds([...local, ...normalizeDismissedIds(body.dismissed)]);
  writeDismissedTournamentIds(saved);
  return saved;
}

function isPlacementKind(value: unknown): value is StartggPlacementKind {
  return value === "singles" || value === "doubles" || value === "other";
}

function normalizePlacement(raw: unknown): StartggPlacement | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as StartggPlacement;
  if (typeof row.placement !== "number" || !Number.isFinite(row.placement) || row.placement <= 0) {
    return null;
  }
  return {
    placement: row.placement,
    numEntrants: typeof row.numEntrants === "number" && row.numEntrants > 0 ? row.numEntrants : null,
    eventName: typeof row.eventName === "string" ? row.eventName : "",
    videogameId: typeof row.videogameId === "string" ? row.videogameId : "",
    kind: isPlacementKind(row.kind) ? row.kind : "other",
  };
}

function unixSeconds(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// Same rule as the server: `upcoming: true` is only the first pass.
// Keep a row when its end (or start, if end is missing) is still ahead.
export function tournamentStillUpcoming(
  row: { startAt?: number; endAt?: number },
  now = Date.now() / 1000,
): boolean {
  const deadline = unixSeconds(row?.endAt) || unixSeconds(row?.startAt);
  return deadline > now;
}

function normalizeTournament(raw: StartggTournament): StartggTournament {
  return {
    ...raw,
    id: raw.id == null ? "" : String(raw.id),
    slug: typeof raw.slug === "string" ? raw.slug : "",
    startAt: unixSeconds(raw.startAt),
    endAt: unixSeconds(raw.endAt),
    placements: Array.isArray(raw.placements)
      ? raw.placements.map(normalizePlacement).filter((row): row is StartggPlacement => row !== null)
      : [],
  };
}

export function normalizeDismissedIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return uniqueIds(raw.map((item) => (item == null ? "" : String(item).trim())));
}

export function uniqueIds(ids: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function tournamentDismissKeys(tournament: StartggTournament): string[] {
  return uniqueIds([tournament.id, tournament.slug]);
}

export function tournamentIsDismissed(tournament: StartggTournament, hidden: Set<string>): boolean {
  return tournamentDismissKeys(tournament).some((key) => hidden.has(key));
}

export function readDismissedTournamentIds(): string[] {
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    if (!raw) return [];
    return normalizeDismissedIds(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

export function writeDismissedTournamentIds(ids: string[]): void {
  localStorage.setItem(DISMISSED_KEY, JSON.stringify(uniqueIds(ids)));
}

export function readScheduleCollapsed(): boolean {
  return localStorage.getItem(COLLAPSED_KEY) === "1";
}

export function writeScheduleCollapsed(collapsed: boolean): void {
  localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
}

export function formatTournamentDate(startAt: number): string {
  if (!startAt) return "";
  return new Date(startAt * 1000).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatOrdinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function formatPlacement(row: StartggPlacement): string {
  const place = formatOrdinal(row.placement);
  return row.numEntrants ? `${place} / ${row.numEntrants}` : place;
}
