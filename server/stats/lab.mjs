import fs from "node:fs";
import path from "node:path";
import { STATS_DIR } from "./db.mjs";

const LAB_FILE = path.join(STATS_DIR, "lab.json");
const MAINS = ["inkling", "terry", "hero"];

function emptyDoc() {
  return {
    inbox: [],
    characters: { inkling: [], terry: [], hero: [] },
    routines: [],
  };
}

function asId(value) {
  const id = String(value || "").trim();
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : "";
}

function asText(value) {
  return String(value ?? "").slice(0, 400);
}

function asItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const id = asId(row.id);
    const text = asText(row.text);
    if (!id) continue;
    out.push({ id, text, done: Boolean(row.done) });
  }
  return out.slice(0, 200);
}

export function normalizeLab(raw) {
  const doc = emptyDoc();
  if (!raw || typeof raw !== "object") return doc;
  doc.inbox = asItems(raw.inbox);
  const chars = raw.characters && typeof raw.characters === "object" ? raw.characters : {};
  for (const slug of MAINS) {
    doc.characters[slug] = asItems(chars[slug]);
  }
  if (Array.isArray(raw.routines)) {
    for (const row of raw.routines.slice(0, 80)) {
      if (!row || typeof row !== "object") continue;
      const id = asId(row.id);
      if (!id) continue;
      const character = MAINS.includes(row.character) ? row.character : "";
      doc.routines.push({
        id,
        title: asText(row.title),
        character,
        steps: asItems(row.steps),
      });
    }
  }
  return doc;
}

export function readLab() {
  try {
    return normalizeLab(JSON.parse(fs.readFileSync(LAB_FILE, "utf8")));
  } catch {
    return emptyDoc();
  }
}

export function writeLab(raw) {
  const doc = normalizeLab(raw);
  fs.mkdirSync(STATS_DIR, { recursive: true });
  const tmp = `${LAB_FILE}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(tmp, LAB_FILE);
  return doc;
}
