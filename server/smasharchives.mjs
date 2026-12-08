// Smasharchives matchup VOD proxy.
// Supermajor.gg's Vods tab is start.gg sets with vodUrl (private app DB).
// We pull the same links via the public start.gg API (see startggVods.mjs).
// Smasharchives is a REST index of YouTube VODs by matchup/player, frozen
// around Oct 2023: https://api.smasharchives.com
//
// Their crawls run once a day and they ask clients not to re-hit the same
// endpoint within 24h, so we cache characters + full matchup lists on disk.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./localstore.mjs";
import { foldSearch, kanaToRomaji } from "./romaji.mjs";
import { fetchStartggPlayerVods } from "./startggVods.mjs";
import { queryVariants, searchMatchupVods } from "./youtubeSearch.mjs";

const API = "https://api.smasharchives.com";
const CACHE_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 10;
const MAX_PAGES = 40;
const CACHE_DIR = path.join(DATA_DIR, "catalog");
const CHAR_FILE = path.join(CACHE_DIR, "characters.json");

const inflight = new Map();

export class CatalogError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "CatalogError";
    this.status = status;
  }
}

function fold(value) {
  return foldSearch(kanaToRomaji(value)).replace(/[^a-z0-9]+/g, "");
}

function slugKey(slug) {
  return fold(String(slug || "").replace(/-/g, " "));
}

function ensureCacheDir() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonFile(file, payload) {
  ensureCacheDir();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload)}\n`);
  fs.renameSync(tmp, file);
}

function once(key, fn) {
  const existing = inflight.get(key);
  if (existing) return existing;
  const pending = Promise.resolve()
    .then(fn)
    .finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchDetail(err) {
  const cause = err?.cause;
  const parts = [err?.message || String(err)];
  if (cause?.code) parts.push(cause.code);
  if (cause?.hostname) parts.push(cause.hostname);
  else if (cause?.message && cause.message !== err?.message) parts.push(cause.message);
  return parts.join(" — ");
}

function freshCache(cached, refresh) {
  return Boolean(
    !refresh && cached?.at && Date.now() - cached.at < CACHE_MS && Array.isArray(cached.items),
  );
}

async function apiGet(pathname) {
  let response;
  try {
    response = await fetch(`${API}${pathname}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new CatalogError(`Smasharchives request failed: ${fetchDetail(err)}`);
  }
  if (!response.ok) {
    throw new CatalogError(`Smasharchives returned ${response.status}`, response.status === 404 ? 404 : 502);
  }
  try {
    return await response.json();
  } catch {
    throw new CatalogError("Smasharchives returned invalid JSON");
  }
}

function mapCharacter(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  const name = String(raw.name ?? "").trim();
  if (!id || !name) return null;
  return { id, name, aliases: String(raw.aliases ?? "") };
}

function characterForSlug(characters, slug) {
  const want = slugKey(slug);
  if (!want) return null;
  return (
    characters.find((row) => fold(row.name) === want) ||
    characters.find((row) =>
      String(row.aliases || "")
        .split(",")
        .some((alias) => fold(alias) === want),
    ) ||
    null
  );
}

const SLUG_EXPAND = {
  samus: { keys: ["samus", "dark-samus"], name: "Samus" },
  pit: { keys: ["pit", "dark-pit"], name: "Pit" },
  peach: { keys: ["peach", "daisy"], name: "Peach" },
  belmonts: { keys: ["simon", "richter"], name: "Belmonts" },
};

function expandSlug(slug) {
  return SLUG_EXPAND[slug]?.keys || [slug];
}

function charactersForSlug(characters, slug) {
  const found = [];
  const seen = new Set();
  for (const key of expandSlug(slug)) {
    const row = characterForSlug(characters, key);
    if (row && !seen.has(row.id)) {
      seen.add(row.id);
      found.push(row);
    }
  }
  return found;
}

