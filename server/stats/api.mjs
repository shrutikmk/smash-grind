import { characterFromSlug } from "./characters.mjs";
import {
  coverageSummary,
  getMeta,
  getPlayer,
  listPlayers,
  listSetsForWinrate,
  listSetsVsPlayer,
  listSetsWithOpponents,
  mostPlayedCharacters,
  openStatsDb,
  readJob,
  setPlayerPinned,
  statsSummary,
} from "./db.mjs";
import { readLab, writeLab } from "./lab.mjs";
import { getSyncSnapshot, startSync } from "./sync.mjs";

function readPlayer() {
  try {
    const raw = JSON.parse(getMeta("player") || "null");
    if (raw && typeof raw === "object") return raw;
  } catch {
    /* ignore */
  }
  return null;
}

function characterWinrates() {
  openStatsDb();
  const sets = listSetsForWinrate();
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
      unknownWins,
      unknownLosses,
      unknownSets,
    },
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

function mostUsedCharacter(slugsAndNames) {
  const counts = new Map();
  for (const row of slugsAndNames) {
    const raw = String(row.slug || "");
    if (!raw || raw === "unknown") continue;
    const mapped = characterFromSlug(raw);
    const slug = mapped?.slug || raw;
    const prev = counts.get(slug) || { slug, name: mapped?.name || row.name || slug, n: 0 };
    prev.n += 1;
    if (mapped?.name) prev.name = mapped.name;
    else if (row.name) prev.name = row.name;
    counts.set(slug, prev);
  }
  let best = null;
  for (const row of counts.values()) {
    if (!best || row.n > best.n) best = row;
  }
  if (!best) return null;
  return { slug: best.slug, name: best.name };
}

function playerWinrates() {
  openStatsDb();
  const me = readPlayer();
  const sets = listSetsForWinrate();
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
    });
  }

  for (const row of sets) {
    const id = String(row.opp_player_id || "");
    if (!id) continue;
    const meta = known.get(id) || { id, gamerTag: "", prefix: "", userSlug: "", pinnedAt: 0 };
    const prev = byId.get(id) || {
      ...meta,
      wins: 0,
      losses: 0,
      oppChars: [],
    };
    if (Number(row.me_won) === 1) prev.wins += 1;
    else prev.losses += 1;
    prev.oppChars.push({
      slug: row.opp_character_slug,
      name: row.opp_character_name,
    });
    byId.set(id, prev);
  }

  const rows = [...byId.values()].map((row) => {
    const setsN = row.wins + row.losses;
    const character = mostUsedCharacter(row.oppChars) || mains.get(row.id) || null;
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
    summary: statsSummary(),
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
    tournament: {
      name: String(row.tournament_name || ""),
      slug: String(row.tournament_slug || ""),
      startAt: Number(row.start_at) || 0,
      url: row.tournament_slug ? `https://www.start.gg/${row.tournament_slug}` : "",
    },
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

function playerH2H(playerId) {
  openStatsDb();
  const me = readPlayer();
  const opp = getPlayer(playerId);
  const raw = listSetsVsPlayer(playerId);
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

function characterH2H(slug) {
  openStatsDb();
  const me = readPlayer();
  const key = String(slug || "");
  const mapped = key === "unknown" ? { slug: "unknown", name: "Unknown" } : characterFromSlug(key);
  const character = mapped || { slug: key, name: key };
  const meTag = me?.gamerTag || "";
  const matches = listSetsWithOpponents()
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

export function handleStatsRequest(req, url, json, readJsonBody) {
  const route = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "GET" && route === "/api/stats/character-winrates") {
    try {
      json(200, characterWinrates());
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (req.method === "GET" && route === "/api/stats/player-winrates") {
    try {
      json(200, playerWinrates());
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const charH2h = /^\/api\/stats\/characters\/([^/]+)$/.exec(route);
  if (charH2h && req.method === "GET") {
    try {
      json(200, characterH2H(decodeURIComponent(charH2h[1])));
    } catch (err) {
      json(500, { error: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  const h2h = /^\/api\/stats\/players\/([^/]+)$/.exec(route);
  if (h2h && req.method === "GET") {
    try {
      const payload = playerH2H(decodeURIComponent(h2h[1]));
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
    const start = (body) =>
      json(202, startSync({ refresh: Boolean(body?.refresh), deep: Boolean(body?.deep) }));
    readJsonBody(req)
      .then(start)
      .catch((err) => json(err.status || 400, { error: err.message || "invalid json" }));
    return true;
  }

  return false;
}
