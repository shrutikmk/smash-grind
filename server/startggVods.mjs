// Player VODs the Supermajor way: start.gg sets that already have vodUrl.
// Supermajor's Vods tab is `matches.filter(m => m.vod_url)` on start.gg set data
// (characters, round, tags). Their app DB is private; this uses the public API.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./localstore.mjs";
import { foldSearch, kanaToRomaji, searchKeys, textMatchesQuery } from "./romaji.mjs";
import { gql, StartggError } from "./startgg.mjs";

const ULTIMATE_ID = "1386";
const CACHE_MS = 6 * 60 * 60 * 1000;
const PLAYER_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const CACHE_DIR = path.join(DATA_DIR, "catalog", "startgg");
const SEED_TOURNAMENTS = ["スマバト", "篝火", "Cafeteria", "Umebura", "Genesis"];

const inflight = new Map();

function once(key, fn) {
  const existing = inflight.get(key);
  if (existing) return existing;
  const pending = Promise.resolve()
    .then(fn)
    .finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

function fold(value) {
  return foldSearch(kanaToRomaji(value)).replace(/[^a-z0-9]+/g, "");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonFile(file, payload) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload)}\n`);
  fs.renameSync(tmp, file);
}

function asciiSearchTerms(query) {
  const seen = new Set();
  const out = [];
  for (const key of searchKeys(query)) {
    const ascii = key.replace(/[^a-z0-9]+/g, "");
    if (ascii.length < 2 || seen.has(ascii)) continue;
    seen.add(ascii);
    out.push(ascii);
  }
  const raw = String(query || "").trim();
  if (/^[\x00-\x7F]+$/.test(raw) && raw.length >= 2 && !seen.has(raw.toLowerCase())) {
    out.unshift(raw);
  }
  return out.slice(0, 3);
}

function youtubeIdFromUrl(url) {
  const match = String(url || "").match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/i,
  );
  return match?.[1] || "";
}

function youtubeUrl(id) {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
}

function youtubeThumb(id) {
  return `https://i.ytimg.com/vi/${encodeURIComponent(id)}/mqdefault.jpg`;
}

function youtubeEmbed(id) {
  return `https://www.youtube.com/embed/${encodeURIComponent(id)}?rel=0&modestbranding=1&playsinline=1`;
}

function displayTag(player) {
  const tag = String(player?.gamerTag || "").trim();
  const prefix = String(player?.prefix || "").trim();
  if (prefix && tag) return `${prefix} | ${tag}`;
  return tag;
}

function playerCacheFile(query) {
  return path.join(CACHE_DIR, "players", `${fold(query) || "q"}.json`);
}

function vodsCacheFile(playerId) {
  return path.join(CACHE_DIR, "vods", `${playerId}.json`);
}

function scorePlayerHit(player, query) {
  const tag = String(player?.gamerTag || "");
  if (fold(tag) === fold(query)) return 3;
  if (textMatchesQuery(tag, query)) return 2;
  if (textMatchesQuery(displayTag(player), query)) return 1;
  return 0;
}

async function newestTournamentSlug(name) {
  const data = await gql(
    `query T($name: String!) {
      tournaments(query: { perPage: 3, filter: { name: $name, videogameIds: [1386], past: true } }) {
        nodes { slug name startAt }
      }
    }`,
    { name },
  );
  const nodes = data?.tournaments?.nodes || [];
  return nodes[0]?.slug || "";
}