function combinedRef(rows, slug) {
  const meta = SLUG_EXPAND[slug];
  if (!meta) return characterRef(rows[0], slug);
  const aliases = [...new Set(rows.map((row) => row.name).filter(Boolean))];
  return {
    slug,
    id: rows[0].id,
    name: meta.name,
    aliases,
    queryNames: aliases,
  };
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

function mapSide(player, characters) {
  const list = Array.isArray(characters) ? characters : [];
  return {
    id: player && player.id != null ? Number(player.id) : 0,
    name: String(player?.name || "").trim() || "Unknown",
    characters: list
      .map((row) => ({ id: String(row?.id ?? ""), name: String(row?.name ?? "").trim() }))
      .filter((row) => row.id && row.name),
  };
}

function mapVod(raw) {
  const id = String(raw?.id || "").trim();
  if (!id) return null;
  const uploadedAt = Date.parse(raw.uploadDate);
  const round = String(raw.round || "").trim();
  const tournament = String(raw.tournament || "").trim();
  const left = mapSide(raw.player1, raw.player1characters);
  const right = mapSide(raw.player2, raw.player2characters);
  const titleParts = [tournament, round].filter(Boolean);
  const matchup = `${left.name} vs ${right.name}`;
  return {
    id,
    url: youtubeUrl(id),
    thumbnail: youtubeThumb(id),
    embedUrl: youtubeEmbed(id),
    platform: "youtube",
    title: titleParts.length ? `${titleParts.join(" · ")} — ${matchup}` : matchup,
    tournament,
    round,
    uploadedAt: Number.isFinite(uploadedAt) ? uploadedAt : 0,
    source: "smasharchives",
    channel: {
      id: String(raw.channel?.id || ""),
      name: String(raw.channel?.name || ""),
    },
    players: [left, right],
  };
}

function playerIndex(items) {
  const byId = new Map();
  for (const vod of items) {
    for (const player of vod.players) {
      if (!player.id && !player.name) continue;
      const key = player.id || fold(player.name);
      const existing = byId.get(key);
      if (existing) {
        existing.count += 1;
        continue;
      }
      byId.set(key, { id: player.id, name: player.name, count: 1 });
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}

async function loadCharacters({ refresh = false } = {}) {
  return once("characters", async () => {
    const cached = readJsonFile(CHAR_FILE);
    if (freshCache(cached, refresh)) return cached.items;
    try {
      const raw = await apiGet("/character");
      const items = (Array.isArray(raw) ? raw : []).map(mapCharacter).filter(Boolean);
      if (items.length === 0) {
        throw new CatalogError("Smasharchives returned no characters");
      }
      writeJsonFile(CHAR_FILE, { at: Date.now(), items });
      return items;
    } catch (err) {
      if (Array.isArray(cached?.items) && cached.items.length) {
        console.warn(`[catalog] using stale character cache: ${err.message || err}`);
        return cached.items;
      }
      throw err;
    }
  });
}

function characterRef(row, slug) {
  return {
    slug,
    id: row.id,
    name: row.name,
    aliases: String(row.aliases || "")
      .split(",")
      .map((alias) => alias.trim())
      .filter(Boolean),
  };
}

function matchupFile(id1, id2) {
  return path.join(CACHE_DIR, "matchups", `${id1}--${id2}.json`);
}

function playerFile(id) {
  return path.join(CACHE_DIR, "players", `${id}.json`);
}

function playerSearchFile(name) {
  const key = fold(name) || "q";
  return path.join(CACHE_DIR, "player-search", `${key}.json`);
}

async function loadRawPlayerVods(playerId, { refresh = false } = {}) {
  const id = String(playerId || "").trim();
  if (!id) return { at: Date.now(), total: 0, items: [] };
  const key = `player:${id}`;
  return once(key, async () => {
    const file = playerFile(id);
    const cached = readJsonFile(file);
    if (freshCache(cached, refresh)) return cached;
    try {
      const first = await apiGet(`/vod/player?playerId=${encodeURIComponent(id)}&page=1`);
      const total = Number(first?.count) || 0;
      const items = Array.isArray(first?.items) ? [...first.items] : [];
      const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / PAGE_SIZE)));
      for (let page = 2; page <= pages; page += 1) {
        await sleep(120);
        const next = await apiGet(`/vod/player?playerId=${encodeURIComponent(id)}&page=${page}`);
        if (Array.isArray(next?.items)) items.push(...next.items);
      }
      const payload = { at: Date.now(), total, items };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeJsonFile(file, payload);
      return payload;
    } catch (err) {
      if (Array.isArray(cached?.items)) {
        console.warn(`[catalog] using stale player cache ${id}: ${err.message || err}`);
        return cached;
      }
      throw err;
    }
  });
}

