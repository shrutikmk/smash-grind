import { characterFromName, foldName } from "./characters.mjs";
import {
  clearInferredCharacters,
  coverageSummary,
  getMeta,
  getPlayer,
  getPlayerCoverage,
  inferSetsForOpponent,
  insertCharacterObs,
  listOpponentsNeedingCoverage,
  listSetsMissingOppCharacter,
  markPlayerHistorySynced,
  observationsForPlayer,
  openStatsDb,
  persistJob,
  readJob,
  recordFetchedSets,
  setMeta,
  setsPresent,
  statsSummary,
  updateSetOppCharacter,
  listEventsMissingOnline,
  listTournamentsMissingOnline,
  setEventOnline,
  setTournamentOnline,
  upsertEvent,
  upsertPlayer,
  upsertPlayerCoverage,
  upsertSet,
  upsertTournament,
} from "./db.mjs";
import { splitSides } from "./catchup.mjs";
import { fetchConfiguredPlayer, fetchConfiguredPlayers, gql, StartggError } from "../startgg.mjs";

const ULTIMATE_ID = "1386";
const PAGE_SIZE = 20;
const OPP_PAGE_SIZE = 20;
const MAX_SET_PAGES = 2000;
const CATCHUP_INTERVAL_MS = 10 * 60 * 1000;
const MAX_OPP_PAGES = 500;
const WINDOW_SEC = 120 * 24 * 60 * 60;
const MIN_GQL_GAP_MS = 850;

const SETS_QUERY = `
query PlayerSets($id: ID!, $page: Int!, $perPage: Int!) {
  player(id: $id) {
    id
    gamerTag
    prefix
    sets(page: $page, perPage: $perPage, filters: { hideEmpty: true }) {
      pageInfo { totalPages total }
      nodes {
        id
        completedAt
        displayScore
        fullRoundText
        winnerId
        event {
          id
          name
          type
          numEntrants
          isOnline
          videogame { id }
          tournament { id name slug startAt isOnline }
        }
        slots {
          entrant {
            id
            name
            participants {
              gamerTag
              prefix
              player { id gamerTag prefix }
              user { slug }
            }
          }
        }
        games {
          selections {
            character { id name }
            entrant { id }
          }
        }
      }
    }
  }
}
`;

const OPP_SETS_QUERY = `
query OpponentSets($id: ID!, $page: Int!, $perPage: Int!) {
  player(id: $id) {
    id
    sets(page: $page, perPage: $perPage, filters: { hideEmpty: true }) {
      pageInfo { totalPages total }
      nodes {
        id
        completedAt
        event { id type videogame { id } tournament { id startAt } }
        slots { entrant { id participants { player { id } } } }
        games { selections { character { name } entrant { id } } }
      }
    }
  }
}
`;

const SETS_LIGHT = `
query PlayerSets($id: ID!, $page: Int!, $perPage: Int!) {
  player(id: $id) {
    id
    gamerTag
    prefix
    sets(page: $page, perPage: $perPage, filters: { hideEmpty: true }) {
      pageInfo { totalPages total }
      nodes {
        id
        completedAt
        displayScore
        fullRoundText
        winnerId
        event {
          id
          name
          type
          numEntrants
          isOnline
          videogame { id }
          tournament { id name slug startAt isOnline }
        }
        slots {
          entrant {
            id
            name
            participants {
              player { id gamerTag prefix }
              user { slug }
            }
          }
        }
      }
    }
  }
}
`;

let lastGql = 0;
let setsQuery = SETS_QUERY;

export const syncState = {
  status: "idle",
  phase: "",
  message: "",
  error: "",
  refresh: false,
  startedAt: 0,
  finishedAt: 0,
  pages: 0,
  setsSeen: 0,
  setsStored: 0,
  opponentsQueued: 0,
  opponentsFetched: 0,
  inferredFilled: 0,
  deep: false,
  currentOpponent: "",
  currentPage: 0,
  currentTotalPages: 0,
  cache: { complete: 0, pending: 0, pages: 0 },
  venueBackfill: "idle",
  venueClassified: 0,
};

function snapshot() {
  return {
    ...syncState,
    cache: coverageSummary(),
    summary: statsSummary(),
    player: readPlayerMeta(),
  };
}

function saveJob(patch = {}) {
  persistJob({ ...snapshot(), ...patch });
}

function readPlayerMeta() {
  try {
    const raw = JSON.parse(openStatsDb().prepare("SELECT value FROM meta WHERE key = ?").get("player")?.value || "null");
    if (raw && typeof raw === "object") return raw;
  } catch {
    /* ignore */
  }
  return null;
}

