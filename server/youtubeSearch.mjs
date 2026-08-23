// YouTube search for Smash VODs newer than Smasharchives (stuck in Oct 2023).
// Uses InnerTube with the same cookies.txt the VOD downloader already keeps.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR } from "./localstore.mjs";
import { japaneseNamesForSlug } from "./fighterJa.mjs";
import { foldSearch, hiraToKata, kanaToRomaji, romajiToHiragana, textMatchesQuery } from "./romaji.mjs";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEARCH_URL = "https://www.youtube.com/youtubei/v1/search?prettyPrint=false";
const CLIENT_VERSION = "2.20260101.00.00";
const CACHE_MS = 6 * 60 * 60 * 1000;
const CACHE_DIR = path.join(DATA_DIR, "catalog", "youtube");
const COOKIE_NAME = "www.youtube.com_cookies.txt";

const VS_RE = /\s*(?:vs\.?|versus|ｖｓ|対)\s*/i;
const PAREN_VS =
  /(.+?)\s*[(\uFF08]([^)\uFF09]+)[)\uFF09]\s*(?:vs\.?|versus|ｖｓ|対)\s*(.+?)\s*[(\uFF08]([^)\uFF09]+)[)\uFF09]/i;
const JUNK =
  /\bamiibo\b|\bcpu\b|request\s*#|soundtrack|music\s+video|combo\s+guide|tier\s+list|ハイライト|highlights?/i;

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

function cookieSearchDirs() {
  const dirs = [path.join(DATA_DIR, "cookies")];
  const sibling = path.resolve(PROJECT_ROOT, "..", "video-scraper");
  dirs.push(sibling);
  return dirs;
}

function cookieFile() {
  const explicit = process.env.YOUTUBE_COOKIES_FILE;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const found = [];
  for (const dir of cookieSearchDirs()) {
    const candidate = path.join(dir, COOKIE_NAME);
    if (fs.existsSync(candidate)) found.push(candidate);
  }
  if (!found.length) return null;
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

function cookieHeader(file) {
  if (!file) return "";
  const parts = [];
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const cols = line.split("\t");
    if (cols.length < 7) continue;
    const domain = (cols[0] || "").replace(/^\./, "").toLowerCase();
    if (!domain.includes("youtube") && !domain.includes("google")) continue;
    parts.push(`${cols[5]}=${cols[6]}`);
  }
  return parts.join("; ");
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

function walkVideoRenderers(node, out) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) walkVideoRenderers(item, out);
    return;
  }
  if (typeof node !== "object") return;
  if (node.videoRenderer) {
    const vr = node.videoRenderer;
    const title =
      vr.title?.runs?.[0]?.text || vr.title?.simpleText || vr.headline?.simpleText || "";
    out.push({
      id: String(vr.videoId || "").trim(),
      title: String(title).trim(),
      published: String(vr.publishedTimeText?.simpleText || "").trim(),
    });
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") walkVideoRenderers(value, out);
  }
}

function relativeToMs(text) {
  const raw = String(text || "").trim();
  if (!raw) return 0;
  const now = Date.now();
  const en = raw.match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i);
  if (en) {
    const n = Number(en[1]);
    const unit = en[2].toLowerCase();
    const ms = {
      second: 1000,
      minute: 60_000,
      hour: 3_600_000,
      day: 86_400_000,
      week: 7 * 86_400_000,
      month: 30 * 86_400_000,
      year: 365 * 86_400_000,
    }[unit];
    return ms ? now - n * ms : 0;
  }
  const ja = raw.match(/(\d+)\s*(年|ヶ月|か月|カ月|週間|週|日|時間|分)前/);
  if (ja) {
    const n = Number(ja[1]);
    const unit = ja[2];
    const table = {
      年: 365 * 86_400_000,
      ヶ月: 30 * 86_400_000,
      か月: 30 * 86_400_000,
      カ月: 30 * 86_400_000,
      週間: 7 * 86_400_000,
      週: 7 * 86_400_000,
      日: 86_400_000,
      時間: 3_600_000,
      分: 60_000,
    };
    return table[unit] ? now - n * table[unit] : 0;
  }
  return 0;
}

