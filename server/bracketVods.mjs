// Bracket → recording → set timestamps for the tournament portal.
//
// start.gg supplies the stream (or a per-set vodUrl), and the portal can pass
// the event recording the user pasted. Ultimate VOD Studio reads that
// recording and fills each set's timestamps. Chapters, clock times, and a
// low-resolution frame scan are used only when the studio did not read the
// file. Confident rows are safe to queue; everything else stays a draft.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR } from "./localstore.mjs";
import { foldSearch, kanaToRomaji } from "./romaji.mjs";
import { StartggError, fetchConfiguredPlayers, gql } from "./startgg.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ULTIMATE_ID = "1386";
const CLIP_MAX_SECONDS = 25 * 60;
const CLOCK_SKEW_SECONDS = 30;
const MIN_SET_SECONDS = 60;
const MAX_SET_SECONDS = 90 * 60;
const SCAN_INTERVAL_SECONDS = 20;
const LONG_SCAN_SECONDS = 6 * 60 * 60;
const MAX_SCAN_SECONDS = 12 * 60 * 60;
const TIME_KEYS = ["t", "start", "time_continue"];

const SET_BODY = `
            id
            startedAt
            completedAt
            fullRoundText
            vodUrl
            STREAM
            slots {
              entrant {
                id
                name
                participants {
                  gamerTag
                  prefix
                  player { id gamerTag prefix }
                }
              }
            }
`;

function bracketQuery(withStreams) {
  const streamField = withStreams ? "stream { streamName streamSource }" : "";
  const tournamentStreams = withStreams ? "streams { streamName streamSource }" : "";
  const body = SET_BODY.replace("STREAM", streamField);
  return `
query BracketVods($slug: String, $id: ID, $userId: ID!) {
  tournament(id: $id, slug: $slug) {
    id
    name
    slug
    startAt
    endAt
    ${tournamentStreams}
    events {
      id
      name
      type
      videogame { id }
      userEntrant(userId: $userId) {
        paginatedSets(page: 1, perPage: 40) {
          pageInfo { totalPages }
          nodes { ${body} }
        }
      }
    }
  }
}`;
}

function eventPageQuery(withStreams) {
  const streamField = withStreams ? "stream { streamName streamSource }" : "";
  const body = SET_BODY.replace("STREAM", streamField);
  return `
query BracketVodPage($eventId: ID!, $userId: ID!, $page: Int!) {
  event(id: $eventId) {
    id
    name
    type
    videogame { id }
    userEntrant(userId: $userId) {
      paginatedSets(page: $page, perPage: 40) {
        pageInfo { totalPages }
        nodes { ${body} }
      }
    }
  }
}`;
}

export class BracketVodError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "BracketVodError";
    this.status = status;
  }
}

export function foldTag(value) {
  return foldSearch(kanaToRomaji(value)).replace(/[^a-z0-9]+/g, "");
}

export function expandTags(values) {
  const out = [];
  const add = (value) => {
    const text = String(value || "").trim();
    if (!text || out.includes(text)) return;
    out.push(text);
  };
  for (const value of values || []) {
    add(value);
    for (const part of String(value || "").split(/[|｜]/)) add(part);
  }
  return out;
}

function textTokens(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^a-z0-9\u3040-\u30ff]+/)
    .map((token) => foldTag(token))
    .filter(Boolean);
}

export function tagInText(tag, text) {
  const needle = foldTag(tag);
  if (needle.length < 2) return false;
  if (needle.length < 4) return textTokens(text).includes(needle);
  return foldTag(text).includes(needle);
}

export function parseClockToken(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return null;
  if (raw.includes(":")) {
    const parts = raw.split(":");
    if (parts.some((part) => !/^\d+(?:\.\d+)?$/.test(part))) return null;
    let total = 0;
    for (const part of parts) total = total * 60 + Number(part);
    return Number.isFinite(total) ? total : null;
  }
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i.exec(raw);
  if (!match || (!match[1] && !match[2] && !match[3])) return null;
  return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
}

export function urlStartSeconds(url) {
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    return null;
  }
  for (const key of TIME_KEYS) {
    const seconds = parseClockToken(parsed.searchParams.get(key) || "");
    if (seconds != null) return seconds;
  }
  const hash = parsed.hash.replace(/^#/, "");
  if (hash.includes("=")) {
    const params = new URLSearchParams(hash);
    for (const key of TIME_KEYS) {
      const seconds = parseClockToken(params.get(key) || "");
      if (seconds != null) return seconds;
    }
  }
  return null;
}

export function stripTimeParams(url) {
  let parsed;
  try {
    parsed = new URL(String(url || "").trim());
  } catch {
    return String(url || "").trim();
  }
  for (const key of TIME_KEYS) parsed.searchParams.delete(key);
  const hash = parsed.hash.replace(/^#/, "");
  if (hash.includes("=")) {
    const params = new URLSearchParams(hash);
    let changed = false;
    for (const key of TIME_KEYS) {
      if (!params.has(key)) continue;
      params.delete(key);
      changed = true;
    }
    if (changed) {
      const next = params.toString();
      parsed.hash = next ? `#${next}` : "";
    }
  }
  return parsed.toString();
}

export function videoKey(url) {
  const text = String(url || "");
  const youtube = text.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/))([\w-]{11})/);
  if (youtube) return `yt:${youtube[1]}`;
  const twitch = text.match(/twitch\.tv\/videos\/(\d+)/i);
  if (twitch) return `tw:${twitch[1]}`;
  return text.trim();
}

export function isConcreteVideo(url) {
  const text = String(url || "");
  if (/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/))[\w-]{11}/.test(text)) return true;
  if (/twitch\.tv\/videos\/\d+/i.test(text)) return true;
  return false;
}

