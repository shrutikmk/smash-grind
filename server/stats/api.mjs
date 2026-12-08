import { buildActivity } from "./activity.mjs";
import { characterFromSlug } from "./characters.mjs";
import {
  coverageSummary,
  findTournament,
  getMeta,
  getPlayer,
  linkPlayerAlt,
  listPlayerAlts,
  listPlayerCharacters,
  listPlayers,
  listActivitySets,
  listSetsForTournament,
  listSetsForWinrate,
  listSetsVsPlayers,
  listSetsWithOpponents,
  mostPlayedCharacters,
  openStatsDb,
  readJob,
  replacePlayerCharacters,
  setPlayerPinned,
  unlinkPlayerAlt,
  statsSummary,
  venueOf,
} from "./db.mjs";
import { readLab, writeLab } from "./lab.mjs";
import { readClocks, writeClocks } from "./clocks.mjs";
import { visibleCharacters } from "./roster.mjs";
import { seedSchedulePlacements, startPlacementSync } from "./placements.mjs";
import { ensureCatchup, getSyncSnapshot, scrapeTournamentSets, startSync, startVenueBackfill } from "./sync.mjs";

export function parseVenue(value) {
  const v = String(value || "").toLowerCase();
  if (v === "online" || v === "offline") return v;
  return "all";
}

export function parseYear(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 2015 || n > 2100) return null;
  return n;
}

export function parseDay(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split("-").map(Number);
  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;
  return text;
}

export function yearToRange(year) {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export function rangeIsYear(from, to) {
  const start = String(from || "");
  const end = String(to || "");
  const match = /^(\d{4})-01-01$/.exec(start);
  if (!match || end !== `${match[1]}-12-31`) return null;
  return Number(match[1]);
}

function dayStartUnix(day) {
  const [year, month, date] = String(day).split("-").map(Number);
  return Math.floor(new Date(year, month - 1, date).getTime() / 1000);
}

function dayEndUnix(day) {
  const [year, month, date] = String(day).split("-").map(Number);
  return Math.floor(new Date(year, month - 1, date, 23, 59, 59, 999).getTime() / 1000);
}

export function parseStatsFilters(params) {
  const venue = parseVenue(params?.get?.("venue") ?? params?.venue);
  const yearParam = parseYear(params?.get?.("year") ?? params?.year);
  let from = parseDay(params?.get?.("from") ?? params?.from);
  let to = parseDay(params?.get?.("to") ?? params?.to);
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

function setTime(row) {
  return Number(row.completed_at) || Number(row.start_at) || 0;
}

function filterSetsByDate(sets, filters) {
  if (!filters?.from && !filters?.to) return sets;
  const start = filters.from ? dayStartUnix(filters.from) : 0;
  const end = filters.to ? dayEndUnix(filters.to) : Number.POSITIVE_INFINITY;
  return sets.filter((row) => {
    const at = setTime(row);
    if (!at) return false;
    return at >= start && at <= end;
  });
}

function filterSets(sets, filters) {
  return filterSetsByVenue(filterSetsByDate(sets, filters), filters?.venue);
}

function yearOf(unix) {
  if (!unix) return null;
  return new Date(unix * 1000).getFullYear();
}

function yearCounts(sets) {
  const byYear = new Map();
  for (const row of sets) {
    const year = yearOf(setTime(row));
    if (!year) continue;
    byYear.set(year, (byYear.get(year) || 0) + 1);
  }
  return [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, setsN]) => ({ year, sets: setsN }));
}

function filterSetsByVenue(sets, venue) {
  if (!venue || venue === "all") return sets;
  return sets.filter((row) => venueOf(row) === venue);
}

function venueCounts(sets) {
  const counts = { all: sets.length, online: 0, offline: 0, unknown: 0 };
  for (const row of sets) {
    const venue = venueOf(row);
    if (venue === "online") counts.online += 1;
    else if (venue === "offline") counts.offline += 1;
    else counts.unknown += 1;
  }
  return counts;
}

