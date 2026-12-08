export type StudyMark = "W" | "L";

export type TierId = "losing" | "slipping" | "climbing" | "even" | "winning" | "new";

export const MATCHUP_TIERS: { id: TierId; label: string; detail: string }[] = [
  {
    id: "losing",
    label: "Losing",
    detail: "Winrate under 50%. They won the last few sets, or those sets were split.",
  },
  {
    id: "slipping",
    label: "Slipping",
    detail: "Winrate is at least 50%, but they won the last few sets.",
  },
  {
    id: "climbing",
    label: "Climbing",
    detail: "Winrate under 50%, but you won the last few sets.",
  },
  {
    id: "even",
    label: "Even",
    detail: "Winrate is even, and the last few sets are split.",
  },
  {
    id: "winning",
    label: "Winning",
    detail: "Winrate over 50% with a split, or at least 50% and you won the last few sets.",
  },
  {
    id: "new",
    label: "New",
    detail: "No sets logged yet.",
  },
];

export type DeckPlayer = {
  id: string;
  sets: number;
  wins: number;
  losses: number;
  winrate: number;
  recent: StudyMark[];
};

export type DeckSession = {
  history: string[];
  index: number;
  queue: string[];
  memberKey: string;
};

export const DECK_STORAGE_KEY = "smash-grind.throne.deck";

type DeckStore = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === "string");
}

export function parseDeckSession(raw: unknown): DeckSession | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<DeckSession>;
  if (!isIdList(value.history) || !isIdList(value.queue)) return null;
  if (typeof value.index !== "number" || !Number.isInteger(value.index)) return null;
  if (typeof value.memberKey !== "string") return null;
  const inRange = value.history.length
    ? value.index >= 0 && value.index < value.history.length
    : value.index === 0;
  if (!inRange) return null;
  return {
    history: value.history,
    index: value.index,
    queue: value.queue,
    memberKey: value.memberKey,
  };
}