export function streamWatchUrl(stream) {
  if (!stream) return "";
  const name = String(stream.streamName || "").trim();
  const source = String(stream.streamSource || "").trim().toUpperCase();
  if (!name) return "";
  if (/^https?:\/\//i.test(name)) return name;
  if (source === "YOUTUBE") {
    if (/^[\w-]{11}$/.test(name) && !name.startsWith("UC")) return `https://www.youtube.com/watch?v=${name}`;
    if (/^UC[\w-]{20,}$/.test(name)) return `https://www.youtube.com/channel/${name}/streams`;
    return `https://www.youtube.com/@${name.replace(/^@/, "")}/streams`;
  }
  if (source === "TWITCH") return `https://www.twitch.tv/${name.replace(/^@/, "")}/videos`;
  return "";
}

const CHAPTER_LINE = /^\s*(?:(\d{1,3}):)?(\d{1,3}):(\d{2})\s*[-–—|:.]?\s*(.+?)\s*$/;

export function parseDescriptionChapters(description) {
  const rows = [];
  for (const line of String(description || "").split(/\r?\n/)) {
    const match = CHAPTER_LINE.exec(line);
    if (!match) continue;
    const hours = match[1] ? Number(match[1]) : 0;
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    if (seconds >= 60 || minutes >= 24 * 60) continue;
    const title = match[4].replace(/\s+/g, " ").trim();
    if (!title) continue;
    rows.push({ start: hours * 3600 + minutes * 60 + seconds, end: null, title });
  }
  rows.sort((a, b) => a.start - b.start);
  return withEnds(rows);
}

function withEnds(chapters) {
  const rows = chapters.map((chapter) => ({ ...chapter }));
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].end == null && rows[i + 1]) rows[i].end = rows[i + 1].start;
  }
  return rows;
}

function stripCategoryChapters(chapters, duration) {
  if (chapters.length !== 1 || !duration) return chapters;
  const only = chapters[0];
  const end = only.end == null ? duration : only.end;
  if (only.start <= 1 && end >= duration - 2) return [];
  return chapters;
}

export function chaptersFromInfo(info) {
  const duration = Number(info?.duration) || 0;
  const structured = (Array.isArray(info?.chapters) ? info.chapters : [])
    .map((chapter) => ({
      start: Number(chapter.start_time ?? chapter.start),
      end: chapter.end_time == null && chapter.end == null ? null : Number(chapter.end_time ?? chapter.end),
      title: String(chapter.title || "").trim(),
    }))
    .filter((chapter) => Number.isFinite(chapter.start) && chapter.title);
  structured.sort((a, b) => a.start - b.start);
  const described = parseDescriptionChapters(info?.description || "");
  const usable = stripCategoryChapters(withEnds(structured), duration);
  return usable.length ? usable : described;
}

export function looksLikeUltimate(meta) {
  const blob = [meta?.title, ...(meta?.chapters || []).map((chapter) => chapter.title)].join(" ");
  const text = foldTag(blob);
  if (!text) return false;
  if (text.includes("supersmashbros")) return true;
  return text.includes("smash") && (text.includes("ultimate") || text.includes("ssbu"));
}

export function overlapsWindow(meta, tournament) {
  const start = Number(meta?.vodStart) || 0;
  const duration = Number(meta?.duration) || 0;
  const eventStart = Number(tournament?.startAt) || 0;
  const eventEnd = Number(tournament?.endAt) > eventStart ? Number(tournament.endAt) : eventStart + 12 * 3600;
  if (!start || !duration || !eventStart) return false;
  const overlap = Math.min(start + duration, eventEnd) - Math.max(start, eventStart - 2 * 3600);
  return overlap >= 10 * 60;
}

function titleTokens(name) {
  const stop = new Set(["smash", "ultimate", "tournament", "weekly", "monthly", "singles", "bracket"]);
  return [
    ...new Set(
      String(name || "")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length >= 4 && !stop.has(word)),
    ),
  ];
}

export function pickArchive(entries, tournament) {
  const eventStart = Number(tournament?.startAt) || 0;
  const eventEnd = Number(tournament?.endAt) > eventStart ? Number(tournament.endAt) : eventStart + 12 * 3600;
  let best = null;
  let bestOverlap = 0;
  for (const entry of entries || []) {
    const start = Number(entry?.timestamp) || 0;
    const duration = Number(entry?.duration) || 0;
    if (!start || duration < 10 * 60 || !eventStart) continue;
    const overlap = Math.min(start + duration, eventEnd + 3 * 3600) - Math.max(start, eventStart - 2 * 3600);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = entry;
    }
  }
  if (best) return best;
  const tokens = titleTokens(tournament?.name);
  if (!tokens.length) return null;
  let titled = null;
  let score = 0;
  for (const entry of entries || []) {
    const duration = Number(entry?.duration) || 0;
    if (duration && duration < 10 * 60) continue;
    const folded = foldTag(entry?.title || "");
    const next = tokens.filter((token) => folded.includes(token)).length;
    if (next > score) {
      score = next;
      titled = entry;
    }
  }
  return score > 0 ? titled : null;
}

function describes(set, title, sets, meTags, contextHasMe) {
  const opp = set.oppTags.some((tag) => tagInText(tag, title));
  if (!opp) return null;
  const me = contextHasMe || meTags.some((tag) => tagInText(tag, title));
  const oppCount = sets.filter((other) => other.oppTags.some((tag) => tagInText(tag, title))).length;
  return { me, unique: oppCount === 1 };
}

export function matchChapters(sets, chapters, meTags, context = "") {
  const contextHasMe = meTags.some((tag) => tagInText(tag, context));
  const assigned = new Map();
  const used = new Set();
  for (const set of sets) {
    const hits = [];
    chapters.forEach((chapter, index) => {
      if (describes(set, chapter.title, sets, meTags, contextHasMe)?.me) hits.push(index);
    });
    if (hits.length !== 1) continue;
    const index = hits[0];
    const others = sets.filter(
      (other) => other.id !== set.id && describes(other, chapters[index].title, sets, meTags, contextHasMe)?.me,
    );
    if (others.length) continue;
    assigned.set(set.id, chapters[index]);
    used.add(index);
  }
  for (const set of sets) {
    if (assigned.has(set.id)) continue;
    const hits = [];
    chapters.forEach((chapter, index) => {
      if (used.has(index)) return;
      if (describes(set, chapter.title, sets, meTags, contextHasMe)?.unique) hits.push(index);
    });
    if (hits.length !== 1) continue;
    assigned.set(set.id, chapters[hits[0]]);
    used.add(hits[0]);
  }
  return assigned;
}