function summarizeFiltered(sets) {
  const opponents = new Set();
  const tournaments = new Set();
  let reported = 0;
  let inferred = 0;
  let unknown = 0;
  for (const row of sets) {
    if (row.opp_player_id) opponents.add(String(row.opp_player_id));
    if (row.tournament_id) tournaments.add(String(row.tournament_id));
    const source = String(row.opp_character_source || "");
    if (source === "reported") reported += 1;
    else if (source === "same_event" || source === "history") inferred += 1;
    else unknown += 1;
  }
  return {
    sets: sets.length,
    reported,
    inferred,
    unknown,
    opponents: opponents.size,
    tournaments: tournaments.size,
  };
}

function readPlayer() {
  try {
    const raw = JSON.parse(getMeta("player") || "null");
    if (raw && typeof raw === "object") return raw;
  } catch {
    /* ignore */
  }
  return null;
}

function characterWinrates(filters) {
  openStatsDb();
  startVenueBackfill();
  const allSets = listSetsForWinrate();
  const dated = filterSetsByDate(allSets, filters);
  const sets = filterSetsByVenue(dated, filters.venue);
  const bySlug = new Map();
  let unknownWins = 0;
  let unknownLosses = 0;

  for (const row of sets) {
    const source = String(row.opp_character_source || "");
    const slug = String(row.opp_character_slug || "");
    const won = Number(row.me_won) === 1;
    if (!slug || source === "unknown") {
      if (won) unknownWins += 1;
      else unknownLosses += 1;
      continue;
    }
    const mapped = characterFromSlug(slug);
    const key = mapped?.slug || slug;
    const prev = bySlug.get(key) || {
      slug: key,
      name: mapped?.name || row.opp_character_name || slug,
      wins: 0,
      losses: 0,
      reported: 0,
      inferred: 0,
    };
    if (won) prev.wins += 1;
    else prev.losses += 1;
    if (source === "reported") prev.reported += 1;
    else prev.inferred += 1;
    if (mapped?.name) prev.name = mapped.name;
    bySlug.set(key, prev);
  }

  const rows = [...bySlug.values()].map((row) => {
    const setsN = row.wins + row.losses;
    return {
      ...row,
      sets: setsN,
      winrate: setsN ? row.wins / setsN : 0,
    };
  });
  rows.sort((a, b) => {
    if (a.winrate !== b.winrate) return b.winrate - a.winrate;
    if (a.sets !== b.sets) return b.sets - a.sets;
    return a.name.localeCompare(b.name);
  });

  const unknownSets = unknownWins + unknownLosses;
  return {
    player: readPlayer(),
    syncedAt: Number(getMeta("syncedAt") || 0) || null,
    summary: {
      ...statsSummary(),
      ...summarizeFiltered(sets),
      unknownWins,
      unknownLosses,
      unknownSets,
    },
    venues: venueCounts(dated),
    years: yearCounts(filterSetsByVenue(allSets, filters.venue)),
    venue: filters.venue,
    year: filters.year,
    from: filters.from,
    to: filters.to,
    characters: rows,
    unknown:
      unknownSets > 0
        ? {
            slug: "unknown",
            name: "Unknown",
            wins: unknownWins,
            losses: unknownLosses,
            sets: unknownSets,
            winrate: unknownSets ? unknownWins / unknownSets : 0,
            reported: 0,
            inferred: 0,
          }
        : null,
    sync: getSyncSnapshot(),
  };
}

function fold(value) {
  return String(value || "").toLowerCase();
}

function displayTag(player) {
  const tag = String(player?.gamerTag || player?.gamer_tag || "").trim();
  const prefix = String(player?.prefix || "").trim();
  return prefix && tag ? `${prefix} | ${tag}` : tag;
}

