import { characterFromName, foldName } from "./characters.mjs";
import {
  clearInferredCharacters,
  coverageSummary,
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
  statsSummary,
  updateSetOppCharacter,
  upsertEvent,
  upsertPlayer,
  upsertPlayerCoverage,
  upsertSet,
  upsertTournament,
} from "./db.mjs";
import { fetchConfiguredPlayer, gql, StartggError } from "../startgg.mjs";

const ULTIMATE_ID = "1386";
const PAGE_SIZE = 20;
const OPP_PAGE_SIZE = 20;
const MAX_SET_PAGES = 400;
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
          videogame { id }
          tournament { id name slug startAt }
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
          videogame { id }
          tournament { id name slug startAt }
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

function storeMappedSet(node, mePlayerId) {
  if (!isSinglesUltimate(node)) return false;
  const slots = (node.slots || []).filter((slot) => slot?.entrant);
  const players = slots.map(participantPlayer);
  if (players.some((p) => !p)) return false;
  const me = players.find((p) => p.id === mePlayerId);
  const opp = players.find((p) => p.id !== mePlayerId);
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
  });
  upsertEvent({
    id: eventId,
    tournamentId,
    name: String(event?.name || "").trim(),
    videogameId: asId(event?.videogame?.id),
    type: Number.isFinite(Number(event?.type)) ? Number(event.type) : null,
    numEntrants: Number.isFinite(Number(event?.numEntrants)) ? Number(event.numEntrants) : null,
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

async function crawlOpponents(mePlayerId) {
  const queue = listOpponentsNeedingCoverage(mePlayerId);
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
    const me = await fetchConfiguredPlayer();
    upsertPlayer({
      id: me.playerId,
      gamerTag: me.gamerTag,
      prefix: me.prefix,
      userSlug: me.userSlug,
    });
    setMeta("player", JSON.stringify(me));

    if (!deep || refresh || statsSummary().sets === 0) {
      setState({ message: `Pulling Ultimate singles for ${me.gamerTag || me.playerId}…`, phase: "sets" });
      const result = await fetchPlayerSetPages(me.playerId, {
        maxPages: MAX_SET_PAGES,
        onPage(nodes, page, totalPages) {
          let stored = 0;
          for (const node of nodes) {
            syncState.setsSeen += 1;
            if (storeMappedSet(node, me.playerId)) stored += 1;
          }
          syncState.setsStored += stored;
          syncState.pages = page;
          setState({
            message: `Your sets ${page} / ${totalPages} — ${syncState.setsStored} Ultimate singles stored`,
          });
          return stored;
        },
      });
      setState({ pages: result.pages });
      if (refresh) clearInferredCharacters();
    }

    await fillFromExistingObservations();
    await crawlOpponents(me.playerId);

    setState({ phase: "infer", message: "Final pass on remaining unknown sets…" });
    const extra = inferMissingCharacters();
    syncState.inferredFilled += extra;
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

export function resumeBackgroundJobs() {
  if (running || syncState.status === "running") return snapshot();
  const pending = coverageSummary().pending;
  const queued = listOpponentsNeedingCoverage("").length;
  const job = readJob();
  if (pending > 0 || queued > 0 || job?.status === "running") {
    console.log(`[stats] resuming cached opponent fill (${queued} opponents left)`);
    return startSync({ deep: true });
  }
  return snapshot();
}