export function clockWindow(set, vodStart, duration) {
  const started = Number(set?.startedAt) || 0;
  const completed = Number(set?.completedAt) || 0;
  const origin = Number(vodStart) || 0;
  const length = Number(duration) || 0;
  if (!started || !completed || !origin || !length || completed <= started) return null;
  const start = started - origin;
  const end = completed - origin;
  if (start < -CLOCK_SKEW_SECONDS || start >= length) return null;
  const clampedStart = Math.max(0, start);
  if (end - clampedStart < MIN_SET_SECONDS || end - clampedStart > MAX_SET_SECONDS) return null;
  if (end > length + CLOCK_SKEW_SECONDS) return null;
  return { start: clampedStart, end: Math.min(length, end) };
}

function oppKey(set) {
  return (set.oppTags || [])
    .map((tag) => foldTag(tag))
    .filter((tag) => tag.length >= 2)
    .sort()
    .join("|");
}

function matchingOpp(text, sets) {
  const groups = new Map();
  for (const set of sets) {
    if (!(set.oppTags || []).some((tag) => tagInText(tag, text))) continue;
    const key = oppKey(set);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(set);
  }
  if (groups.size !== 1) return null;
  const [key, group] = [...groups.entries()][0];
  return { key, group };
}

function clusterRuns(hits, gap) {
  const runs = [];
  for (const hit of [...hits].sort((a, b) => a.t - b.t)) {
    const last = runs[runs.length - 1];
    if (last && hit.t - last.end <= gap + 0.5) {
      last.end = hit.t;
      last.count += 1;
      last.me = last.me || hit.me;
    } else {
      runs.push({ start: hit.t, end: hit.t, count: 1, me: hit.me });
    }
  }
  return runs;
}

function mergeRuns(runs, within) {
  const merged = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && run.start - last.end <= within) {
      last.end = run.end;
      last.count += run.count;
      last.me = last.me || run.me;
    } else {
      merged.push({ ...run });
    }
  }
  return merged;
}

function windowFromRun(run, step) {
  return {
    start: Math.max(0, run.start - step),
    end: run.end + step,
    me: Boolean(run.me),
  };
}

export function clusterTagHits(frames, sets, meTags, interval = SCAN_INTERVAL_SECONDS) {
  const step = Number(interval) > 0 ? Number(interval) : SCAN_INTERVAL_SECONDS;
  const groups = new Map();
  for (const set of sets || []) {
    const key = oppKey(set);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(set);
  }
  const result = new Map();
  for (const [key, group] of groups) {
    const hits = [];
    for (const frame of frames || []) {
      const matched = matchingOpp(frame.text, sets);
      if (!matched || matched.key !== key) continue;
      const me = (meTags || []).some((tag) => tagInText(tag, frame.text));
      if (!me && group.length !== 1) continue;
      hits.push({ t: Number(frame.t) || 0, me });
    }
    const solid = mergeRuns(clusterRuns(hits, step * 2), 12 * 60).filter((run) => run.count >= 2);
    if (group.length === 1 && solid.length === 1) {
      result.set(group[0].id, windowFromRun(solid[0], step));
      continue;
    }
    if (solid.length !== group.length) continue;
    const ordered = [...group].sort(
      (a, b) => (a.completedAt || a.startedAt || 0) - (b.completedAt || b.startedAt || 0),
    );
    ordered.forEach((set, index) => result.set(set.id, windowFromRun(solid[index], step)));
  }
  return result;
}

function assignment(set, url, start, end, source, queue, note, suggestions) {
  return {
    setId: set.id,
    url: url || "",
    startSeconds: start == null ? null : Math.round(start),
    endSeconds: end == null ? null : Math.round(end),
    source,
    queue: Boolean(queue),
    note: note || "",
    suggestions: Array.isArray(suggestions) ? suggestions : [],
  };
}

function rangesConflict(a, b) {
  const start = Math.max(a.startSeconds, b.startSeconds);
  const end = Math.min(a.endSeconds ?? a.startSeconds, b.endSeconds ?? b.startSeconds);
  if (end <= start) return false;
  const shorter = Math.min(
    (a.endSeconds ?? a.startSeconds) - a.startSeconds,
    (b.endSeconds ?? b.startSeconds) - b.startSeconds,
  );
  return shorter > 0 && end - start > shorter * 0.5;
}

function clipText(clip) {
  return [...(clip?.tags || []), ...(clip?.ingame || [])].filter(Boolean).join(" ");
}

function sameStudioTag(wanted, read) {
  const left = foldTag(wanted);
  const right = foldTag(read);
  if (left.length < 2 || right.length < 2) return false;
  if (left === right) return true;
  const shorter = Math.min(left.length, right.length);
  const extra = Math.abs(left.length - right.length);
  // A one- or two-character prefix ("m_destroyer" read as "destroyer") still names the player.
  if (shorter < 6 || extra < 1 || extra > 2) return false;
  return left.endsWith(right) || right.endsWith(left);
}

function studioTagHit(wanted, clip) {
  const tags = [...(clip?.tags || []), ...(clip?.ingame || [])];
  if (tags.some((tag) => sameStudioTag(wanted, tag))) return true;
  return tagInText(wanted, clipText(clip));
}

function studioScore(set, clip, meTags) {
  if (!(set.oppTags || []).some((tag) => studioTagHit(tag, clip))) return 0;
  return (meTags || []).some((tag) => studioTagHit(tag, clip)) ? 2 : 1;
}

function studioWindow(clip) {
  const label = (clip.tags || []).slice(0, 4).join(" · ");
  return { start: clip.start, end: clip.end, note: label || "From the recording" };
}