function parseGameScores(displayScore, meTag, oppTag, meWon) {
  const text = String(displayScore || "").trim();
  const match = text.match(/^(.*)\s+(\d+)\s+-\s+(.*)\s+(\d+)\s*$/);
  if (!match) return null;
  const leftName = match[1];
  const left = Number(match[2]);
  const rightName = match[3];
  const right = Number(match[4]);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  const me = fold(meTag);
  const opp = fold(oppTag);
  const meLeft = me && fold(leftName).includes(me);
  const meRight = me && fold(rightName).includes(me);
  const oppLeft = opp && fold(leftName).includes(opp);
  const oppRight = opp && fold(rightName).includes(opp);
  if ((meLeft && !meRight) || (oppRight && !oppLeft)) return { me: left, opp: right };
  if ((meRight && !meLeft) || (oppLeft && !oppRight)) return { me: right, opp: left };
  const high = Math.max(left, right);
  const low = Math.min(left, right);
  return meWon ? { me: high, opp: low } : { me: low, opp: high };
}

function rankedCharacters(slugsAndNames) {
  const counts = new Map();
  for (const row of slugsAndNames) {
    const raw = String(row?.slug || "");
    if (!raw || raw === "unknown") continue;
    const mapped = characterFromSlug(raw);
    const slug = mapped?.slug || raw;
    const prev = counts.get(slug) || { slug, name: mapped?.name || row.name || slug, n: 0 };
    prev.n += 1;
    if (mapped?.name) prev.name = mapped.name;
    else if (row.name) prev.name = row.name;
    counts.set(slug, prev);
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

function mostUsedCharacter(slugsAndNames) {
  const best = rankedCharacters(slugsAndNames)[0];
  if (!best) return null;
  return { slug: best.slug, name: best.name };
}

function characterPicksByPlayer() {
  const byId = new Map();
  for (const row of listPlayerCharacters()) {
    const id = String(row.player_id);
    const mapped = characterFromSlug(row.character_slug) || {
      slug: String(row.character_slug || ""),
      name: String(row.character_name || row.character_slug || ""),
    };
    if (!mapped.slug) continue;
    const list = byId.get(id) || [];
    list.push({ slug: mapped.slug, name: mapped.name });
    byId.set(id, list);
  }
  return byId;
}

function playerAltIndex() {
  const altToPrimary = new Map();
  const altsByPrimary = new Map();
  for (const row of listPlayerAlts()) {
    const alt = String(row.alt_id);
    const primary = String(row.primary_id);
    altToPrimary.set(alt, primary);
    const list = altsByPrimary.get(primary) || [];
    list.push(alt);
    altsByPrimary.set(primary, list);
  }
  function resolve(id) {
    let current = String(id || "");
    const seen = new Set();
    while (altToPrimary.has(current) && !seen.has(current)) {
      seen.add(current);
      current = altToPrimary.get(current);
    }
    return current;
  }
  return { altsByPrimary, resolve };
}

function altSummaries(ids, known) {
  return (ids || [])
    .map((altId) => {
      const meta = known.get(altId) || { id: altId, gamerTag: "", prefix: "" };
      return {
        id: altId,
        gamerTag: meta.gamerTag || "",
        prefix: meta.prefix || "",
        name: displayTag(meta) || meta.gamerTag || altId,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function playerWinrates(filters) {
  openStatsDb();
  startVenueBackfill();
  const me = readPlayer();
  const groups = playerAltIndex();
  const allSets = listSetsForWinrate();
  const dated = filterSetsByDate(allSets, filters);
  const sets = filterSetsByVenue(dated, filters.venue);
  const mains = mostPlayedCharacters();
  const byId = new Map();
  const known = new Map();
  for (const row of listPlayers()) {
    known.set(String(row.id), {
      id: String(row.id),
      gamerTag: String(row.gamer_tag || ""),
      prefix: String(row.prefix || ""),
      userSlug: String(row.user_slug || ""),
      pinnedAt: Number(row.pinned_at) || 0,
      charactersSet: Number(row.characters_set) === 1,
    });
  }
  const picks = characterPicksByPlayer();

  for (const row of sets) {
    const rawId = String(row.opp_player_id || "");
    if (!rawId) continue;
    const id = groups.resolve(rawId);
    const meta = known.get(id) || known.get(rawId) || {
      id,
      gamerTag: "",
      prefix: "",
      userSlug: "",
      pinnedAt: 0,
      charactersSet: false,
    };
    const prev = byId.get(id) || {
      ...meta,
      wins: 0,
      losses: 0,
      oppChars: [],
      recentSets: [],
    };
    if (Number(row.me_won) === 1) prev.wins += 1;
    else prev.losses += 1;
    prev.oppChars.push({
      slug: row.opp_character_slug,
      name: row.opp_character_name,
    });
    prev.recentSets.push({
      at: Number(row.completed_at) || 0,
      won: Number(row.me_won) === 1,
    });
    byId.set(id, prev);
  }

  const rows = [...byId.values()].map((row) => {
    const setsN = row.wins + row.losses;
    const inferred = rankedCharacters(row.oppChars).map(({ slug, name }) => ({ slug, name }));
    if (!inferred.length) {
      const main = mains.get(row.id);
      if (main?.slug) inferred.push({ slug: main.slug, name: main.name || main.slug });
    }
    const characters = visibleCharacters(inferred, Boolean(row.charactersSet), picks.get(row.id) || []);
    const character = characters[0] || null;
    return {
      id: row.id,
      gamerTag: row.gamerTag,
      prefix: row.prefix,
      userSlug: row.userSlug,
      name: displayTag(row) || row.gamerTag || row.id,
      pinned: row.pinnedAt > 0,
      pinnedAt: row.pinnedAt,
      wins: row.wins,
      losses: row.losses,
      sets: setsN,
      winrate: setsN ? row.wins / setsN : 0,
      character,
      characters,
      recent: [...row.recentSets]
        .sort((a, b) => b.at - a.at)
        .slice(0, 5)
        .map((item) => (item.won ? "W" : "L")),
      alts: altSummaries(groups.altsByPrimary.get(row.id), known),
    };
  });

  rows.sort((a, b) => {
    if (a.winrate !== b.winrate) return b.winrate - a.winrate;
    if (a.sets !== b.sets) return b.sets - a.sets;
    return a.name.localeCompare(b.name);
  });

  const pinned = rows
    .filter((row) => row.pinned)
    .sort((a, b) => b.pinnedAt - a.pinnedAt || b.sets - a.sets);

  return {
    player: me,
    syncedAt: Number(getMeta("syncedAt") || 0) || null,
    summary: { ...statsSummary(), ...summarizeFiltered(sets) },
    venues: venueCounts(dated),
    years: yearCounts(filterSetsByVenue(allSets, filters.venue)),
    venue: filters.venue,
    year: filters.year,
    from: filters.from,
    to: filters.to,
    players: rows,
    pinned,
    sync: getSyncSnapshot(),
  };
}

function mappedCharacter(slug, name) {
  if (!slug) return null;
  const mapped = characterFromSlug(slug);
  return {
    slug: mapped?.slug || slug,
    name: mapped?.name || name || slug,
  };
}

function matchOpponent(row) {
  const id = String(row.opp_player_id || "");
  if (!id) return null;
  const gamerTag = String(row.gamer_tag || "");
  const prefix = String(row.prefix || "");
  return {
    id,
    gamerTag,
    prefix,
    userSlug: String(row.user_slug || ""),
    name: displayTag({ gamerTag, prefix }) || gamerTag || id,
  };
}

function toMatch(row, meTag, oppTag) {
  const meWon = Number(row.me_won) === 1;
  const venue = venueOf(row);
  return {
    id: String(row.id),
    completedAt: Number(row.completed_at) || 0,
    round: String(row.round_text || ""),
    displayScore: String(row.display_score || ""),
    meWon,
    games: parseGameScores(row.display_score, meTag, oppTag, meWon),
    meCharacter: mappedCharacter(row.me_character_slug, row.me_character_name),
    oppCharacter: mappedCharacter(row.opp_character_slug, row.opp_character_name),
    opponent: matchOpponent(row),
    online: venue === "online" ? true : venue === "offline" ? false : null,
    tournament: {
      name: String(row.tournament_name || ""),
      slug: String(row.tournament_slug || ""),
      startAt: Number(row.start_at) || 0,
      url: row.tournament_slug ? `https://www.start.gg/${row.tournament_slug}` : "",
    },
  };
}

function toTournamentSet(row, meTag, oppTag) {
  return {
    ...toMatch(row, meTag, oppTag),
    eventName: String(row.event_name || ""),
    eventType: Number.isFinite(Number(row.event_type)) ? Number(row.event_type) : null,
    videogameId: String(row.videogame_id || ""),
  };
}

function mappedTournament(row) {
  if (!row) return null;
  const slug = String(row.slug || "");
  const online = row.is_online === 1 ? true : row.is_online === 0 ? false : null;
  return {
    id: String(row.id),
    name: String(row.name || ""),
    slug,
    startAt: Number(row.start_at) || 0,
    url: slug ? `https://www.start.gg/${slug}` : "",
    online,
  };
}

async function tournamentSets(id, slug, { refresh = false } = {}) {
  openStatsDb();
  startVenueBackfill();
  let matches = listSetsForTournament(id, slug);
  let scraped = 0;
  let source = "cache";
  let scrapeError = "";
  if (refresh || matches.length === 0) {
    try {
      scraped = await scrapeTournamentSets({ id, slug });
      matches = listSetsForTournament(id, slug);
      source = scraped > 0 || matches.length === 0 ? "live" : "cache";
    } catch (err) {
      scrapeError = err instanceof Error ? err.message : String(err);
      matches = listSetsForTournament(id, slug);
      source = "live";
    }
  }
  const me = readPlayer();
  const tournament = mappedTournament(findTournament(id, slug));
  const meTag = me?.gamerTag || "";
  const mapped = matches.map((row) => toTournamentSet(row, meTag, row.gamer_tag));
  return {
    player: me,
    tournament: tournament || (mapped[0]?.tournament
      ? {
          id: String(id || ""),
          name: mapped[0].tournament.name,
          slug: mapped[0].tournament.slug,
          startAt: mapped[0].tournament.startAt,
          url: mapped[0].tournament.url,
          online: mapped[0].online,
        }
      : null),
    matches: mapped,
    ...tallyMatches(mapped),
    scraped,
    source,
    error: scrapeError || undefined,
    sync: getSyncSnapshot(),
  };
}

function tallyMatches(matches) {
  let meGames = 0;
  let oppGames = 0;
  let parsedGames = 0;
  for (const row of matches) {
    if (!row.games) continue;
    meGames += row.games.me;
    oppGames += row.games.opp;
    parsedGames += 1;
  }
  const wins = matches.filter((row) => row.meWon).length;
  const losses = matches.length - wins;
  return {
    wins,
    losses,
    sets: matches.length,
    winrate: matches.length ? wins / matches.length : 0,
    games: parsedGames ? { me: meGames, opp: oppGames } : null,
    last5: matches.slice(0, 5).map((row) => (row.meWon ? "W" : "L")),
  };
}

function setMatchesCharacter(row, slug) {
  const source = String(row.opp_character_source || "");
  const raw = String(row.opp_character_slug || "");
  if (slug === "unknown") return !raw || source === "unknown";
  const mapped = characterFromSlug(raw);
  return (mapped?.slug || raw) === slug;
}

function playerH2H(playerId, filters) {
  openStatsDb();
  startVenueBackfill();
  const me = readPlayer();
  const groups = playerAltIndex();
  const primaryId = groups.resolve(playerId);
  const ids = [primaryId, ...(groups.altsByPrimary.get(primaryId) || [])];
  const opp = getPlayer(primaryId) || getPlayer(playerId);
  const raw = filterSets(listSetsVsPlayers(ids), filters);
  if (!opp && !raw.length) return null;

  const meTag = me?.gamerTag || "";
  const oppTag = opp?.gamer_tag || "";
  const matches = raw.map((row) => toMatch({ ...row, gamer_tag: oppTag, prefix: opp?.prefix, user_slug: opp?.user_slug }, meTag, oppTag));
  const opponent = {
    id: String(opp?.id || playerId),
    gamerTag: String(opp?.gamer_tag || ""),
    prefix: String(opp?.prefix || ""),
    userSlug: String(opp?.user_slug || ""),
    name: displayTag(opp) || String(opp?.gamer_tag || playerId),
    pinned: Number(opp?.pinned_at) > 0,
    character: mostUsedCharacter(matches.map((row) => row.oppCharacter || {})),
  };

  return {
    player: me,
    meCharacter: mostUsedCharacter(matches.map((row) => row.meCharacter || {})),
    opponent,
    ...tallyMatches(matches),
    matches,
  };
}

function characterH2H(slug, filters) {
  openStatsDb();
  startVenueBackfill();
  const me = readPlayer();
  const key = String(slug || "");
  const mapped = key === "unknown" ? { slug: "unknown", name: "Unknown" } : characterFromSlug(key);
  const character = mapped || { slug: key, name: key };
  const meTag = me?.gamerTag || "";
  const matches = filterSets(listSetsWithOpponents(), filters)
    .filter((row) => setMatchesCharacter(row, character.slug))
    .map((row) => toMatch(row, meTag, row.gamer_tag));
  const opponents = new Set(matches.map((row) => row.opponent?.id).filter(Boolean));

  return {
    player: me,
    meCharacter: mostUsedCharacter(matches.map((row) => row.meCharacter || {})),
    character,
    opponents: opponents.size,
    ...tallyMatches(matches),
    matches,
  };
}

function activityResults(filters) {
  openStatsDb();
  startVenueBackfill();
  seedSchedulePlacements();
  const me = readPlayer();
  const groups = playerAltIndex();
  const known = new Map();
  for (const row of listPlayers()) {
    known.set(String(row.id), {
      gamerTag: String(row.gamer_tag || ""),
      prefix: String(row.prefix || ""),
    });
  }
  const sets = filterSets(listActivitySets(), filters);
  const activity = buildActivity(sets, {
    meTag: me?.gamerTag || "",
    resolveId: (id) => groups.resolve(id),
    labelOf: (id) => {
      const meta = known.get(id);
      return meta ? displayTag(meta) || meta.gamerTag || "" : "";
    },
  });
  const snap = getSyncSnapshot();
  return {
    ...activity,
    placementSync: startPlacementSync({ busy: snap.status === "running" }),
    sync: snap,
  };
}

export function handleStatsRequest(req, url, json, readJsonBody) {
  const route = url.pathname.replace(/\/+$/, "") || "/";
  const filters = parseStatsFilters(url.searchParams);

  if (req.method === "GET" && route === "/api/stats/tournament-sets") {
    const id = String(url.searchParams.get("id") || "").trim();
    const slug = String(url.searchParams.get("slug") || "").trim();
    const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
    if (!id && !slug) {
      json(400, { error: "id or slug is required" });
      return true;
    }
    tournamentSets(id, slug, { refresh })
      .then((payload) => json(200, payload))
      .catch((err) => json(err.status || 500, { error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (req.method === "GET" && route === "/api/stats/results") {
    try {
      json(200, activityResults(filters));
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (req.method === "GET" && route === "/api/stats/character-winrates") {
    try {
      json(200, characterWinrates(filters));
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (req.method === "GET" && route === "/api/stats/player-winrates") {
    try {
      json(200, playerWinrates(filters));
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const charH2h = /^\/api\/stats\/characters\/([^/]+)$/.exec(route);
  if (charH2h && req.method === "GET") {
    try {
      json(200, characterH2H(decodeURIComponent(charH2h[1]), filters));
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const h2h = /^\/api\/stats\/players\/([^/]+)$/.exec(route);
  if (h2h && req.method === "GET") {
    try {
      const payload = playerH2H(decodeURIComponent(h2h[1]), filters);
      if (!payload) {
        json(404, { error: "player not found" });
        return true;
      }
      json(200, payload);
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const altLink = /^\/api\/stats\/players\/([^/]+)\/alts$/.exec(route);
  if (altLink && req.method === "PUT") {
    readJsonBody(req)
      .then((body) => {
        const result = linkPlayerAlt(decodeURIComponent(altLink[1]), body?.altId);
        if (!result.ok) {
          json(result.status || 400, { error: result.error || "could not merge alt" });
          return;
        }
        json(200, { ok: true, primaryId: result.primaryId, altId: String(body?.altId || "") });
      })
      .catch((err) => json(err.status || 400, { error: err.message || "invalid json" }));
    return true;
  }

  const altUnlink = /^\/api\/stats\/players\/([^/]+)\/alts\/([^/]+)$/.exec(route);
  if (altUnlink && req.method === "DELETE") {
    const ok = unlinkPlayerAlt(decodeURIComponent(altUnlink[1]), decodeURIComponent(altUnlink[2]));
    if (!ok) {
      json(404, { error: "alt link not found" });
      return true;
    }
    json(200, { ok: true });
    return true;
  }

  const charactersRoute = /^\/api\/stats\/players\/([^/]+)\/characters$/.exec(route);
  if (charactersRoute && req.method === "PUT") {
    readJsonBody(req)
      .then((body) => {
        const id = decodeURIComponent(charactersRoute[1]);
        if (!Array.isArray(body?.slugs)) {
          json(400, { error: "slugs must be a list" });
          return;
        }
        const characters = [];
        const seen = new Set();
        for (const raw of body.slugs) {
          const mapped = characterFromSlug(String(raw || "").trim());
          if (!mapped) {
            json(400, { error: "unknown character" });
            return;
          }
          if (seen.has(mapped.slug)) continue;
          seen.add(mapped.slug);
          characters.push({ slug: mapped.slug, name: mapped.name });
        }
        const ok = replacePlayerCharacters(id, characters);
        if (!ok) {
          json(404, { error: "player not found" });
          return;
        }
        json(200, { characters });
      })
      .catch((err) => json(err.status || 400, { error: err.message || "invalid json" }));
    return true;
  }

  const pin = /^\/api\/stats\/players\/([^/]+)\/pin$/.exec(route);
  if (pin && req.method === "PUT") {
    readJsonBody(req)
      .then((body) => {
        const id = decodeURIComponent(pin[1]);
        const ok = setPlayerPinned(id, Boolean(body?.pinned));
        if (!ok) {
          json(404, { error: "player not found" });
          return;
        }
        json(200, { ok: true, playerId: id, pinned: Boolean(body?.pinned) });
      })
      .catch((err) => json(err.status || 400, { error: err.message || "invalid json" }));
    return true;
  }

  if (req.method === "GET" && route === "/api/stats/practice-clocks") {
    json(200, readClocks());
    return true;
  }

  if (req.method === "PUT" && route === "/api/stats/practice-clocks") {
    readJsonBody(req)
      .then((body) => json(200, writeClocks(body)))
      .catch((err) => json(err.status || 400, { error: err.message || "invalid json" }));
    return true;
  }

  if (req.method === "GET" && route === "/api/stats/lab") {
    try {
      json(200, readLab());
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (req.method === "PUT" && route === "/api/stats/lab") {
    readJsonBody(req)
      .then((body) => json(200, writeLab(body)))
      .catch((err) => json(err.status || 400, { error: err.message || "invalid json" }));
    return true;
  }

  if (req.method === "GET" && route === "/api/stats/cache") {
    json(200, { cache: coverageSummary(), job: readJob(), sync: getSyncSnapshot() });
    return true;
  }

  if (req.method === "GET" && route === "/api/stats/sync") {
    json(200, getSyncSnapshot());
    return true;
  }

  if (req.method === "POST" && route === "/api/stats/sync") {
    const start = (body) => {
      if (body?.catchup) {
        json(202, ensureCatchup());
        return;
      }
      json(202, startSync({ refresh: Boolean(body?.refresh), deep: Boolean(body?.deep) }));
    };
    readJsonBody(req)
      .then(start)
      .catch((err) => json(err.status || 400, { error: err.message || "invalid json" }));
    return true;
  }

  return false;
}