function setState(patch) {
  Object.assign(syncState, patch);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function gqlSlow(query, variables) {
  const wait = MIN_GQL_GAP_MS - (Date.now() - lastGql);
  if (wait > 0) await sleep(wait);
  lastGql = Date.now();
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const data = await gql(query, variables);
      lastGql = Date.now();
      return data;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || "");
      const status = err instanceof StartggError ? err.status : 0;
      if (query === SETS_QUERY && (msg.includes("complexity") || msg.includes("videogameId"))) {
        return gqlSlow(SETS_LIGHT, variables);
      }
      if (status === 429 || msg.includes("429") || /rate limit/i.test(msg)) {
        await sleep(12_000 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function asId(value) {
  if (value == null) return "";
  return String(value).trim();
}

function participantPlayer(slot) {
  const parts = slot?.entrant?.participants || [];
  if (parts.length !== 1) return null;
  const part = parts[0];
  const player = part?.player;
  if (!player?.id) return null;
  return {
    id: asId(player.id),
    gamerTag: String(player.gamerTag || part.gamerTag || "").trim(),
    prefix: String(player.prefix || part.prefix || "").trim(),
    userSlug: String(part.user?.slug || "").trim(),
    entrantId: asId(slot.entrant.id),
  };
}

function isSinglesUltimate(node) {
  if (String(node?.event?.videogame?.id) !== ULTIMATE_ID) return false;
  const type = Number(node?.event?.type);
  if (type === 5) return false;
  const slots = (node?.slots || []).filter((slot) => slot?.entrant);
  if (slots.length !== 2) return false;
  for (const slot of slots) {
    const n = (slot.entrant?.participants || []).length;
    if (n !== 1) return false;
  }
  return true;
}

function isDq(node) {
  const score = String(node?.displayScore || "");
  if (/\bdq\b/i.test(score) || score.trim().toUpperCase() === "DQ") return true;
  return false;
}

function pickReportedCharacter(games, entrantId) {
  const counts = new Map();
  for (const game of games || []) {
    for (const sel of game.selections || []) {
      if (asId(sel?.entrant?.id) !== entrantId) continue;
      const raw = String(sel?.character?.name || "").trim();
      if (!raw) continue;
      const mapped = characterFromName(raw);
      const slug = mapped?.slug || foldName(raw);
      if (!slug) continue;
      const prev = counts.get(slug) || { slug, name: mapped?.name || raw, n: 0 };
      prev.n += 1;
      counts.set(slug, prev);
    }
  }
  let best = null;
  for (const row of counts.values()) {
    if (!best || row.n > best.n) best = row;
  }
  return best;
}

function recordObs(playerId, character, eventId, tournamentId, completedAt, source, setId) {
  if (!playerId || !character?.slug) return;
  insertCharacterObs({
    playerId,
    characterSlug: character.slug,
    characterName: character.name,
    eventId: eventId || "",
    tournamentId: tournamentId || "",
    setId: setId || "",
    completedAt: completedAt || 0,
    source,
  });
}

function meIdSet(mePlayerIds) {
  if (mePlayerIds instanceof Set) return new Set([...mePlayerIds].map(asId).filter(Boolean));
  return new Set([asId(mePlayerIds)].filter(Boolean));
}

function notableSetId(node, meIds) {
  if (!isSinglesUltimate(node)) return "";
  const slots = (node.slots || []).filter((slot) => slot?.entrant);
  const players = slots.map(participantPlayer);
  if (players.some((player) => !player)) return "";
  const { me, opp } = splitSides(players, meIds);
  if (!me || !opp) return "";
  if (!asId(node.winnerId)) return "";
  const event = node.event;
  if (!asId(event?.id) || !asId(event?.tournament?.id)) return "";
  return asId(node.id);
}

function storeMappedSet(node, mePlayerIds) {
  if (!isSinglesUltimate(node)) return false;
  const slots = (node.slots || []).filter((slot) => slot?.entrant);
  const players = slots.map(participantPlayer);
  if (players.some((p) => !p)) return false;
  const { me, opp } = splitSides(players, meIdSet(mePlayerIds));
  if (!me || !opp) return false;
  const winnerId = asId(node.winnerId);
  if (!winnerId) return false;

  const event = node.event;
  const tournament = event?.tournament;
  const eventId = asId(event?.id);
  const tournamentId = asId(tournament?.id);
  if (!eventId || !tournamentId) return false;

  upsertPlayer(opp);
  upsertTournament({
    id: tournamentId,
    name: String(tournament?.name || "").trim(),
    slug: String(tournament?.slug || "").trim(),
    startAt: Number(tournament?.startAt) || 0,
    isOnline: tournament?.isOnline,
  });
  upsertEvent({
    id: eventId,
    tournamentId,
    name: String(event?.name || "").trim(),
    videogameId: asId(event?.videogame?.id),
    type: Number.isFinite(Number(event?.type)) ? Number(event.type) : null,
    numEntrants: Number.isFinite(Number(event?.numEntrants)) ? Number(event.numEntrants) : null,
    isOnline: event?.isOnline ?? tournament?.isOnline,
  });

  const dq = isDq(node);
  const completedAt = Number(node.completedAt) || Number(tournament?.startAt) || 0;
  const setId = asId(node.id);
  const meChar = pickReportedCharacter(node.games, me.entrantId);
  const oppChar = pickReportedCharacter(node.games, opp.entrantId);
  if (meChar) recordObs(me.id, meChar, eventId, tournamentId, completedAt, "our_set", setId);
  if (oppChar) recordObs(opp.id, oppChar, eventId, tournamentId, completedAt, "our_set", setId);

  upsertSet({
    id: asId(node.id),
    eventId,
    tournamentId,
    completedAt,
    roundText: String(node.fullRoundText || "").trim(),
    displayScore: String(node.displayScore || "").trim(),
    dq,
    meEntrantId: me.entrantId,
    oppEntrantId: opp.entrantId,
    oppPlayerId: opp.id,
    meWon: !dq && winnerId === me.entrantId,
    meCharacterSlug: meChar?.slug ?? null,
    meCharacterName: meChar?.name ?? null,
    meCharacterSource: meChar ? "reported" : null,
    oppCharacterSlug: oppChar?.slug ?? null,
    oppCharacterName: oppChar?.name ?? null,
    oppCharacterSource: oppChar ? "reported" : null,
  });
  return !dq;
}

function isComplexityError(err) {
  return /complexity|too high|1000 objects/i.test(String(err?.message || ""));
}

async function fetchPlayerSetPages(playerId, { startPage = 1, maxPages, onPage, query = setsQuery, perPage = PAGE_SIZE }) {
  let page = Math.max(1, Number(startPage) || 1);
  let totalPages = page;
  let stored = 0;
  let size = perPage;
  while (page <= totalPages && page <= maxPages) {
    let data;
    try {
      data = await gqlSlow(query, { id: playerId, page, perPage: size });
    } catch (err) {
      if (isComplexityError(err) && size > 8) {
        size = Math.max(8, Math.floor(size / 2));
        console.warn(`[stats] complexity on ${playerId} page ${page}; retrying at perPage=${size}`);
        continue;
      }
      throw err;
    }
    const block = data?.player?.sets;
    const nodes = block?.nodes || [];
    totalPages = Math.min(Number(block?.pageInfo?.totalPages) || page, maxPages);
    const dbh = openStatsDb();
    dbh.exec("BEGIN");
    let n = 0;
    try {
      n = onPage ? onPage(nodes, page, totalPages) : 0;
      dbh.exec("COMMIT");
    } catch (err) {
      dbh.exec("ROLLBACK");
      throw err;
    }
    stored += Number(n) || 0;
    page += 1;
  }
  return { pages: page - 1, stored, totalPages };
}

const TOURNAMENT_SETS_QUERY = `
query TournamentPlayerSets($id: ID, $slug: String, $userId: ID!) {
  tournament(id: $id, slug: $slug) {
    id
    name
    slug
    startAt
    isOnline
    events {
      id
      name
      type
      numEntrants
      isOnline
      videogame { id }
      userEntrant(userId: $userId) {
        id
        paginatedSets(page: 1, perPage: 40) {
          pageInfo { totalPages total }
          nodes {
            id
            completedAt
            displayScore
            fullRoundText
            winnerId
            slots {
              entrant {
                id
                name
                participants {
                  gamerTag
                  prefix
                  player { id gamerTag prefix }
                  user { slug }
                }
              }
            }
            games {
              selections {
                character { id name }
                entrant { id }
              }
            }
          }
        }
      }
    }
  }
}
`;

const EVENT_ENTRANT_SETS_QUERY = `
query EventEntrantSets($eventId: ID!, $userId: ID!, $page: Int!) {
  event(id: $eventId) {
    id
    name
    type
    numEntrants
    isOnline
    videogame { id }
    tournament { id name slug startAt isOnline }
    userEntrant(userId: $userId) {
      paginatedSets(page: $page, perPage: 40) {
        pageInfo { totalPages total }
        nodes {
          id
          completedAt
          displayScore
          fullRoundText
          winnerId
          slots {
            entrant {
              id
              name
              participants {
                gamerTag
                prefix
                player { id gamerTag prefix }
                user { slug }
              }
            }
          }
          games {
            selections {
              character { id name }
              entrant { id }
            }
          }
        }
      }
    }
  }
}
`;

function tournamentLookup(id, slug) {
  const rawSlug = String(slug || "").trim();
  const rawId = String(id || "").trim();
  const slugVal = rawSlug
    ? rawSlug.startsWith("tournament/")
      ? rawSlug
      : `tournament/${rawSlug}`
    : "";
  return { id: slugVal ? null : rawId || null, slug: slugVal || null };
}

function tournamentMatchKeys(id, slug) {
  const keys = new Set();
  const add = (value) => {
    const text = String(value || "").trim();
    if (text) keys.add(text);
  };
  add(id);
  add(slug);
  const s = String(slug || "").trim();
  if (s.startsWith("tournament/")) add(s.slice("tournament/".length));
  else if (s) add(`tournament/${s}`);
  return keys;
}

function nodeMatchesTournament(node, keys) {
  const tournament = node?.event?.tournament;
  if (!tournament || !keys.size) return false;
  return keys.has(asId(tournament.id)) || keys.has(String(tournament.slug || "").trim());
}

function eventWithTournament(event, tournament) {
  return {
    ...event,
    tournament: tournament || event?.tournament || null,
  };
}

function ingestNodes(nodes, mePlayerId, event) {
  let stored = 0;
  for (const node of nodes || []) {
    const wrapped = event ? { ...node, event } : node;
    if (storeMappedSet(wrapped, mePlayerId)) stored += 1;
  }
  return stored;
}

async function scrapeViaTournamentQuery(me, id, slug) {
  const lookup = tournamentLookup(id, slug);
  if (!lookup.id && !lookup.slug) return 0;
  const data = await gql(
    TOURNAMENT_SETS_QUERY,
    {
      id: lookup.id,
      slug: lookup.slug,
      userId: me.userId,
    },
    { timeoutMs: 45_000 },
  );
  const tournament = data?.tournament;
  if (!tournament) return 0;

  const dbh = openStatsDb();
  dbh.exec("BEGIN");
  let stored = 0;
  try {
    for (const event of tournament.events || []) {
      const block = event?.userEntrant?.paginatedSets;
      stored += ingestNodes(block?.nodes, me.playerId, eventWithTournament(event, tournament));
    }
    dbh.exec("COMMIT");
  } catch (err) {
    dbh.exec("ROLLBACK");
    throw err;
  }

  for (const event of tournament.events || []) {
    const totalPages = Number(event?.userEntrant?.paginatedSets?.pageInfo?.totalPages) || 1;
    for (let page = 2; page <= totalPages && page <= 6; page += 1) {
      const extra = await gql(
        EVENT_ENTRANT_SETS_QUERY,
        {
          eventId: asId(event.id),
          userId: me.userId,
          page,
        },
        { timeoutMs: 45_000 },
      );
      const nodeEvent = extra?.event;
      const nodes = nodeEvent?.userEntrant?.paginatedSets?.nodes || [];
      const extraDb = openStatsDb();
      extraDb.exec("BEGIN");
      try {
        stored += ingestNodes(nodes, me.playerId, eventWithTournament(nodeEvent || event, tournament));
        extraDb.exec("COMMIT");
      } catch (err) {
        extraDb.exec("ROLLBACK");
        throw err;
      }
    }
  }
  return stored;
}

async function scrapeViaPlayerSets(me, id, slug) {
  const keys = tournamentMatchKeys(id, slug);
  if (!keys.size) return 0;
  let stored = 0;
  let seen = false;
  let page = 1;
  const maxPages = 8;
  while (page <= maxPages) {
    const data = await gql(setsQuery, { id: me.playerId, page, perPage: PAGE_SIZE }, { timeoutMs: 45_000 });
    const block = data?.player?.sets;
    const nodes = block?.nodes || [];
    const totalPages = Number(block?.pageInfo?.totalPages) || page;
    const dbh = openStatsDb();
    dbh.exec("BEGIN");
    let n = 0;
    try {
      for (const node of nodes) {
        if (!nodeMatchesTournament(node, keys)) continue;
        seen = true;
        if (storeMappedSet(node, me.playerId)) n += 1;
      }
      dbh.exec("COMMIT");
    } catch (err) {
      dbh.exec("ROLLBACK");
      throw err;
    }
    stored += n;
    if (seen && n === 0) break;
    if (page >= totalPages) break;
    page += 1;
  }
  return stored;
}

/** Pull one event's sets from start.gg and write them into the stats DB. */
export async function scrapeTournamentSets({ id = "", slug = "" } = {}) {
  const me = await fetchConfiguredPlayer();
  let stored = 0;
  try {
    stored += await scrapeViaTournamentQuery(me, id, slug);
  } catch (err) {
    console.warn(`[stats] tournament query failed: ${err instanceof Error ? err.message : err}`);
  }
  if (!stored) {
    try {
      stored += await scrapeViaPlayerSets(me, id, slug);
    } catch (err) {
      console.warn(`[stats] player-set scrape failed: ${err instanceof Error ? err.message : err}`);
      if (!stored) throw err;
    }
  }
  return stored;
}

function inferFromObs(obs, eventId, completedAt) {
  if (!obs.length) return null;
  const sameEvent = obs.filter((row) => row.event_id && row.event_id === eventId);
  if (sameEvent.length) return pickMostFrequent(sameEvent, "same_event");

  const windowed = obs.filter((row) => {
    const at = Number(row.completed_at) || 0;
    if (!at || !completedAt) return false;
    return Math.abs(at - completedAt) <= WINDOW_SEC;
  });
  if (windowed.length) return pickWeighted(windowed, completedAt, "history");
  return pickMostFrequent(obs, "history");
}

function pickMostFrequent(rows, source) {
  const counts = new Map();
  for (const row of rows) {
    const slug = String(row.character_slug || "");
    if (!slug) continue;
    const prev = counts.get(slug) || { slug, name: row.character_name || slug, n: 0 };
    prev.n += 1;
    if (row.character_name) prev.name = row.character_name;
    counts.set(slug, prev);
  }
  let best = null;
  for (const row of counts.values()) {
    if (!best || row.n > best.n) best = row;
  }
  return best ? { slug: best.slug, name: best.name, source } : null;
}

function pickWeighted(rows, completedAt, source) {
  const scores = new Map();
  for (const row of rows) {
    const slug = String(row.character_slug || "");
    if (!slug) continue;
    const days = Math.abs((Number(row.completed_at) || 0) - completedAt) / 86400;
    const weight = 1 / (1 + days / 30);
    const prev = scores.get(slug) || { slug, name: row.character_name || slug, n: 0 };
    prev.n += weight;
    if (row.character_name) prev.name = row.character_name;
    scores.set(slug, prev);
  }
  let best = null;
  for (const row of scores.values()) {
    if (!best || row.n > best.n) best = row;
  }
  return best ? { slug: best.slug, name: best.name, source } : null;
}

function mainFromObs(obs) {
  return pickMostFrequent(obs, "history");
}

function inferOpponentSets(playerId) {
  const guessed = mainFromObs(observationsForPlayer(playerId));
  if (!guessed) return 0;
  return inferSetsForOpponent(playerId, guessed);
}

function inferMissingCharacters() {
  const cache = new Map();
  const missing = listSetsMissingOppCharacter();
  let filled = 0;
  for (const row of missing) {
    const playerId = String(row.opp_player_id);
    if (!cache.has(playerId)) cache.set(playerId, observationsForPlayer(playerId));
    const guessed = inferFromObs(cache.get(playerId), String(row.event_id), Number(row.completed_at) || 0);
    if (guessed) {
      updateSetOppCharacter(row.id, guessed.slug, guessed.name, guessed.source);
      filled += 1;
    } else {
      updateSetOppCharacter(row.id, null, null, "unknown");
    }
  }
  return filled;
}

function ingestOpponentNodes(nodes, oppId) {
  let obs = 0;
  for (const node of nodes || []) {
    if (!isSinglesUltimate(node)) continue;
    const eventId = asId(node?.event?.id);
    const tournamentId = asId(node?.event?.tournament?.id);
    const completedAt = Number(node.completedAt) || Number(node?.event?.tournament?.startAt) || 0;
    const slots = (node.slots || []).filter((slot) => slot?.entrant);
    for (const slot of slots) {
      const player = participantPlayer(slot);
      if (!player || player.id !== oppId) continue;
      const character = pickReportedCharacter(node.games, player.entrantId);
      if (!character) continue;
      recordObs(oppId, character, eventId, tournamentId, completedAt, "opp_sets", asId(node.id));
      obs += 1;
    }
  }
  return obs;
}

async function fillFromExistingObservations() {
  setState({ phase: "infer", message: "Assigning mains from character data we already have…" });
  const dbh = openStatsDb();
  dbh.exec("BEGIN");
  let filled = 0;
  try {
    filled = inferMissingCharacters();
    dbh.exec("COMMIT");
  } catch (err) {
    dbh.exec("ROLLBACK");
    throw err;
  }
  syncState.inferredFilled += filled;
  return filled;
}

async function crawlOneOpponent(oppId, index, total) {
  const tag = getPlayer(oppId)?.gamer_tag || oppId;
  const cov = getPlayerCoverage(oppId);
  if (cov?.complete) return 0;
  const startPage = (Number(cov?.last_page) || 0) + 1;
  setState({
    currentOpponent: tag,
    currentPage: startPage,
    currentTotalPages: Number(cov?.total_pages) || 0,
    message:
      startPage > 1
        ? `Cached resume ${index + 1} / ${total} · ${tag} — page ${startPage}`
        : `Opponent ${index + 1} / ${total} · ${tag}`,
  });
  saveJob();

  let lastPage = startPage - 1;
  try {
    const result = await fetchPlayerSetPages(oppId, {
      startPage,
      maxPages: MAX_OPP_PAGES,
      query: OPP_SETS_QUERY,
      perPage: OPP_PAGE_SIZE,
      onPage(nodes, page, totalPages) {
        const n = ingestOpponentNodes(nodes, oppId);
        recordFetchedSets(
          oppId,
          (nodes || []).map((node) => asId(node?.id)).filter(Boolean),
        );
        upsertPlayerCoverage({
          playerId: oppId,
          lastPage: page,
          totalPages,
          complete: page >= totalPages,
          obsDelta: n,
        });
        lastPage = page;
        setState({
          currentPage: page,
          currentTotalPages: totalPages,
          message: `Opponent ${index + 1} / ${total} · ${tag} — page ${page} / ${totalPages}${n ? ` · ${n} reported` : ""}`,
        });
        const filled = inferOpponentSets(oppId);
        syncState.inferredFilled += filled;
        saveJob();
        return n;
      },
    });
    lastPage = result.pages;
    markPlayerHistorySynced(oppId, lastPage);
  } catch (err) {
    console.warn(`[stats] opponent ${oppId}: ${err instanceof Error ? err.message : err}`);
    markPlayerHistorySynced(oppId, lastPage);
  }
  syncState.inferredFilled += inferOpponentSets(oppId);
  return lastPage;
}

async function crawlOpponents(mePlayerIds) {
  const mine = meIdSet(mePlayerIds);
  const queue = listOpponentsNeedingCoverage("").filter((row) => !mine.has(row.id));
  setState({
    phase: "opponents",
    opponentsQueued: queue.length,
    opponentsFetched: 0,
    message: queue.length
      ? `Reading full start.gg history for ${queue.length} opponents. Progress is cached; safe to restart.`
      : "Opponent history cache is complete",
  });
  saveJob();

  for (let i = 0; i < queue.length; i += 1) {
    setState({ opponentsFetched: i });
    await crawlOneOpponent(queue[i].id, i, queue.length);
    syncState.opponentsFetched = i + 1;
    saveJob();
  }
}

const NODES_ONLINE_QUERY = `
query NodesOnline($ids: [ID]!) {
  nodes(ids: $ids) {
    id
    __typename
    ... on Tournament { isOnline }
    ... on Event { isOnline }
  }
}
`;

function guessOnlineFromName(name) {
  const text = String(name || "").toLowerCase();
  if (/\bonline\b/.test(text) || /\bwifi\b/.test(text) || /\bnetplay\b/.test(text) || /\bquickplay\b/.test(text)) {
    return true;
  }
  return null;
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function applyOnlineFlag(row, flag, kind) {
  if (flag == null) flag = guessOnlineFromName(row.name);
  if (flag == null) return 0;
  return kind === "tournament" ? setTournamentOnline(row.id, flag) : setEventOnline(row.id, flag);
}

async function classifyOnlineNodes(rows, kind) {
  let classified = 0;
  for (const group of chunk(rows, 40)) {
    const ids = group.map((row) => row.id).filter(Boolean);
    if (!ids.length) continue;
    try {
      const data = await gqlSlow(NODES_ONLINE_QUERY, { ids });
      const byId = new Map();
      for (const node of data?.nodes || []) {
        if (node?.id == null || node.isOnline == null) continue;
        byId.set(String(node.id), node.isOnline);
      }
      const dbh = openStatsDb();
      dbh.exec("BEGIN");
      try {
        for (const row of group) {
          classified += applyOnlineFlag(row, byId.has(String(row.id)) ? byId.get(String(row.id)) : null, kind);
        }
        dbh.exec("COMMIT");
      } catch (err) {
        dbh.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      console.warn(`[stats] venue backfill ${kind}: ${err instanceof Error ? err.message : err}`);
      for (const row of group) classified += applyOnlineFlag(row, null, kind);
    }
    setState({ venueClassified: classified, message: `Classifying online vs offline — ${classified} labeled` });
  }
  return classified;
}

async function classifyTournamentsBySlug(rows) {
  let classified = 0;
  for (const group of chunk(rows, 12)) {
    const selections = group.filter((row) => row.slug);
    if (!selections.length) continue;
    const varDefs = selections.map((_, i) => `$s${i}: String`).join(", ");
    const fields = selections.map((row, i) => `t${i}: tournament(slug: $s${i}) { id isOnline }`).join("\n");
    const variables = Object.fromEntries(selections.map((row, i) => [`s${i}`, row.slug]));
    try {
      const data = await gqlSlow(`query TournamentOnline(${varDefs}) {\n${fields}\n}`, variables);
      for (let i = 0; i < selections.length; i += 1) {
        const row = selections[i];
        const node = data?.[`t${i}`];
        classified += applyOnlineFlag(row, node?.isOnline ?? null, "tournament");
      }
    } catch (err) {
      console.warn(`[stats] venue slug backfill: ${err instanceof Error ? err.message : err}`);
      for (const row of selections) classified += applyOnlineFlag(row, null, "tournament");
    }
    setState({ venueClassified: classified, message: `Classifying online vs offline — ${classified} labeled` });
  }
  return classified;
}

export function missingVenueFlags() {
  openStatsDb();
  return listEventsMissingOnline().length + listTournamentsMissingOnline().length;
}

async function runVenueBackfill() {
  openStatsDb();
  const events = listEventsMissingOnline();
  const tournaments = listTournamentsMissingOnline();
  if (!events.length && !tournaments.length) {
    setState({ venueBackfill: "done" });
    return 0;
  }
  setState({
    venueBackfill: "running",
    venueClassified: 0,
    message: "Classifying online vs offline tournaments…",
  });
  let classified = await classifyOnlineNodes(events, "event");
  classified += await classifyOnlineNodes(listTournamentsMissingOnline(), "tournament");
  const leftover = listTournamentsMissingOnline();
  if (leftover.length) classified += await classifyTournamentsBySlug(leftover);
  setState({
    venueBackfill: "done",
    venueClassified: classified,
  });
  return classified;
}

let venueRunning = null;

function venueBackfillPromise() {
  if (venueRunning) return venueRunning;
  venueRunning = runVenueBackfill()
    .catch((err) => {
      console.warn("[stats] venue backfill failed:", err);
      setState({ venueBackfill: "idle" });
    })
    .finally(() => {
      venueRunning = null;
    });
  return venueRunning;
}

export function startVenueBackfill() {
  if (!missingVenueFlags()) {
    if (syncState.venueBackfill === "idle") setState({ venueBackfill: "done" });
    return snapshot();
  }
  if (syncState.venueBackfill !== "running") {
    setState({ venueBackfill: "running", message: "Classifying online vs offline tournaments…" });
  }
  venueBackfillPromise();
  return snapshot();
}

function readSelfHistory() {
  try {
    const raw = JSON.parse(getMeta("selfHistory") || "{}");
    if (raw && typeof raw === "object") return raw;
  } catch {
    /* ignore */
  }
  return {};
}

function readSelfCursor(playerId) {
  const row = readSelfHistory()[playerId];
  if (!row || typeof row !== "object") return { complete: false, tailFrom: null, totalPages: 0 };
  const tailFrom = Number(row.tailFrom);
  return {
    complete: Boolean(row.complete),
    tailFrom: Number.isInteger(tailFrom) && tailFrom > 0 ? tailFrom : null,
    totalPages: Number(row.totalPages) || 0,
  };
}

function writeSelfCursor(playerId, cursor) {
  const all = readSelfHistory();
  all[playerId] = { ...cursor, updatedAt: Date.now() };
  setMeta("selfHistory", JSON.stringify(all));
}

async function loadSetsPage(playerId, page) {
  let size = PAGE_SIZE;
  while (true) {
    try {
      const data = await gqlSlow(setsQuery, { id: playerId, page, perPage: size });
      const block = data?.player?.sets;
      return {
        nodes: block?.nodes || [],
        totalPages: Math.min(Number(block?.pageInfo?.totalPages) || page, MAX_SET_PAGES),
      };
    } catch (err) {
      if (isComplexityError(err) && size > 8) {
        size = Math.max(8, Math.floor(size / 2));
        console.warn(`[stats] complexity on ${playerId} page ${page}; retrying at perPage=${size}`);
        continue;
      }
      throw err;
    }
  }
}

function storeNodes(nodes, meIds) {
  const dbh = openStatsDb();
  dbh.exec("BEGIN");
  try {
    let stored = 0;
    for (const node of nodes || []) {
      if (storeMappedSet(node, meIds)) stored += 1;
    }
    dbh.exec("COMMIT");
    return stored;
  } catch (err) {
    dbh.exec("ROLLBACK");
    throw err;
  }
}

function pageGap(nodes, meIds) {
  const ids = [];
  for (const node of nodes || []) {
    const id = notableSetId(node, meIds);
    if (id) ids.push(id);
  }
  const present = setsPresent(ids);
  return ids.filter((id) => !present.has(id));
}

async function storeSetPage(playerId, page, meIds, label) {
  const loaded = await loadSetsPage(playerId, page);
  const missing = pageGap(loaded.nodes, meIds);
  const stored = storeNodes(loaded.nodes, meIds);
  syncState.setsSeen += loaded.nodes.length;
  syncState.setsStored += stored;
  writeSelfCursor(playerId, { complete: false, tailFrom: page + 1, totalPages: loaded.totalPages });
  syncState.pages = page;
  setState({
    phase: "sets",
    currentPage: page,
    currentTotalPages: loaded.totalPages,
    message: `${label} sets ${page} / ${loaded.totalPages}`,
  });
  saveJob();
  return { ...loaded, missing, stored };
}

async function walkSetPages(playerId, meIds, label, fromPage) {
  let page = Math.max(1, fromPage);
  let totalPages = page;
  let added = 0;
  while (page <= totalPages) {
    const loaded = await storeSetPage(playerId, page, meIds, label);
    totalPages = loaded.totalPages;
    added += loaded.missing.length;
    page += 1;
  }
  writeSelfCursor(playerId, { complete: true, tailFrom: null, totalPages });
  return added;
}

async function fillPlayerHistory(player, meIds, { force = false } = {}) {
  const playerId = player.playerId;
  const label = player.prefix ? `${player.prefix} | ${player.gamerTag}` : player.gamerTag || playerId;
  if (force) {
    console.log(`[stats] full set pull for ${label}`);
    return walkSetPages(playerId, meIds, label, 1);
  }

  const cursor = readSelfCursor(playerId);
  if (cursor.tailFrom) {
    const head = await catchNewSets(playerId, meIds, label);
    const added = head.added + (await walkSetPages(playerId, meIds, label, cursor.tailFrom));
    console.log(`[stats] ${label}: resumed older sets at page ${cursor.tailFrom} (${added} new)`);
    return added;
  }

  if (cursor.complete) {
    const head = await catchNewSets(playerId, meIds, label);
    const last = await loadSetsPage(playerId, head.totalPages);
    const missingTail = pageGap(last.nodes, meIds);
    if (!missingTail.length) {
      writeSelfCursor(playerId, { complete: true, tailFrom: null, totalPages: head.totalPages });
      if (head.added) console.log(`[stats] ${label}: stored ${head.added} new sets`);
      return head.added;
    }
  }

  const peeked = new Map();
  const peek = async (page) => {
    if (!peeked.has(page)) {
      const loaded = await loadSetsPage(playerId, page);
      peeked.set(page, { ...loaded, missing: pageGap(loaded.nodes, meIds) });
    }
    return peeked.get(page);
  };
  let added = 0;
  let page = 1;
  let totalPages = (await peek(1)).totalPages;
  const remember = (next) => {
    writeSelfCursor(playerId, { complete: false, tailFrom: next, totalPages });
  };
  const take = (entry, next) => {
    totalPages = entry.totalPages;
    added += entry.missing.length;
    const stored = storeNodes(entry.nodes, meIds);
    syncState.setsSeen += entry.nodes.length;
    syncState.setsStored += stored;
    syncState.pages = next;
    remember(next + 1);
    setState({
      phase: "sets",
      currentPage: next,
      currentTotalPages: totalPages,
      message: `${label} sets ${next} / ${totalPages}`,
    });
    saveJob();
  };
  while (page <= totalPages && (await peek(page)).missing.length > 0) {
    take(peeked.get(page), page);
    page += 1;
  }
  let tailFrom = null;
  if (page <= totalPages && (await peek(totalPages)).missing.length > 0) {
    let lo = page;
    let hi = totalPages;
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if ((await peek(mid)).missing.length > 0) hi = mid;
      else lo = mid;
    }
    tailFrom = hi;
  }
  if (tailFrom) {
    remember(tailFrom);
    for (let next = tailFrom; next <= totalPages; next += 1) {
      const entry = peeked.get(next) || (await peek(next));
      totalPages = entry.totalPages;
      added += entry.missing.length;
      const stored = storeNodes(entry.nodes, meIds);
      syncState.setsSeen += entry.nodes.length;
      syncState.setsStored += stored;
      syncState.pages = next;
      remember(next + 1);
      setState({
        phase: "sets",
        currentPage: next,
        currentTotalPages: totalPages,
        message: `${label} sets ${next} / ${totalPages}`,
      });
      saveJob();
    }
  }
  writeSelfCursor(playerId, { complete: true, tailFrom: null, totalPages });
  console.log(`[stats] ${label}: history check stored ${added} missing sets`);
  return added;
}

async function catchNewSets(playerId, meIds, label) {
  let page = 1;
  let totalPages = 1;
  let added = 0;
  while (page <= totalPages) {
    const loaded = await loadSetsPage(playerId, page);
    totalPages = loaded.totalPages;
    const missing = pageGap(loaded.nodes, meIds);
    if (!missing.length) break;
    added += missing.length;
    storeNodes(loaded.nodes, meIds);
    syncState.setsSeen += loaded.nodes.length;
    syncState.setsStored += missing.length;
    setState({
      phase: "sets",
      currentPage: page,
      currentTotalPages: totalPages,
      message: `${label} sets ${page} / ${totalPages}`,
    });
    saveJob();
    page += 1;
  }
  return { added, totalPages };
}

async function fillSelfHistories({ force = false } = {}) {
  const players = await fetchConfiguredPlayers();
  const meIds = new Set(players.map((player) => player.playerId));
  let added = 0;
  for (const player of players) {
    upsertPlayer({
      id: player.playerId,
      gamerTag: player.gamerTag,
      prefix: player.prefix,
      userSlug: player.userSlug,
    });
    added += await fillPlayerHistory(player, meIds, { force });
  }
  if (players[0]) setMeta("player", JSON.stringify(players[0]));
  return { players, added };
}

async function runSync({ refresh = false, deep = false } = {}) {
  if (syncState.status === "running") {
    return snapshot();
  }
  setState({
    status: "running",
    phase: "player",
    message: "Resolving start.gg player…",
    error: "",
    refresh,
    deep,
    startedAt: Date.now(),
    finishedAt: 0,
    pages: 0,
    setsSeen: 0,
    setsStored: 0,
    opponentsQueued: 0,
    opponentsFetched: 0,
    inferredFilled: 0,
    currentOpponent: "",
    currentPage: 0,
    currentTotalPages: 0,
  });
  saveJob();

  try {
    openStatsDb();
    if (missingVenueFlags()) {
      setState({ phase: "venue", message: "Classifying online vs offline tournaments…" });
      await venueBackfillPromise();
    }
    setState({
      phase: "sets",
      message: refresh ? "Re-reading your start.gg sets…" : "Checking start.gg for missing sets…",
    });
    const { players, added } = await fillSelfHistories({ force: refresh });
    const meIds = players.map((player) => player.playerId);
    if (refresh) clearInferredCharacters();

    const pending = listOpponentsNeedingCoverage("").filter((row) => !new Set(meIds).has(row.id));
    if (added > 0 || refresh || pending.length > 0) {
      await fillFromExistingObservations();
      await crawlOpponents(meIds);
      setState({ phase: "infer", message: "Final pass on remaining unknown sets…" });
      const extra = inferMissingCharacters();
      syncState.inferredFilled += extra;
    }
    setMeta("syncedAt", String(Date.now()));
    setMeta("syncSummary", JSON.stringify({ ...statsSummary(), inferredFilled: syncState.inferredFilled }));
    const summary = statsSummary();
    setState({
      status: "idle",
      phase: "done",
      message: `Done. ${summary.sets} sets · ${summary.inferred} inferred · ${summary.unknown} still unknown.`,
      finishedAt: Date.now(),
    });
    saveJob();
    return snapshot();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    setState({
      status: "error",
      phase: "error",
      error: message,
      message,
      finishedAt: Date.now(),
    });
    saveJob();
    throw err;
  }
}

let running = null;

export function getSyncSnapshot() {
  if (syncState.status !== "running") {
    const job = readJob();
    if (job?.status === "running") {
      return { ...snapshot(), ...job, summary: statsSummary(), cache: coverageSummary(), player: readPlayerMeta() };
    }
  }
  return snapshot();
}

export function startSync({ refresh = false, deep = false } = {}) {
  if (running) return snapshot();
  running = runSync({ refresh, deep })
    .catch((err) => {
      console.error("[stats] sync failed:", err);
      return snapshot();
    })
    .finally(() => {
      running = null;
    });
  return snapshot();
}

let catchupTimer = null;

export function ensureCatchup() {
  return startSync({ refresh: false, deep: false });
}

export function resumeBackgroundJobs() {
  if (!catchupTimer) {
    catchupTimer = setInterval(() => {
      try {
        ensureCatchup();
      } catch (err) {
        console.warn(`[stats] catchup failed: ${err instanceof Error ? err.message : err}`);
      }
    }, CATCHUP_INTERVAL_MS);
    catchupTimer.unref?.();
  }
  console.log("[stats] checking set history for gaps");
  return ensureCatchup();
}