export function matchStudioSets(sets, meTags, studioSets) {
  const clips = (studioSets || [])
    .map((clip, index) => ({
      index,
      start: Number(clip?.start),
      end: Number(clip?.end),
      tags: [...(clip?.tags || []), ...(clip?.ingame || [])].filter(Boolean),
      text: clipText(clip),
    }))
    .filter((clip) => Number.isFinite(clip.start) && Number.isFinite(clip.end) && clip.end > clip.start && clip.text);
  const result = new Map();
  const used = new Set();
  const pending = () => (sets || []).filter((set) => !result.has(set.id));
  const rankedFor = (set) =>
    clips
      .filter((clip) => !used.has(clip.index))
      .map((clip) => ({ clip, scored: studioScore(set, clip, meTags) }))
      .filter((row) => row.scored > 0)
      .sort((a, b) => b.scored - a.scored || a.clip.start - b.clip.start);

  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const set of pending()) {
      const ranked = rankedFor(set);
      if (!ranked.length) continue;
      const best = ranked[0].scored;
      const tied = ranked.filter((row) => row.scored === best);
      if (tied.length !== 1) continue;
      const claimers = pending().filter((other) => {
        const otherRanked = rankedFor(other);
        return otherRanked.length === 1 && otherRanked[0].clip.index === tied[0].clip.index;
      });
      if (claimers.length !== 1) continue;
      used.add(tied[0].clip.index);
      result.set(set.id, studioWindow(tied[0].clip));
      progressed = true;
    }
  }

  const groups = new Map();
  for (const set of pending()) {
    const key = oppKey(set);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(set);
  }
  for (const group of groups.values()) {
    const matching = clips.filter((clip) => !used.has(clip.index) && group.some((set) => studioScore(set, clip, meTags) > 0));
    const exclusive = matching.filter((clip) => {
      const owners = [...groups.values()].filter((other) => other.some((set) => studioScore(set, clip, meTags) > 0));
      return owners.length === 1;
    });
    if (exclusive.length !== group.length) continue;
    const orderedSets = [...group].sort(
      (a, b) => (a.completedAt || a.startedAt || 0) - (b.completedAt || b.startedAt || 0),
    );
    const orderedClips = [...exclusive].sort((a, b) => a.start - b.start);
    orderedSets.forEach((set, index) => {
      used.add(orderedClips[index].index);
      result.set(set.id, studioWindow(orderedClips[index]));
    });
  }
  return result;
}

function studioClips(studioSets) {
  return (studioSets || [])
    .map((clip) => ({
      start: Number(clip?.start),
      end: Number(clip?.end),
      tags: [...(clip?.tags || [])].filter(Boolean),
      ingame: [...(clip?.ingame || [])].filter(Boolean),
      characters: [...(clip?.characters || [])].filter(Boolean),
      round: String(clip?.round || "").trim(),
      text: clipText(clip),
    }))
    .filter((clip) => Number.isFinite(clip.start) && Number.isFinite(clip.end) && clip.end > clip.start && clip.text);
}

function roundsShare(setRound, clipRound) {
  const left = textTokens(setRound).filter((token) => token.length >= 4);
  const right = new Set(textTokens(clipRound).filter((token) => token.length >= 4));
  return left.some((token) => [...right].some((other) => token === other || token.startsWith(other) || other.startsWith(token)));
}

function clipOverlaps(clock, clip) {
  if (!clock) return false;
  const start = Math.max(clock.start, clip.start);
  const end = Math.min(clock.end, clip.end);
  return end - start > 30;
}

function suggestionFrom(clip, url) {
  return {
    start: Math.round(clip.start),
    end: Math.round(clip.end),
    url: url || "",
    tags: clip.tags.slice(0, 4),
    characters: clip.characters.slice(0, 4),
    round: clip.round,
  };
}

function suggestStudioClips(set, meTags, videos) {
  const ranked = [];
  for (const meta of videos) {
    if (!Array.isArray(meta.studioSets)) continue;
    const clock = clockWindow(set, meta.vodStart, meta.duration);
    for (const clip of studioClips(meta.studioSets)) {
      const opp = (set.oppTags || []).some((tag) => studioTagHit(tag, clip));
      const me = (meTags || []).some((tag) => studioTagHit(tag, clip));
      let score = 0;
      if (opp && me) score += 6;
      else if (opp) score += 4;
      else if (me) score += 2;
      if (roundsShare(set.round, clip.round)) score += 1;
      if (clipOverlaps(clock, clip)) score += 3;
      ranked.push({ clip, url: meta.url || "", score });
    }
  }
  ranked.sort((a, b) => b.score - a.score || a.clip.start - b.clip.start);
  const useful = ranked.filter((row) => row.score > 0);
  const picked = useful.length ? useful : ranked;
  return picked.slice(0, 24).map((row) => suggestionFrom(row.clip, row.url));
}

function locateFromStudio(sets, meTags, videos) {
  const result = new Map();
  const hits = new Map();
  for (const meta of videos) {
    if (!Array.isArray(meta.studioSets)) continue;
    for (const [setId, window] of matchStudioSets(sets, meTags, meta.studioSets)) {
      if (!hits.has(setId)) hits.set(setId, []);
      hits.get(setId).push({ meta, window });
    }
  }
  const fallbackUrl = videos.find((meta) => meta.url)?.url || "";
  for (const set of sets) {
    const found = hits.get(set.id) || [];
    if (found.length === 1) {
      const { meta, window } = found[0];
      result.set(set.id, assignment(set, meta.url, window.start, window.end, "studio", true, window.note));
    } else {
      result.set(
        set.id,
        assignment(
          set,
          fallbackUrl,
          null,
          null,
          "studio",
          false,
          "Pick the window from this recording.",
          suggestStudioClips(set, meTags, videos),
        ),
      );
    }
  }
  return result;
}

