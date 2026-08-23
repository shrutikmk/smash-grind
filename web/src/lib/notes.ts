import { scheduleStoreFlush } from "./diskStore";

const PREFIX = "smash-grind.notes";

export type NoteSection = "general" | "combos";

function sectionKey(slug: string, section: NoteSection): string {
  return `${PREFIX}.${slug}.${section}`;
}

function matchupKey(slug: string, opponent: string): string {
  return `${PREFIX}.${slug}.vs.${opponent}`;
}

function vodNoteKey(slug: string, vodId: string): string {
  return `${PREFIX}.${slug}.vod.${vodId}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function looksLikeHtml(value: string): boolean {
  return (
    /<\/(p|h[1-6]|ul|ol|li|blockquote|pre|div|img|table|tr|td|th)>/i.test(value) ||
    /<(img|div|video|table)\s/i.test(value)
  );
}

export function htmlFromLegacyNote(value: string): string {
  if (!value.trim()) return "";
  if (looksLikeHtml(value)) return value;
  return value
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function noteIsEmpty(value: string): boolean {
  if (!value.trim()) return true;
  if (typeof DOMParser === "undefined") {
    return value.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim() === "";
  }
  const doc = new DOMParser().parseFromString(value, "text/html");
  if (doc.querySelector("img, video, iframe, table, [data-video-block], [data-framedata-block]")) return false;
  return (doc.body.textContent ?? "").trim() === "";
}

export function getSectionNote(slug: string, section: NoteSection): string {
  return localStorage.getItem(sectionKey(slug, section)) ?? "";
}

export function setSectionNote(slug: string, section: NoteSection, value: string): void {
  const key = sectionKey(slug, section);
  if (noteIsEmpty(value)) {
    localStorage.removeItem(key);
  } else {
    localStorage.setItem(key, value);
  }
  scheduleStoreFlush(slug);
}

function joinNoteHtml(first: string, second: string, heading: string): string {
  const a = looksLikeHtml(first) ? first : htmlFromLegacyNote(first);
  const b = looksLikeHtml(second) ? second : htmlFromLegacyNote(second);
  return `${a}<h2>${heading}</h2>${b}`;
}

/** One document per fighter. Fold leftover Combos notes in once, then drop that key. */
export function migrateCharacterNote(slug: string): string {
  const general = getSectionNote(slug, "general");
  const combos = getSectionNote(slug, "combos");
  if (noteIsEmpty(combos)) return general;
  const merged = noteIsEmpty(general) ? (looksLikeHtml(combos) ? combos : htmlFromLegacyNote(combos)) : joinNoteHtml(general, combos, "Combos");
  setSectionNote(slug, "general", merged);
  localStorage.removeItem(sectionKey(slug, "combos"));
  scheduleStoreFlush(slug);
  return merged;
}

export function setCharacterNote(slug: string, value: string): void {
  setSectionNote(slug, "general", value);
}

export function getMatchupNote(slug: string, opponent: string): string {
  return localStorage.getItem(matchupKey(slug, opponent)) ?? "";
}

export function setMatchupNote(slug: string, opponent: string, value: string): void {
  const key = matchupKey(slug, opponent);
  if (noteIsEmpty(value)) {
    localStorage.removeItem(key);
  } else {
    localStorage.setItem(key, value);
  }
  scheduleStoreFlush(slug);
}

export function fighterHasNotes(slug: string): boolean {
  const prefix = `${PREFIX}.${slug}.`;
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix) && !noteIsEmpty(localStorage.getItem(key) ?? "")) {
      return true;
    }
  }
  return false;
}

export function matchupHasNotes(slug: string, opponent: string): boolean {
  return !noteIsEmpty(getMatchupNote(slug, opponent));
}

export function getVodNote(slug: string, vodId: string): string {
  return localStorage.getItem(vodNoteKey(slug, vodId)) ?? "";
}

/** Every non-empty VOD review note for this fighter / matchup store. */
export function listVodNotes(slug: string): { vodId: string; html: string }[] {
  const prefix = `${PREFIX}.${slug}.vod.`;
  const found: { vodId: string; html: string }[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const html = localStorage.getItem(key) ?? "";
    if (noteIsEmpty(html)) continue;
    found.push({ vodId: key.slice(prefix.length), html });
  }
  return found;
}

export function setVodNote(slug: string, vodId: string, value: string): void {
  const key = vodNoteKey(slug, vodId);
  if (noteIsEmpty(value)) {
    localStorage.removeItem(key);
  } else {
    localStorage.setItem(key, value);
  }
  scheduleStoreFlush(slug);
}

export function clearVodNote(slug: string, vodId: string): void {
  localStorage.removeItem(vodNoteKey(slug, vodId));
  scheduleStoreFlush(slug);
}

export function notedMatchupSlugs(slug: string): Set<string> {
  const prefix = `${PREFIX}.${slug}.vs.`;
  const found = new Set<string>();
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    if (noteIsEmpty(localStorage.getItem(key) ?? "")) continue;
    found.add(key.slice(prefix.length));
  }
  return found;
}