async function searchArchivePlayers(query, { refresh = false } = {}) {
  const variants = queryVariants(query).filter((value) => /^[\x00-\x7F]+$/.test(value) && value.length >= 2);
  const names = variants.length ? variants.slice(0, 2) : [String(query || "").trim()].filter(Boolean);
  const found = [];
  const seen = new Set();
  for (const name of names) {
    const file = playerSearchFile(name);
    const cached = readJsonFile(file);
    let rows;
    if (!refresh && cached?.at && Date.now() - cached.at < CACHE_MS && Array.isArray(cached.items)) {
      rows = cached.items;
    } else {
      try {
        const raw = await apiGet(`/player/search?name=${encodeURIComponent(name)}`);
        rows = Array.isArray(raw) ? raw : [];
        fs.mkdirSync(path.dirname(file), { recursive: true });
        writeJsonFile(file, { at: Date.now(), items: rows });
      } catch {
        rows = [];
      }
    }
    for (const row of rows) {
      const id = Number(row?.id);
      const playerName = String(row?.name || "").trim();
      if (!id || !playerName || seen.has(id)) continue;
      seen.add(id);
      found.push({ id, name: playerName });
    }
  }
  return found;
}

function vodHasCharacter(vod, character) {
  const want = new Set([fold(character.name), fold(character.slug), ...(character.aliases || []).map(fold)].filter(Boolean));
  return vod.players.some((player) =>
    player.characters.some((row) => want.has(fold(row.name)) || want.has(fold(row.id))),
  );
}

function mergeVods(groups) {
  const seen = new Set();
  const items = [];
  for (const group of groups) {
    for (const vod of group || []) {
      if (!vod?.id || seen.has(vod.id)) continue;
      seen.add(vod.id);
      items.push(vod);
    }
  }
  items.sort((a, b) => b.uploadedAt - a.uploadedAt);
  return items;
}

function unifyPlayerIds(items) {
  const byName = new Map();
  for (const vod of items) {
    for (const player of vod.players) {
      const key = fold(player.name);
      if (!key) continue;
      if (player.id && player.id < 10_000_000) {
        if (!byName.has(key)) byName.set(key, player.id);
      }
    }
  }
  for (const vod of items) {
    for (const player of vod.players) {
      const key = fold(player.name);
      const canonical = key ? byName.get(key) : null;
      if (canonical) player.id = canonical;
    }
  }
}