export function locateOnVideos(sets, meTags, metas) {
  const result = new Map();
  const videos = (metas || []).filter((meta) => meta?.url);
  if (!sets?.length) return result;
  if (!videos.length) {
    for (const set of sets) {
      result.set(set.id, assignment(set, "", null, null, "none", false, "No stream or VOD is linked to this set."));
    }
    return result;
  }
  if (videos.some((meta) => Array.isArray(meta.studioSets))) return locateFromStudio(sets, meTags, videos);

  const chapterHits = new Map();
  for (const meta of videos) {
    const matched = matchChapters(sets, meta.chapters || [], meTags, meta.title || "");
    for (const [setId, chapter] of matched) {
      if (!chapterHits.has(setId)) chapterHits.set(setId, []);
      chapterHits.get(setId).push({ meta, chapter });
    }
  }
  for (const set of sets) {
    const hits = chapterHits.get(set.id) || [];
    if (hits.length !== 1) continue;
    const { meta, chapter } = hits[0];
    result.set(
      set.id,
      assignment(set, meta.url, chapter.start, chapter.end, "chapter", true, chapter.title),
    );
  }

  const clockable = sets.filter((set) => !result.has(set.id));
  const clockHits = new Map();
  for (const set of clockable) {
    const windows = videos
      .map((meta) => ({ meta, window: clockWindow(set, meta.vodStart, meta.duration) }))
      .filter((row) => row.window);
    if (windows.length === 1) clockHits.set(set.id, windows[0]);
  }
  for (const [setId, hit] of clockHits) {
    result.set(
      setId,
      assignment(
        sets.find((set) => set.id === setId),
        hit.meta.url,
        hit.window.start,
        hit.window.end,
        "clock",
        true,
        "From the set's start and report time",
      ),
    );
  }
  if (videos.length === 1) {
    const clockIds = [...result.entries()].filter(([, row]) => row.source === "clock").map(([id]) => id);
    const drop = new Set();
    for (let i = 0; i < clockIds.length; i += 1) {
      for (let j = i + 1; j < clockIds.length; j += 1) {
        if (rangesConflict(result.get(clockIds[i]), result.get(clockIds[j]))) {
          drop.add(clockIds[i]);
          drop.add(clockIds[j]);
        }
      }
    }
    for (const id of drop) result.delete(id);
  }

  const taken = [...result.values()].filter((row) => row.startSeconds != null && row.endSeconds != null);
  const pending = sets.filter((set) => !result.has(set.id));
  if (pending.length) {
    const scanHits = new Map();
    for (const meta of videos) {
      if (!meta.frames?.length) continue;
      const interval = meta.interval || SCAN_INTERVAL_SECONDS;
      const frames = meta.frames.filter(
        (frame) => !taken.some((row) => frame.t >= row.startSeconds && frame.t <= row.endSeconds),
      );
      const clustered = clusterTagHits(frames, pending, meTags, interval);
      for (const [setId, hit] of clustered) {
        if (!scanHits.has(setId)) scanHits.set(setId, []);
        scanHits.get(setId).push({ meta, hit });
      }
    }
    for (const set of pending) {
      const hits = scanHits.get(set.id) || [];
      if (hits.length !== 1) continue;
      const { meta, hit } = hits[0];
      result.set(
        set.id,
        assignment(
          set,
          meta.url,
          hit.start,
          hit.end,
          "scan",
          true,
          hit.me ? "Read the tags off the stream" : "Read the opponent's tag off the stream",
        ),
      );
    }
  }

  const multiple = videos.length > 1;
  for (const set of sets) {
    if (result.has(set.id)) continue;
    const url = multiple ? "" : videos[0].url;
    const note = multiple
      ? "More than one Smash stream was live, and this set was not pinned to one."
      : "On the stream, but this set was not located.";
    result.set(set.id, assignment(set, url, null, null, "review", false, note));
  }
  return result;
}

export function chooseSharedUrl(rows) {
  const counts = new Map();
  for (const row of rows || []) {
    if (!row?.url || row.source === "vod") continue;
    counts.set(row.url, (counts.get(row.url) || 0) + 1);
  }
  let best = "";
  let count = 0;
  for (const [url, next] of counts) {
    if (next > count) {
      best = url;
      count = next;
    }
  }
  return best;
}

function clipOverride(set, row, meta) {
  const raw = String(set.vodUrl || "").trim();
  if (!raw) return row;
  const start = urlStartSeconds(raw);
  const clean = stripTimeParams(raw);
  const duration = Number(meta?.duration) || 0;
  if (start != null) {
    return assignment(set, clean, start, null, "vod", true, "start.gg link on this set");
  }
  if (duration > 0 && duration <= CLIP_MAX_SECONDS) {
    return assignment(set, clean, null, null, "vod", true, "Short per-set clip");
  }
  return row?.url ? row : assignment(set, clean, null, null, "review", false, "The per-set VOD has no timestamp yet.");
}

function metaFromProbe(probe, fallbackUrl) {
  const chapters = chaptersFromInfo(probe);
  return {
    url: String(probe?.url || fallbackUrl || ""),
    title: String(probe?.title || ""),
    duration: Number(probe?.duration) || 0,
    vodStart: Number(probe?.timestamp || probe?.release_timestamp) || 0,
    chapters,
    frames: Array.isArray(probe?.frames) ? probe.frames : null,
    interval: Number(probe?.interval) || null,
    studioSets: Array.isArray(probe?.studioSets) ? probe.studioSets : null,
  };
}

function uniqueMetas(metas) {
  const out = [];
  const seen = new Set();
  for (const meta of metas || []) {
    if (!meta?.url) continue;
    const key = videoKey(meta.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(meta);
  }
  return out;
}

function dedupe(warnings) {
  return [...new Set((warnings || []).map((warning) => String(warning || "").trim()).filter(Boolean))];
}

async function resolveRecording(pageUrl, tournament, metaFor, io) {
  if (isConcreteVideo(pageUrl)) return metaFor(pageUrl);
  const listed = await io.list(pageUrl);
  const probed = [];
  for (const entry of (listed?.entries || []).slice(0, 6)) {
    if (!entry?.url) continue;
    if (
      entry.timestamp &&
      entry.duration &&
      !overlapsWindow({ vodStart: entry.timestamp, duration: entry.duration }, tournament)
    ) {
      continue;
    }
    const meta = await metaFor(entry.url);
    probed.push(meta);
    if (overlapsWindow(meta, tournament)) return meta;
  }
  const picked = pickArchive(
    probed.map((meta) => ({
      url: meta.url,
      title: meta.title,
      timestamp: meta.vodStart,
      duration: meta.duration,
    })),
    tournament,
  );
  if (!picked) return null;
  return probed.find((meta) => videoKey(meta.url) === videoKey(picked.url)) || null;
}

async function scanMetas(metas, { io, status, warnings }) {
  const next = [];
  let changed = false;
  for (const meta of metas) {
    if (Array.isArray(meta.studioSets) || meta.frames?.length) {
      next.push(meta);
      continue;
    }
    const duration = Number(meta.duration) || 0;
    if (duration > MAX_SCAN_SECONDS) {
      warnings.push("Skipped a recording longer than 12 hours.");
      next.push(meta);
      continue;
    }
    const interval = duration > LONG_SCAN_SECONDS ? 30 : SCAN_INTERVAL_SECONDS;
    status(`Reading ${meta.title || "the recording"} for your sets…`);
    try {
      const probe = await io.scan(meta.url, { interval });
      const probeMeta = metaFromProbe(probe, meta.url);
      next.push({
        ...meta,
        url: probeMeta.url || meta.url,
        title: probeMeta.title || meta.title,
        duration: probeMeta.duration || meta.duration,
        vodStart: probeMeta.vodStart || meta.vodStart,
        chapters: probeMeta.chapters?.length ? probeMeta.chapters : meta.chapters,
        frames: Array.isArray(probe?.frames) ? probe.frames : meta.frames || null,
        interval: Number(probe?.interval) || interval,
        studioSets: Array.isArray(probe?.studioSets) ? probe.studioSets : null,
      });
      changed = true;
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : "The recording could not be read");
      next.push(meta);
    }
  }
  return changed ? next : null;
}