async function findPlayerInTournament(slug, term) {
  if (!slug || !term) return null;
  const data = await gql(
    `query E($slug: String!) {
      tournament(slug: $slug) {
        events {
          id
          videogame { id }
        }
      }
    }`,
    { slug },
  );
  const event = (data?.tournament?.events || []).find(
    (row) => String(row?.videogame?.id) === ULTIMATE_ID,
  );
  if (!event?.id) return null;
  const found = await gql(
    `query N($id: ID!, $name: String!) {
      event(id: $id) {
        entrants(query: { perPage: 8, filter: { name: $name } }) {
          nodes {
            name
            participants { player { id gamerTag prefix } }
          }
        }
      }
    }`,
    { id: event.id, name: term },
  );
  let best = null;
  let bestScore = 0;
  for (const entrant of found?.event?.entrants?.nodes || []) {
    for (const part of entrant.participants || []) {
      const player = part?.player;
      const id = Number(player?.id);
      if (!id) continue;
      const score = scorePlayerHit(player, term);
      if (score > bestScore) {
        bestScore = score;
        best = { id, gamerTag: String(player.gamerTag || "").trim(), prefix: String(player.prefix || "").trim() };
      }
    }
  }
  return bestScore > 0 ? best : null;
}

async function resolvePlayer(query, { refresh = false } = {}) {
  const q = String(query || "").trim();
  if (q.length < 2) return null;
  const file = playerCacheFile(q);
  const cached = readJsonFile(file);
  if (!refresh && cached?.at && Date.now() - cached.at < PLAYER_CACHE_MS && cached.player?.id) {
    return cached.player;
  }
  const terms = asciiSearchTerms(q);
  if (!terms.length) return null;
  const slugs = (
    await Promise.all(
      SEED_TOURNAMENTS.map((name) => newestTournamentSlug(name).catch(() => "")),
    )
  ).filter(Boolean);
  for (const term of terms) {
    const hits = await Promise.all(
      slugs.map((slug) => findPlayerInTournament(slug, term).catch(() => null)),
    );
    const ranked = hits.filter(Boolean).sort((a, b) => scorePlayerHit(b, q) - scorePlayerHit(a, q));
    if (ranked[0]) {
      writeJsonFile(file, { at: Date.now(), player: ranked[0] });
      return ranked[0];
    }
  }
  return cached?.player || null;
}

function charsForEntrant(games, entrantName) {
  const names = new Set();
  for (const game of games || []) {
    for (const sel of game.selections || []) {
      const who = String(sel.entrant?.name || "");
      if (who !== entrantName && !textMatchesQuery(who, entrantName)) continue;
      const name = String(sel.character?.name || "").trim();
      if (name) names.add(name);
    }
  }
  return [...names].map((name) => ({ id: fold(name), name }));
}

function mapSet(raw, player) {
  const youtubeId = youtubeIdFromUrl(raw?.vodUrl);
  if (!youtubeId) return null;
  if (String(raw?.event?.videogame?.id) !== ULTIMATE_ID) return null;
  const slots = (raw.slots || [])
    .map((slot) => String(slot?.entrant?.name || "").trim())
    .filter(Boolean);
  if (slots.length < 2) return null;
  const involved = slots.some((name) => textMatchesQuery(name, player.gamerTag) || textMatchesQuery(name, displayTag(player)));
  if (!involved) return null;
  const completedAt = Number(raw.completedAt);
  const uploadedAt = Number.isFinite(completedAt) && completedAt > 0 ? completedAt * 1000 : 0;
  const tournament = String(raw.event?.tournament?.name || "").trim();
  const round = String(raw.fullRoundText || "").trim();
  const players = slots.map((name) => ({
    id: textMatchesQuery(name, player.gamerTag) ? Number(player.id) : 0,
    name,
    characters: charsForEntrant(raw.games, name),
  }));
  const matchup = players.map((row) => row.name).join(" vs ");
  const titleParts = [tournament, round].filter(Boolean);
  return {
    id: youtubeId,
    url: youtubeUrl(youtubeId),
    thumbnail: youtubeThumb(youtubeId),
    embedUrl: youtubeEmbed(youtubeId),
    platform: "youtube",
    title: titleParts.length ? `${titleParts.join(" · ")} — ${matchup}` : matchup,
    tournament,
    round,
    uploadedAt,
    source: "startgg",
    channel: { id: "", name: "start.gg" },
    players,
  };
}

function characterFolds(character) {
  return new Set(
    [fold(character?.name), fold(character?.slug), ...(character?.aliases || []).map(fold)].filter(Boolean),
  );
}