async function innertubeSearch(query) {
  const body = {
    context: {
      client: {
        clientName: "WEB",
        clientVersion: CLIENT_VERSION,
        hl: "en",
        gl: "US",
      },
    },
    query,
  };
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  };
  const cookie = cookieHeader(cookieFile());
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(SEARCH_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(18_000),
  });
  if (!response.ok) {
    throw new Error(`YouTube search returned ${response.status}`);
  }
  const data = await response.json();
  const found = [];
  walkVideoRenderers(data, found);
  const seen = new Set();
  return found.filter((row) => {
    if (!row.id || seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

function cacheKey(query) {
  return crypto.createHash("sha1").update(query).digest("hex").slice(0, 20);
}

async function searchYoutube(query) {
  const q = String(query || "").trim();
  if (!q) return [];
  const file = path.join(CACHE_DIR, `${cacheKey(q)}.json`);
  return once(`yt:${q}`, async () => {
    const cached = readJsonFile(file);
    if (cached?.at && Date.now() - cached.at < CACHE_MS && Array.isArray(cached.items)) {
      return cached.items;
    }
    const items = await innertubeSearch(q);
    writeJsonFile(file, { at: Date.now(), query: q, items });
    return items;
  });
}

function foldName(value) {
  return foldSearch(kanaToRomaji(value));
}

function stripSponsor(name) {
  return String(name || "")
    .replace(/^.*?\s*[|｜]\s*/, "")
    .replace(/^\[[^\]]+\]\s*/, "")
    .replace(/^.*?\]\s*/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function splitChars(raw) {
  return String(raw || "")
    .split(/[,/&＋+、]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function searchLabels(character) {
  const extra = Array.isArray(character?.queryNames) ? character.queryNames : [];
  if (extra.length) return extra.filter((name) => String(name || "").trim().length >= 3);
  return [character.name].filter((name) => String(name || "").trim().length >= 2);
}

function characterTokens(character, { short = false } = {}) {
  const names = [character.name, ...(japaneseNamesForSlug(character.slug) || [])];
  if (short) names.push(character.slug, ...(character.aliases || []));
  return [...new Set(names.map((name) => foldName(name)).filter(Boolean))];
}

function escapeRe(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function nameIsCharacter(name, character) {
  const hay = foldName(name);
  if (!hay) return false;
  for (const token of characterTokens(character, { short: true })) {
    if (hay === token) return true;
  }
  return false;
}

function sideHasCharacter(side, character) {
  return side.characters.some((name) => nameIsCharacter(name, character));
}

function titleHasCharacter(title, character) {
  const labels = [character.name, ...(character.aliases || []), ...(japaneseNamesForSlug(character.slug) || [])].filter(
    (name) => String(name || "").trim().length >= 3,
  );
  for (const label of labels) {
    const re = new RegExp(`[(\uFF08]\\s*${escapeRe(label)}(?:\\s*[,/&]|\\s*[)\uFF09])`, "i");
    if (re.test(title)) return true;
  }
  return false;
}

function looksLikeSmashVod(title) {
  if (JUNK.test(title)) return false;
  return /ssbu|smash\s*ultimate|smash\s*bros|スマブラ|tournament|vod/i.test(title) || VS_RE.test(title);
}

function sidesMatchMatchup(parsed, main, vs) {
  return (
    (sideHasCharacter(parsed.left, main) && sideHasCharacter(parsed.right, vs)) ||
    (sideHasCharacter(parsed.left, vs) && sideHasCharacter(parsed.right, main))
  );
}

function hitMatchesMatchup(raw, parsed, main, vs) {
  const title = raw.title || "";
  if (!looksLikeSmashVod(title)) return false;
  if (sidesMatchMatchup(parsed, main, vs)) return true;
  return VS_RE.test(title) && titleHasCharacter(title, main) && titleHasCharacter(title, vs);
}

function hitMatchesPlayer(raw, parsed, query, main) {
  const title = raw.title || "";
  if (JUNK.test(title)) return false;
  const playerHit =
    textMatchesQuery(parsed.left.name, query) ||
    textMatchesQuery(parsed.right.name, query) ||
    textMatchesQuery(title, query);
  if (!playerHit) return false;
  return (
    sideHasCharacter(parsed.left, main) ||
    sideHasCharacter(parsed.right, main) ||
    titleHasCharacter(title, main)
  );
}

function parseRound(title) {
  const match = title.match(
    /\b(grand finals?|winners?\s+(?:finals?|semis?|quarters?|round\s*\d+)|losers?\s+(?:finals?|semis?|quarters?|round\s*\d+|top\s*\d+)|pools?|top\s*\d+|gf|wf|lf|wsf|lsf)\b/i,
  );
  return match ? match[0] : "";
}

function parseTournament(title, matchIndex) {
  const prefix = title.slice(0, matchIndex).replace(/[\s\-–—|:]+$/g, "").trim();
  if (!prefix || VS_RE.test(prefix)) return "";
  const parts = prefix.split(/\s+[-–—]\s+/);
  return (parts[0] || prefix).trim();
}

function splitPrefixedName(raw) {
  const text = stripSponsor(raw);
  const parts = text.split(/\s+[-–—]\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return { prefix: parts.slice(0, -1).join(" - "), name: parts[parts.length - 1] || text };
  }
  return { prefix: "", name: text };
}

export function parseSmashTitle(title) {
  const text = String(title || "").trim();
  const match = text.match(PAREN_VS);
  if (!match) {
    return {
      tournament: "",
      round: parseRound(text),
      left: { name: "", characters: [] },
      right: { name: "", characters: [] },
    };
  }
  const left = splitPrefixedName(match[1]);
  const right = splitPrefixedName(match[3]);
  return {
    tournament: parseTournament(text, match.index || 0) || left.prefix,
    round: parseRound(text),
    left: { name: left.name, characters: splitChars(match[2]) },
    right: { name: right.name, characters: splitChars(match[4]) },
  };
}

function playerId(name) {
  const key = foldName(name) || foldSearch(name);
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash) || 1;
}

function mapYoutubeHit(raw, parsed) {
  const id = String(raw.id || "").trim();
  if (!id) return null;
  const leftName = parsed.left.name || "Unknown";
  const rightName = parsed.right.name || "Unknown";
  const leftChars = parsed.left.characters.map((name) => ({ id: foldName(name), name }));
  const rightChars = parsed.right.characters.map((name) => ({ id: foldName(name), name }));
  const titleParts = [parsed.round, parsed.tournament].filter(Boolean);
  const matchup = `${leftName} vs ${rightName}`;
  return {
    id,
    url: youtubeUrl(id),
    thumbnail: youtubeThumb(id),
    embedUrl: youtubeEmbed(id),
    platform: "youtube",
    title: titleParts.length ? `${titleParts.join(" · ")} — ${matchup}` : raw.title || matchup,
    tournament: parsed.tournament,
    round: parsed.round,
    uploadedAt: relativeToMs(raw.published),
    source: "youtube",
    channel: { id: "", name: "YouTube" },
    players: [
      { id: playerId(leftName), name: leftName, characters: leftChars },
      { id: playerId(rightName), name: rightName, characters: rightChars },
    ],
  };
}

export function queryVariants(query) {
  const raw = String(query || "").trim();
  if (!raw) return [];
  const hira = romajiToHiragana(raw);
  const kata = hiraToKata(hira);
  const roma = kanaToRomaji(raw);
  return [...new Set([raw, roma, hira, kata].map((value) => value.trim()).filter((value) => value.length >= 2))];
}

export async function searchMatchupVods({ main, vs, query = "" } = {}) {
  const q = String(query || "").trim();
  const searches = [];
  const mainLabels = searchLabels(main).slice(0, 2);
  const vsLabels = searchLabels(vs).slice(0, 2);
  if (q) {
    for (const variant of queryVariants(q).slice(0, 2)) {
      for (const mainName of mainLabels) {
        searches.push(`${variant} ${mainName} Smash Ultimate`);
        for (const vsName of vsLabels) {
          searches.push(`${variant} ${mainName} vs ${vsName}`);
        }
      }
    }
    const mainJa = japaneseNamesForSlug(main.slug)[0];
    if (mainJa) {
      const kata = hiraToKata(romajiToHiragana(q));
      if (/[\u30a0-\u30ff]/.test(kata)) searches.push(`${kata} ${mainJa} スマブラ`);
    }
  } else {
    for (const mainName of mainLabels) {
      for (const vsName of vsLabels) {
        searches.push(`${mainName} vs ${vsName} Smash Ultimate`);
        searches.push(`${mainName} vs ${vsName} SSBU VOD`);
      }
    }
    const mainJa = japaneseNamesForSlug(main.slug);
    const vsJa = japaneseNamesForSlug(vs.slug);
    if (mainJa[0] && vsJa.length) {
      for (const vsName of vsJa.slice(0, 2)) {
        searches.push(`${mainJa[0]} vs ${vsName} スマブラ`);
      }
    }
  }

  const unique = [...new Set(searches)];
  const chunks = await Promise.all(
    unique.map((term) =>
      searchYoutube(term).catch(() => []),
    ),
  );
  const hits = [];
  const seen = new Set();
  for (const chunk of chunks) {
    for (const raw of chunk) {
      if (!raw?.id || seen.has(raw.id)) continue;
      seen.add(raw.id);
      hits.push(raw);
    }
  }

  const items = [];
  for (const raw of hits) {
    const parsed = parseSmashTitle(raw.title);
    const keep = q ? hitMatchesPlayer(raw, parsed, q, main) : hitMatchesMatchup(raw, parsed, main, vs);
    if (!keep) continue;
    const mapped = mapYoutubeHit(raw, parsed);
    if (mapped) items.push(mapped);
  }
  items.sort((a, b) => b.uploadedAt - a.uploadedAt);
  return items;
}