export async function planLoaded(loaded, options = {}) {
  const scan = options.scan !== false;
  const onStatus = options.onStatus || (() => {});
  const io = options.io || defaultIo(onStatus);
  const warnings = [...(loaded?.warnings || [])];
  const sets = loaded?.sets || [];
  const meTags = expandTags(loaded?.meTags || sets.flatMap((set) => set.meTags || []));
  const tournament = loaded?.tournament || {};
  if (!sets.length) {
    return {
      sharedUrl: "",
      streamLabel: "",
      sets: [],
      warnings: dedupe([...warnings, "No Ultimate singles sets were found on this bracket."]),
    };
  }
  const status = (message) => {
    if (message) onStatus(message);
  };
  const memory = new Map();
  async function metaFor(url) {
    const key = videoKey(url);
    if (memory.has(key)) return memory.get(key);
    const meta = metaFromProbe(await io.meta(url), url);
    memory.set(key, meta);
    if (meta.url) memory.set(videoKey(meta.url), meta);
    return meta;
  }

  const requested = String(options.videoUrl || "").trim();
  let pasted = null;
  if (requested) {
    status("Reading the recording you pasted…");
    try {
      pasted = isConcreteVideo(requested)
        ? await metaFor(stripTimeParams(requested))
        : await resolveRecording(requested, tournament, metaFor, io);
      if (!pasted) warnings.push("No recording was found at that link.");
    } catch (err) {
      warnings.push(presentLookupError(err instanceof Error ? err.message : "The recording could not be read"));
    }
  }

  const streamMetas = [];
  if (!pasted) {
    for (const stream of tournament.streams || []) {
      const page = streamWatchUrl(stream);
      if (!page) continue;
      status(`Looking for a recording of ${stream.streamName}…`);
      try {
        const meta = await resolveRecording(page, tournament, metaFor, io);
        if (meta) streamMetas.push({ stream, meta });
        else warnings.push(`No recording found for ${stream.streamName}.`);
      } catch (err) {
        warnings.push(presentLookupError(`${stream.streamName}: ${err instanceof Error ? err.message : "lookup failed"}`));
      }
    }
  }
  const ultimate = streamMetas.filter((row) => looksLikeUltimate(row.meta));
  const pool = pasted ? [{ meta: pasted }] : ultimate.length ? ultimate : streamMetas;
  if (ultimate.length && ultimate.length < streamMetas.length) {
    const skipped = streamMetas
      .filter((row) => !ultimate.includes(row))
      .map((row) => row.stream.streamName)
      .filter(Boolean);
    if (skipped.length) {
      warnings.push(`Skipped ${skipped.join(", ")} because that recording is not a Smash Ultimate stream.`);
    }
  }

  const byStream = new Map(streamMetas.map((row) => [foldTag(row.stream.streamName), row.meta]));
  const ownGroups = new Map();
  const rest = [];
  const rows = new Map();
  for (const set of sets) {
    const own = String(set.vodUrl || "").trim();
    if (!own || !isConcreteVideo(own)) {
      rest.push(set);
      continue;
    }
    try {
      const meta = await metaFor(stripTimeParams(own));
      const key = videoKey(meta.url);
      if (!ownGroups.has(key)) ownGroups.set(key, { meta, sets: [] });
      ownGroups.get(key).sets.push(set);
    } catch (err) {
      warnings.push(presentLookupError(`${set.round || "A set"}: ${err instanceof Error ? err.message : "could not read its VOD link"}`));
      rows.set(set.id, assignment(set, stripTimeParams(own), null, null, "review", false, "The start.gg VOD link could not be read."));
    }
  }
  async function readSets(metas, groupSets) {
    let next = metas;
    if (scan && next.length && next.some((meta) => !Array.isArray(meta.studioSets))) {
      const scanned = await scanMetas(next, { io, status, warnings });
      if (scanned) next = scanned;
    }
    return { metas: next, located: locateOnVideos(groupSets, meTags, next) };
  }

  for (const group of ownGroups.values()) {
    const duration = Number(group.meta.duration) || 0;
    const timed = group.sets.every((set) => urlStartSeconds(set.vodUrl) != null);
    const short = duration > 0 && duration <= CLIP_MAX_SECONDS;
    const read = timed || short ? { metas: [group.meta], located: locateOnVideos(group.sets, meTags, [group.meta]) } : await readSets([group.meta], group.sets);
    for (const set of group.sets) rows.set(set.id, clipOverride(set, read.located.get(set.id), read.metas[0] || group.meta));
  }

  const groups = new Map();
  if (pasted) {
    if (rest.length) groups.set(videoKey(pasted.url) || "pasted", { metas: [pasted], sets: rest });
  } else {
    for (const set of rest) {
      const explicit = set.stream?.streamName ? byStream.get(foldTag(set.stream.streamName)) : null;
      const metas = uniqueMetas(explicit ? [explicit] : pool.map((row) => row.meta));
      const key = metas.map((meta) => videoKey(meta.url)).sort().join("|") || "-";
      if (!groups.has(key)) groups.set(key, { metas, sets: [] });
      groups.get(key).sets.push(set);
    }
  }
  for (const group of groups.values()) {
    const read = await readSets(group.metas, group.sets);
    for (const [id, row] of read.located) rows.set(id, row);
  }

  const ordered = sets.map(
    (set) => rows.get(set.id) || assignment(set, "", null, null, "none", false, "No stream or VOD is linked to this set."),
  );
  const studioRows = ordered.filter((row) => row.source === "studio");
  if (studioRows.length && studioRows.every((row) => !row.queue)) {
    warnings.push("Ultimate VOD Studio did not find these sets in the recording.");
  } else if (studioRows.some((row) => !row.queue && row.suggestions?.length)) {
    warnings.push("Open a set and pin the window that matches it.");
  } else if (studioRows.some((row) => !row.queue)) {
    warnings.push("Some sets were not named clearly enough to pin a timestamp.");
  }
  const sharedUrl = chooseSharedUrl(ordered);
  const shared = streamMetas.find((row) => videoKey(row.meta.url) === videoKey(sharedUrl));
  const pastedLabel = pasted && videoKey(pasted.url) === videoKey(sharedUrl) ? pasted.title : "";
  return {
    sharedUrl,
    streamLabel: shared?.stream?.streamName || pastedLabel || shared?.meta?.title || "",
    sets: ordered,
    warnings: dedupe(warnings),
  };
}