export function readDeckSession(storage: DeckStore = localStorage): DeckSession | null {
  try {
    const raw = storage.getItem(DECK_STORAGE_KEY);
    if (!raw) return null;
    return parseDeckSession(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeDeckSession(session: DeckSession, storage: DeckStore = localStorage): void {
  storage.setItem(DECK_STORAGE_KEY, JSON.stringify(session));
}

function memberKey(players: DeckPlayer[]): string {
  return players
    .map((player) => player.id)
    .sort()
    .join("\0");
}

/**
 * Last five sets, newest first. The side with more of those sets has the edge.
 * A split falls through to the record: under 50% is losing, over 50% is winning.
 * A winning record they have been taking lately is slipping. A losing record you
 * have been taking lately is climbing.
 */
export function matchupTier(player: DeckPlayer): TierId {
  if (!player.sets) return "new";
  const recent = player.recent.slice(0, 5);
  let recentLosses = 0;
  let recentWins = 0;
  for (const mark of recent) {
    if (mark === "L") recentLosses += 1;
    else if (mark === "W") recentWins += 1;
  }
  const rate = player.wins / player.sets;
  const theyLead = recentLosses > recentWins;
  const youLead = recentWins > recentLosses;
  if (theyLead && rate < 0.5) return "losing";
  if (theyLead) return "slipping";
  if (youLead && rate < 0.5) return "climbing";
  if (youLead) return "winning";
  if (rate < 0.5) return "losing";
  if (rate > 0.5) return "winning";
  return "even";
}

/**
 * 0 means you win the matchup, 1 means you lose it.
 * A few imaginary sets keep a 0–2 sample from outranking a long losing record.
 * Recent losses count more than old ones.
 */
export function studyPressure(player: DeckPlayer): number {
  const priorSets = 4;
  const lossRate = (player.losses + 0.55 * priorSets) / ((player.sets || 0) + priorSets);
  const recent = player.recent.slice(0, 5);
  let recentForm = 0;
  if (recent.length) {
    let score = 0;
    let weight = 0;
    recent.forEach((mark, index) => {
      const w = 1 / (index + 1);
      score += (mark === "L" ? 1 : -1) * w;
      weight += w;
    });
    recentForm = score / weight;
  }
  const recentSide = (recentForm + 1) / 2;
  let pressure = lossRate * 0.75 + recentSide * 0.25;
  if (recent[0] === "L") pressure += 0.04;
  if (recent[0] === "W") pressure -= 0.02;
  return pressure;
}

/** Copies of this player in one pass. Everyone appears at least once. */
export function studyWeight(player: DeckPlayer): number {
  const pressure = studyPressure(player);
  if (pressure >= 0.85) return 4;
  if (pressure >= 0.72) return 3;
  if (pressure >= 0.55) return 2;
  return 1;
}

export function studyNote(player: DeckPlayer): string {
  const rate = player.sets ? player.wins / player.sets : null;
  const last = player.recent[0];
  if (!player.sets) return "No sets logged yet. Still included so the list gets covered.";
  if (rate !== null && rate < 0.45 && last === "L") return "Low winrate, and they won the last set.";
  if (rate !== null && rate < 0.35) return "One of your lowest winrates.";
  if (last === "L") return "They won the most recent set.";
  if (rate !== null && rate < 0.5) return "A losing record. Due again so everyone on the list gets a turn.";
  return "Ahead in this matchup. Included so the stack still covers the whole list.";
}

/**
 * One pass over the pinned list. Harder matchups are repeated and spread out,
 * so the same player is not dealt twice in a row while anyone else is still due.
 */
export function buildStudyCycle(players: DeckPlayer[]): string[] {
  const slots = players
    .map((player) => ({
      id: player.id,
      left: studyWeight(player),
      pressure: studyPressure(player),
      losses: player.losses,
    }))
    .sort((a, b) => b.left - a.left || b.pressure - a.pressure || b.losses - a.losses || a.id.localeCompare(b.id));
  const total = slots.reduce((sum, slot) => sum + slot.left, 0);
  const cycle: string[] = [];
  while (cycle.length < total) {
    const last = cycle[cycle.length - 1];
    const open = slots.filter((slot) => slot.left > 0);
    const spaced = open.filter((slot) => slot.id !== last);
    const pool = spaced.length ? spaced : open;
    pool.sort((a, b) => b.left - a.left || b.pressure - a.pressure || b.losses - a.losses || a.id.localeCompare(b.id));
    const pick = pool[0];
    if (!pick) break;
    pick.left -= 1;
    cycle.push(pick.id);
  }
  return cycle;
}

function refillCycle(players: DeckPlayer[], avoid: string): string[] {
  const cycle = buildStudyCycle(players);
  if (cycle.length > 1 && cycle[0] === avoid) {
    const spot = cycle.findIndex((id) => id !== avoid);
    if (spot > 0) return [...cycle.slice(spot), ...cycle.slice(0, spot)];
  }
  return cycle;
}

function deferDone(queue: string[], id: string): string[] {
  const next = [...queue];
  const held: string[] = [];
  while (next[0] === id) held.push(next.shift() as string);
  if (!held.length) return next;
  const parkAt = Math.min(next.length, 3);
  next.splice(parkAt, 0, ...held);
  return next;
}

function insertSkip(queue: string[], id: string): string[] {
  const next = [...queue];
  const at = Math.min(2, next.length);
  next.splice(at, 0, id);
  return next;
}

function drawNext(queue: string[], players: DeckPlayer[], avoid: string): { id: string; queue: string[] } {
  let next = [...queue];
  if (!next.length) next = refillCycle(players, avoid);
  if (avoid && next[0] === avoid && next.some((id) => id !== avoid)) {
    const bumped = next.shift() as string;
    const spot = next.findIndex((id) => id !== avoid);
    const at = spot < 0 ? next.length : Math.min(next.length, spot + 2);
    next.splice(at, 0, bumped);
  }
  if (!next.length) return { id: avoid, queue: [] };
  return { id: next[0], queue: next.slice(1) };
}

export function startSession(players: DeckPlayer[]): DeckSession {
  const key = memberKey(players);
  if (!players.length) return { history: [], index: 0, queue: [], memberKey: key };
  const cycle = buildStudyCycle(players);
  return { history: [cycle[0]], index: 0, queue: cycle.slice(1), memberKey: key };
}

export function resetSession(players: DeckPlayer[]): DeckSession {
  return startSession(players);
}

/** The player Done will open from this position. */
export function nextStudyId(session: DeckSession, players: DeckPlayer[]): string {
  const advanced = stepCard(session, players, "done");
  return advanced.history[advanced.index] ?? "";
}

export function reconcileSession(prev: DeckSession | null, players: DeckPlayer[]): DeckSession {
  const key = memberKey(players);
  if (!players.length) {
    if (prev && prev.memberKey === key && prev.history.length === 0) return prev;
    return { history: [], index: 0, queue: [], memberKey: key };
  }
  if (prev?.history.length) {
    const current = prev.history[prev.index];
    const stillPinned = current && players.some((player) => player.id === current);
    if (stillPinned && prev.memberKey === key) return prev;
    if (stillPinned) {
      const ids = new Set(players.map((player) => player.id));
      const history = prev.history.filter((id) => ids.has(id));
      const index = Math.max(0, history.lastIndexOf(current));
      const cycle = buildStudyCycle(players);
      const queue = cycle[0] === current && cycle.length > 1 ? [...cycle.slice(1), cycle[0]] : cycle;
      return { history, index, queue, memberKey: key };
    }
  }
  return startSession(players);
}

export function stepPrevious(session: DeckSession): DeckSession {
  if (session.index <= 0) return session;
  return { ...session, index: session.index - 1 };
}

export function stepCard(session: DeckSession, players: DeckPlayer[], action: "done" | "skip"): DeckSession {
  if (!session.history.length || !players.length) return startSession(players);
  const current = session.history[session.index];
  const atTip = session.index === session.history.length - 1;
  let queue = atTip ? [...session.queue] : buildStudyCycle(players);
  queue = action === "skip" ? insertSkip(queue, current) : deferDone(queue, current);
  const drawn = drawNext(queue, players, current);
  const history = [...session.history.slice(0, session.index + 1), drawn.id];
  return {
    history,
    index: history.length - 1,
    queue: drawn.queue,
    memberKey: session.memberKey,
  };
}