async function loadRawMatchup(id1, id2, { refresh = false } = {}) {
  const key = `matchup:${id1}:${id2}`;
  return once(key, async () => {
    const file = matchupFile(id1, id2);
    const cached = readJsonFile(file);
    if (freshCache(cached, refresh)) return cached;
    try {
      const first = await apiGet(
        `/vod/character?character1=${encodeURIComponent(id1)}&character2=${encodeURIComponent(id2)}&page=1`,
      );
      const total = Number(first?.count) || 0;
      const items = Array.isArray(first?.items) ? [...first.items] : [];
      const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / PAGE_SIZE)));
      for (let page = 2; page <= pages; page += 1) {
        await sleep(120);
        const next = await apiGet(
          `/vod/character?character1=${encodeURIComponent(id1)}&character2=${encodeURIComponent(id2)}&page=${page}`,
        );
        if (Array.isArray(next?.items)) items.push(...next.items);
      }
      const payload = { at: Date.now(), total, items };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeJsonFile(file, payload);
      return payload;
    } catch (err) {
      if (Array.isArray(cached?.items)) {
        console.warn(`[catalog] using stale matchup cache ${id1}--${id2}: ${err.message || err}`);
        return cached;
      }
      console.warn(`[catalog] smasharchives matchup ${id1}--${id2} unavailable: ${err.message || err}`);
      return { at: 0, total: 0, items: [] };
    }
  });
}

export async function fetchMatchup({ main, vs, query = "", refresh = false } = {}) {
  const mainSlug = String(main || "").trim().toLowerCase();
  const vsSlug = String(vs || "").trim().toLowerCase();
  const q = String(query || "").trim().slice(0, 80);
  if (!mainSlug || !vsSlug) {
    throw new CatalogError("main and vs fighter slugs are required", 400);
  }

  const characters = await loadCharacters({ refresh });
  const mainRows = charactersForSlug(characters, mainSlug);
  const vsRows = charactersForSlug(characters, vsSlug);
  if (!mainRows.length) {
    throw new CatalogError(`Unknown main fighter: ${mainSlug}`, 404);
  }
  if (!vsRows.length) {
    throw new CatalogError(`Unknown opponent fighter: ${vsSlug}`, 404);
  }

  const mainRef = combinedRef(mainRows, mainSlug);
  const vsRef = combinedRef(vsRows, vsSlug);

  const [rawList, youtube, startgg, playerPages] = await Promise.all([
    Promise.all(mainRows.flatMap((mainRow) => vsRows.map((vsRow) => loadRawMatchup(mainRow.id, vsRow.id, { refresh })))),
    searchMatchupVods({ main: mainRef, vs: vsRef, query: q }).catch(() => []),
    q.length >= 2
      ? fetchStartggPlayerVods({ query: q, main: mainRef, vs: vsRef, refresh }).catch(() => [])
      : Promise.resolve([]),
    q.length >= 2
      ? searchArchivePlayers(q, { refresh }).then(async (players) => {
          const top = players.slice(0, 5);
          return Promise.all(top.map((player) => loadRawPlayerVods(player.id, { refresh }).catch(() => null)));
        })
      : Promise.resolve([]),
  ]);

  const archiveMatchup = rawList.flatMap((raw) => raw.items.map(mapVod).filter(Boolean));
  const playerVods = [];
  for (const page of playerPages || []) {
    for (const row of page?.items || []) {
      const vod = mapVod(row);
      if (vod && vodHasCharacter(vod, mainRef)) playerVods.push(vod);
    }
  }
  const items = mergeVods([startgg, youtube, archiveMatchup, playerVods]);
  unifyPlayerIds(items);

  const youtubeCount = items.filter((vod) => vod.source === "youtube").length;
  const startggCount = items.filter((vod) => vod.source === "startgg").length;
  const archiveCount = rawList.reduce((sum, raw) => sum + (Number(raw.total) || 0), 0) || archiveMatchup.length;
  const newestUpload = items[0]?.uploadedAt || null;
  const sources = [];
  if (startggCount) sources.push("startgg");
  if (youtubeCount) sources.push("youtube");
  sources.push("smasharchives");

  return {
    source: sources.join("+"),
    main: { slug: mainSlug, id: mainRef.id, name: mainRef.name },
    vs: { slug: vsSlug, id: vsRef.id, name: vsRef.name },
    query: q,
    total: items.length,
    archiveTotal: archiveCount,
    youtubeTotal: youtubeCount,
    startggTotal: startggCount,
    newestUpload,
    players: playerIndex(items),
    items,
  };
}