function tournamentLookup(id, slug) {
  const rawSlug = String(slug || "").trim();
  const rawId = String(id || "").trim();
  const slugVal = rawSlug ? (rawSlug.startsWith("tournament/") ? rawSlug : `tournament/${rawSlug}`) : "";
  return { id: slugVal ? null : rawId || null, slug: slugVal || null };
}

function isSingles(event) {
  if (String(event?.videogame?.id || "") !== ULTIMATE_ID) return false;
  const type = Number(event?.type);
  const name = String(event?.name || "").toLowerCase();
  if (type === 5 || /\bdoubles?\b/.test(name) || /\b2v2\b/.test(name)) return false;
  if (/\bsquad\b/.test(name) || /\bcrews?\b/.test(name)) return false;
  return type === 1 || /\bsingles?\b/.test(name) || /\b1v1\b/.test(name);
}

function sameTag(a, b) {
  const left = foldTag(a);
  const right = foldTag(b);
  return left.length >= 3 && left === right;
}

function entrantIsMe(entrant, meIds, meTags) {
  for (const participant of entrant?.participants || []) {
    if (meIds.has(String(participant?.player?.id || ""))) return true;
    const tags = [participant?.gamerTag, participant?.player?.gamerTag];
    if (tags.some((tag) => meTags.some((mine) => sameTag(mine, tag)))) return true;
  }
  return false;
}

function entrantTags(entrant) {
  const tags = [];
  const add = (value) => {
    const text = String(value || "").trim();
    if (text && !tags.includes(text)) tags.push(text);
  };
  for (const participant of entrant?.participants || []) {
    add(participant?.gamerTag);
    add(participant?.player?.gamerTag);
  }
  add(entrant?.name);
  return expandTags(tags);
}

function mapNode(node, event, meIds, meTags) {
  const entrants = (node?.slots || []).map((slot) => slot?.entrant).filter(Boolean);
  const me = entrants.find((entrant) => entrantIsMe(entrant, meIds, meTags));
  const opp = entrants.find((entrant) => entrant !== me);
  if (!me || !opp) return null;
  return {
    id: String(node.id),
    round: String(node.fullRoundText || ""),
    startedAt: Number(node.startedAt) || 0,
    completedAt: Number(node.completedAt) || 0,
    vodUrl: String(node.vodUrl || "").trim(),
    stream: node.stream?.streamName
      ? { streamName: String(node.stream.streamName), streamSource: String(node.stream.streamSource || "") }
      : null,
    meTags: entrantTags(me),
    oppTags: entrantTags(opp),
    eventName: String(event?.name || ""),
  };
}

function normalizeStreams(streams) {
  return (streams || [])
    .map((stream) => ({
      streamName: String(stream?.streamName || "").trim(),
      streamSource: String(stream?.streamSource || "").trim(),
    }))
    .filter((stream) => stream.streamName);
}

async function queryBracket(lookup, userId) {
  try {
    return { withStreams: true, data: await gql(bracketQuery(true), { ...lookup, userId }, { timeoutMs: 45_000 }) };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (!/stream/i.test(message)) throw err;
    return { withStreams: false, data: await gql(bracketQuery(false), { ...lookup, userId }, { timeoutMs: 45_000 }) };
  }
}

export async function loadBracket({ id, slug } = {}) {
  const lookup = tournamentLookup(id, slug);
  if (!lookup.id && !lookup.slug) throw new BracketVodError("A tournament id or slug is required", 400);
  const players = await fetchConfiguredPlayers();
  if (!players.length) throw new BracketVodError("No start.gg player is configured", 503);
  const meIds = new Set(players.map((player) => String(player.playerId || "")).filter(Boolean));
  const meTags = expandTags(players.map((player) => player.gamerTag));
  const warnings = [];
  let tournament = null;
  const byId = new Map();
  for (const player of players) {
    let loaded;
    try {
      loaded = await queryBracket(lookup, player.userId);
    } catch (err) {
      if (err instanceof StartggError && players.length > 1 && player !== players[0]) {
        warnings.push(err.message);
        continue;
      }
      throw err;
    }
    const node = loaded.data?.tournament;
    if (!node) continue;
    if (!tournament) {
      tournament = {
        id: String(node.id || ""),
        name: String(node.name || ""),
        slug: String(node.slug || ""),
        startAt: Number(node.startAt) || 0,
        endAt: Number(node.endAt) || 0,
        streams: normalizeStreams(node.streams),
      };
      if (!loaded.withStreams) warnings.push("start.gg did not return stream assignments for this bracket.");
    }
    for (const event of node.events || []) {
      if (!isSingles(event)) continue;
      const block = event.userEntrant?.paginatedSets;
      const nodes = [...(block?.nodes || [])];
      const pages = Number(block?.pageInfo?.totalPages) || 1;
      for (let page = 2; page <= pages && page <= 6; page += 1) {
        const extra = await gql(eventPageQuery(loaded.withStreams), { eventId: String(event.id), userId: player.userId, page }, { timeoutMs: 45_000 });
        nodes.push(...(extra?.event?.userEntrant?.paginatedSets?.nodes || []));
      }
      for (const setNode of nodes) {
        const mapped = mapNode(setNode, event, meIds, meTags);
        if (!mapped || byId.has(mapped.id)) continue;
        byId.set(mapped.id, mapped);
      }
    }
  }
  if (!tournament) throw new BracketVodError("That tournament was not found on start.gg", 404);
  return { tournament, sets: [...byId.values()], meTags, warnings };
}

