// start.gg GraphQL proxy for the home-page schedule rail.
// Token stays on the server. Env: STARTGG_API_TOKEN or STARTGG_API_KEY,
// SMASH_GRIND_STARTGG_USER. If unset, reuses norcal-smash-pr-maker/.env.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR, ensureLayout } from "./localstore.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API_URL = "https://api.start.gg/gql/alpha";
const DEFAULT_USER = "e81679bd";
// Same person, second start.gg user (EB$ | nazura). Sets on that account
// never show up when only e81679bd is synced.
const DEFAULT_ALIASES = {
  e81679bd: ["68fbef6c"],
};
const UPCOMING_LIMIT = 5;
const RECENT_FETCH = 50;
const CACHE_MS = 5 * 60 * 1000;
const STATE_FILE = path.join(DATA_DIR, "schedule.json");

const IDENT_QUERY = `
query UserIdent($slug: String!) {
  user(slug: $slug) {
    id
    slug
    player { id gamerTag prefix }
  }
}
`;

const USER_QUERY = `
query UserSchedule($slug: String!, $userId: ID!, $upcomingPerPage: Int!, $recentPerPage: Int!) {
  user(slug: $slug) {
    slug
    player { gamerTag }
    tournaments(query: { perPage: $upcomingPerPage, page: 1, filter: { upcoming: true } }) {
      nodes {
        id
        name
        slug
        startAt
        endAt
        url(relative: false)
        images { url type }
      }
    }
    events(query: { perPage: $recentPerPage, page: 1 }) {
      nodes {
        id
        name
        type
        numEntrants
        startAt
        videogame { id name }
        userEntrant(userId: $userId) {
          standing { placement }
        }
        tournament {
          id
          name
          slug
          startAt
          endAt
          url(relative: false)
          images { url type }
        }
      }
    }
  }
}
`;

const ULTIMATE_ID = "1386";
const SMASH_IDS = new Set(["1", "2", "3", "4", "5", "1386"]);

let cache = { key: "", at: 0, payload: null };

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function envToken() {
  return String(process.env.STARTGG_API_TOKEN || process.env.STARTGG_API_KEY || "").trim();
}

loadEnvFile(path.join(ROOT, ".env"));
if (!envToken()) {
  loadEnvFile(path.resolve(ROOT, "..", "norcal-smash-pr-maker", ".env"));
}

export class StartggError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "StartggError";
    this.status = status;
  }
}

export function normalizeUserSlug(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  return text.startsWith("user/") ? text : `user/${text}`;
}

export function userSlug() {
  return normalizeUserSlug(process.env.SMASH_GRIND_STARTGG_USER || DEFAULT_USER) || `user/${DEFAULT_USER}`;
}