function playerUsedCharacter(vod, playerId, character) {
  const want = characterFolds(character);
  if (!want.size) return true;
  return vod.players.some(
    (row) => row.id === playerId && row.characters.some((ch) => want.has(fold(ch.name))),
  );
}

function isMatchup(vod, main, vs) {
  const mainWant = characterFolds(main);
  const vsWant = characterFolds(vs);
  if (!mainWant.size || !vsWant.size) return false;
  const sides = vod.players.map((row) => new Set(row.characters.map((ch) => fold(ch.name))));
  if (sides.length < 2) return false;
  const aHasMain = [...sides[0]].some((name) => mainWant.has(name));
  const bHasMain = [...sides[1]].some((name) => mainWant.has(name));
  const aHasVs = [...sides[0]].some((name) => vsWant.has(name));
  const bHasVs = [...sides[1]].some((name) => vsWant.has(name));
  return (aHasMain && bHasVs) || (bHasMain && aHasVs);
}

const SETS_QUERY = `
query S($id: ID!, $page: Int!) {
  player(id: $id) {
    sets(page: $page, perPage: 12, filters: { hideEmpty: true, hasVod: true }) {
      pageInfo { total totalPages }
      nodes {
        id
        completedAt
        fullRoundText
        vodUrl
        event {
          videogame { id }
          tournament { name }
        }
        slots { entrant { name } }
        games {
          selections {
            character { name }
            entrant { name }
          }
        }
      }
    }
  }
}
`;

const SETS_LIGHT = `
query S($id: ID!, $page: Int!) {
  player(id: $id) {
    sets(page: $page, perPage: 25, filters: { hideEmpty: true, hasVod: true }) {
      pageInfo { total totalPages }
      nodes {
        id
        completedAt
        fullRoundText
        vodUrl
        event {
          videogame { id }
          tournament { name }
        }
        slots { entrant { name } }
      }
    }
  }
}
`;

async function loadRawVods(playerId, { refresh = false } = {}) {
  const id = String(playerId);
  const file = vodsCacheFile(id);
  return once(`startgg-vods:${id}`, async () => {
    const cached = readJsonFile(file);
    if (!refresh && cached?.at && Date.now() - cached.at < CACHE_MS && Array.isArray(cached.nodes)) {
      return cached.nodes;
    }
    let query = SETS_QUERY;
    let first;
    try {
      first = await gql(query, { id, page: 1 });
    } catch (err) {
      if (!String(err?.message || "").includes("complexity")) throw err;
      query = SETS_LIGHT;
      first = await gql(query, { id, page: 1 });
    }
    const info = first?.player?.sets?.pageInfo || {};
    const nodes = [...(first?.player?.sets?.nodes || [])];
    const pages = Math.min(Number(info.totalPages) || 1, 12);
    for (let page = 2; page <= pages; page += 1) {
      await sleep(180);
      const next = await gql(query, { id, page });
      nodes.push(...(next?.player?.sets?.nodes || []));
    }
    writeJsonFile(file, { at: Date.now(), nodes });
    return nodes;
  });
}

export async function fetchStartggPlayerVods({ query, main, vs, refresh = false } = {}) {
  const q = String(query || "").trim();
  if (q.length < 2) return [];
  try {
    const player = await resolvePlayer(q, { refresh });
    if (!player?.id) return [];
    const nodes = await loadRawVods(player.id, { refresh });
    const items = nodes.map((row) => mapSet(row, player)).filter(Boolean);
    const withMain = items.filter((vod) => {
      const used = playerUsedCharacter(vod, player.id, main);
      const anyChars = vod.players.some((row) => row.characters.length);
      return !anyChars || used;
    });
    withMain.sort((a, b) => {
      const am = isMatchup(a, main, vs) ? 1 : 0;
      const bm = isMatchup(b, main, vs) ? 1 : 0;
      if (am !== bm) return bm - am;
      return b.uploadedAt - a.uploadedAt;
    });
    return withMain;
  } catch (err) {
    if (err instanceof StartggError) return [];
    return [];
  }
}