function pythonBin() {
  const candidate = path.join(ROOT, ".venv", "bin", "python");
  return fs.existsSync(candidate) ? candidate : "python3";
}

function run(command, args, { timeoutMs = 0, onStderr, cwd = ROOT } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const err = [];
    let stderrLine = "";
    let settled = false;
    const timer = timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL");
          finish(new BracketVodError(`${path.basename(command)} timed out`));
        }, timeoutMs)
      : null;
    function finish(error, value) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    }
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => {
      err.push(chunk);
      stderrLine += chunk.toString();
      const lines = stderrLine.split(/\n/);
      stderrLine = lines.pop() || "";
      if (onStderr) {
        for (const line of lines) onStderr(line);
      }
    });
    child.on("error", (error) => finish(error));
    child.on("close", (code) => {
      if (stderrLine && onStderr) onStderr(stderrLine);
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8").trim();
      if (code !== 0) {
        finish(new BracketVodError(lookupFailure(stderr) || `${path.basename(command)} exited ${code}`));
        return;
      }
      finish(null, stdout);
    });
  });
}

export function presentLookupError(message) {
  const text = String(message || "").replace(/^error\t/, "").trim();
  const named = text.match(/^([^:\n]{1,48}):\s+([\s\S]+)$/);
  const who = named && !/https?|youtube|error/i.test(named[1]) ? named[1].trim() : "";
  const body = (who ? named[2] : text).replace(/^ERROR:\s*/i, "").trim();
  const lower = body.toLowerCase();
  let sentence = body;
  if (
    lower.includes("refreshing the login") ||
    lower.includes("refreshing cookies") ||
    lower.includes("still blocked")
  ) {
    sentence = "YouTube still blocked this after refreshing the login.";
  } else if (
    lower.includes("isn't signed in") ||
    lower.includes("no logged-in") ||
    lower.includes("could not be read") ||
    lower.includes("could be read")
  ) {
    sentence = "YouTube asked for a login, and Chrome isn't signed in.";
  } else if (
    lower.includes("does not have a streams tab") ||
    lower.includes("does not have a videos tab") ||
    lower.includes("no public recordings")
  ) {
    sentence = "That channel has no public recordings.";
  } else if (lower.includes("404") || lower.includes("not found") || lower.includes("does not exist") || lower.includes("no page at that address")) {
    sentence = lower.includes("youtube") || lower.includes("youtu")
      ? "YouTube has no page at that address."
      : "That page was not found.";
  } else if (lower.includes("timed out") || lower.includes("took too long")) {
    sentence = "The lookup took too long.";
  } else if (lower.includes("private")) {
    sentence = "That video is private.";
  } else if (lower.includes("unavailable")) {
    sentence = "That video is unavailable.";
  } else if (
    lower.includes("sign in") ||
    lower.includes("not a bot") ||
    lower.includes("skip=authcheck") ||
    lower.includes("blocked the lookup") ||
    (lower.includes("youtube") && lower.includes("403"))
  ) {
    sentence = "YouTube blocked the lookup.";
  } else if (lower.includes("403") || lower.includes("forbidden") || lower.includes("was refused")) {
    sentence = "The lookup was refused.";
  } else {
    sentence = body
      .replace(/\s*\(caused by[\s\S]*$/i, "")
      .replace(/\[youtube(?::\w+)?\]\s*/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (sentence.length > 140) sentence = `${sentence.slice(0, 137).trimEnd()}…`;
  }
  if (!sentence) sentence = "The lookup failed.";
  return who ? `${who}: ${sentence}` : sentence;
}

export function lookupFailure(stderr) {
  const lines = String(stderr || "").split(/\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].startsWith("error\t")) return presentLookupError(lines[i].slice("error\t".length).trim());
  }
  return "";
}

function parsePayload(stdout) {
  const lines = String(stdout || "").trim().split(/\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(lines[i]);
    } catch {
      // yt-dlp or the helper may write logs; the payload is the last JSON line.
    }
  }
  throw new BracketVodError("The video lookup returned nothing");
}

function defaultIo(onStatus) {
  const dir = path.join(DATA_DIR, "scratch", "bracket-vods");
  fs.mkdirSync(path.join(dir, "meta"), { recursive: true });
  async function call(args, timeoutMs) {
    let lastPercent = -1;
    const stdout = await run(pythonBin(), ["-m", "server.vods.bracket_scan", ...args], {
      timeoutMs,
      onStderr(line) {
        if (!line.startsWith("status\t")) return;
        const message = line.slice("status\t".length).trim();
        const match = message.match(/(\d+(?:\.\d+)?)%/);
        if (match) {
          const bucket = Math.floor(Number(match[1]) / 5);
          if (bucket === lastPercent) return;
          lastPercent = bucket;
        }
        onStatus(message);
      },
    });
    return parsePayload(stdout);
  }
  return {
    list: (url) => call(["--list", url], 120_000),
    async meta(url) {
      const file = path.join(dir, "meta", `${videoKey(url).replace(/[^a-z0-9_-]+/gi, "_")}.json`);
      try {
        const stat = fs.statSync(file);
        if (Date.now() - stat.mtimeMs < 6 * 60 * 60 * 1000) {
          const cached = JSON.parse(fs.readFileSync(file, "utf8"));
          if (cached?.duration) return cached;
        }
      } catch {
        // Cache miss is the normal first lookup.
      }
      const probe = await call(["--meta-only", url], 180_000);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(probe));
      return probe;
    },
    scan: (url, { interval } = {}) =>
      call(
        ["--scan", url, "--interval", String(interval || SCAN_INTERVAL_SECONDS), "--work-dir", dir],
        3 * 60 * 60 * 1000,
      ),
  };
}

export async function buildBracketVodPlan({ id, slug, scan = true, videoUrl = "", onStatus, io } = {}) {
  if (onStatus) onStatus("Reading the bracket on start.gg…");
  const loaded = await loadBracket({ id, slug });
  return planLoaded(loaded, { scan, videoUrl, onStatus, io });
}