export function configuredUserSlugs() {
  const primary = userSlug();
  const bare = primary.replace(/^user\//, "");
  const fromEnv = String(process.env.SMASH_GRIND_STARTGG_ALIASES || "")
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const defaults = DEFAULT_ALIASES[bare] || [];
  const seen = new Set();
  const slugs = [];
  for (const raw of [primary, ...defaults, ...fromEnv]) {
    const slug = normalizeUserSlug(raw);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    slugs.push(slug);
  }
  return slugs;
}

export async function fetchPlayerBySlug(slug) {
  const ident = await gql(IDENT_QUERY, { slug });
  const player = ident.user?.player;
  if (!ident.user?.id || !player?.id) {
    throw new StartggError(`start.gg player not found: ${slug}`, 404);
  }
  return {
    userId: String(ident.user.id),
    userSlug: ident.user.slug || slug,
    playerId: String(player.id),
    gamerTag: String(player.gamerTag || "").trim(),
    prefix: String(player.prefix || "").trim(),
  };
}

export async function fetchConfiguredPlayer() {
  return fetchPlayerBySlug(userSlug());
}

export async function fetchConfiguredPlayers() {
  const slugs = configuredUserSlugs();
  const players = [];
  for (const slug of slugs) {
    try {
      players.push(await fetchPlayerBySlug(slug));
    } catch (err) {
      if (slug === slugs[0]) throw err;
      console.warn(`[stats] skipping alias ${slug}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return players;
}

function asId(value) {
  if (value == null) return "";
  return String(value).trim();
}

export function normalizeDismissedIds(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const id = asId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function readScheduleState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function writeScheduleState(patch) {
  ensureLayout();
  const prev = readScheduleState();
  const next = { ...prev, ...patch, updatedAt: new Date().toISOString() };
  const tmp = path.join(DATA_DIR, ".schedule.json.tmp");
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, STATE_FILE);
  return next;
}

export function readDismissedIds() {
  return normalizeDismissedIds(readScheduleState().dismissed);
}

export function writeDismissedIds(ids) {
  const dismissed = normalizeDismissedIds([...readDismissedIds(), ...normalizeDismissedIds(ids)]);
  writeScheduleState({ dismissed });
  return dismissed;
}

function cachedSchedulePayload() {
  const state = readScheduleState();
  const player = state.player;
  if (!player || typeof player !== "object") return null;
  if (!Array.isArray(state.upcoming) || !Array.isArray(state.recent)) return null;
  return datedUpcoming({
    player,
    upcoming: state.upcoming,
    recent: state.recent,
  });
}

function datedUpcoming(payload, now = Math.floor(Date.now() / 1000)) {
  if (!payload || !Array.isArray(payload.upcoming)) return payload;
  return {
    ...payload,
    upcoming: payload.upcoming.filter((row) => tournamentStillUpcoming(row, now)),
  };
}

function profileImage(images) {
  if (!Array.isArray(images)) return null;
  const profile = images.find((item) => item && item.type === "profile" && item.url);
  const any = images.find((item) => item && item.url);
  return profile?.url || any?.url || null;
}

function tournamentUrl(node) {
  if (node?.url) return String(node.url);
  if (node?.slug) return `https://www.start.gg/${node.slug}`;
  return "";
}

function unixSeconds(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// start.gg `upcoming: true` stays set while a side bracket is still active.
// A tournament is still upcoming only when its end, or its start if end is
// missing, is still in the future. In-progress events (start passed, end ahead) stay.
export function tournamentStillUpcoming(row, now = Math.floor(Date.now() / 1000)) {
  const endAt = unixSeconds(row?.endAt);
  const startAt = unixSeconds(row?.startAt);
  const deadline = endAt || startAt;
  return deadline > now;
}

function mapTournament(node) {
  if (!node) return null;
  const id = asId(node.id);
  const name = String(node.name || "").trim();
  if (!id || !name) return null;
  return {
    id,
    name,
    slug: String(node.slug || ""),
    url: tournamentUrl(node),
    startAt: unixSeconds(node.startAt),
    endAt: unixSeconds(node.endAt),
    imageUrl: profileImage(node.images),
    placements: [],
  };
}

function placementKind(event) {
  const type = Number(event?.type);
  const name = String(event?.name || "").toLowerCase();
  if (type === 5 || /\bdoubles?\b/.test(name) || /\b2v2\b/.test(name)) return "doubles";
  if (type === 1 || /\bsingles?\b/.test(name) || /\b1v1\b/.test(name)) return "singles";
  return "other";
}

function mapPlacement(event) {
  const placement = Number(event?.userEntrant?.standing?.placement);
  if (!Number.isFinite(placement) || placement <= 0) return null;
  const numEntrants = Number(event?.numEntrants);
  return {
    placement,
    numEntrants: Number.isFinite(numEntrants) && numEntrants > 0 ? numEntrants : null,
    eventName: String(event?.name || "").trim(),
    videogameId: asId(event?.videogame?.id),
    kind: placementKind(event),
  };
}

function placementScore(row) {
  let score = 0;
  if (row.videogameId === ULTIMATE_ID) score += 300;
  else if (SMASH_IDS.has(row.videogameId)) score += 200;
  if (row.kind === "singles") score += 20;
  else if (row.kind === "doubles") score += 10;
  return score;
}

export async function gql(query, variables, { timeoutMs = 20_000 } = {}) {
  const token = envToken();
  if (!token) {
    throw new StartggError(
      "STARTGG_API_TOKEN / STARTGG_API_KEY is not set. Add it to .env, or keep it in norcal-smash-pr-maker/.env.",
      503,
    );
  }

  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new StartggError(`start.gg returned ${response.status}`, response.status);
  }

  const payload = await response.json();
  if (payload?.errors?.length) {
    throw new StartggError(payload.errors.map((err) => err.message).join("; "));
  }
  if (!payload?.data) {
    throw new StartggError("start.gg returned no data");
  }
  return payload.data;
}

export function buildSchedule(user, now = Math.floor(Date.now() / 1000)) {
  const upcoming = (user.tournaments?.nodes ?? [])
    .map(mapTournament)
    .filter((row) => row && tournamentStillUpcoming(row, now))
    .sort((a, b) => a.startAt - b.startAt)
    .slice(0, UPCOMING_LIMIT);

  const seenUpcoming = new Set(upcoming.map((row) => row.id));
  const byId = new Map();
  const recent = [];
  for (const event of user.events?.nodes ?? []) {
    const mapped = mapTournament(event?.tournament);
    if (!mapped) continue;
    if (!mapped.startAt) mapped.startAt = Number(event.startAt) || 0;
    if (mapped.startAt > now) continue;
    if (seenUpcoming.has(mapped.id)) continue;
    const place = mapPlacement(event);
    const existing = byId.get(mapped.id);
    if (!existing) {
      if (place) mapped.placements.push(place);
      byId.set(mapped.id, mapped);
      recent.push(mapped);
      continue;
    }
    if (place) existing.placements.push(place);
  }
  for (const row of recent) {
    row.placements.sort((a, b) => placementScore(b) - placementScore(a));
  }
  recent.sort((a, b) => b.startAt - a.startAt);

  return {
    player: {
      gamerTag: user.player?.gamerTag || "",
      slug: user.slug || userSlug(),
    },
    upcoming,
    recent,
  };
}

export async function fetchSchedule({ refresh = false } = {}) {
  const slug = userSlug();
  const key = slug;
  const dismissed = readDismissedIds();
  if (!refresh && cache.payload && cache.key === key && Date.now() - cache.at < CACHE_MS) {
    return { ...datedUpcoming(cache.payload), dismissed };
  }

  try {
    const ident = await gql(IDENT_QUERY, { slug });
    if (!ident.user?.id) {
      throw new StartggError(`start.gg user not found: ${slug}`, 404);
    }

    const data = await gql(USER_QUERY, {
      slug,
      userId: ident.user.id,
      upcomingPerPage: 10,
      recentPerPage: RECENT_FETCH,
    });
    if (!data.user) {
      throw new StartggError(`start.gg user not found: ${slug}`, 404);
    }

    const payload = buildSchedule(data.user);
    cache = { key, at: Date.now(), payload };
    writeScheduleState({
      player: payload.player,
      upcoming: payload.upcoming,
      recent: payload.recent,
      dismissed: readDismissedIds(),
    });
    return { ...payload, dismissed: readDismissedIds() };
  } catch (err) {
    const cached = cache.payload && cache.key === key ? cache.payload : cachedSchedulePayload();
    if (cached) {
      const payload = datedUpcoming(cached);
      cache = { key, at: Date.now(), payload };
      return {
        ...payload,
        dismissed: readDismissedIds(),
        stale: true,
        warning: err instanceof Error ? err.message : "Could not refresh start.gg",
      };
    }
    throw err;
  }
}
