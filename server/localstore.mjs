// Project-local library. Durable files stay under data/.
// Layout: data/media/{images|videos|clips}/{ab}/{id}{ext}
//         data/notes/{storeId}.json
// (see data/README.md)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.SMASH_GRIND_DATA_DIR || path.join(PROJECT_ROOT, "data");
export const MEDIA_DIR = process.env.SMASH_GRIND_MEDIA_DIR || path.join(DATA_DIR, "media");
export const NOTES_DIR = process.env.SMASH_GRIND_NOTES_DIR || path.join(DATA_DIR, "notes");

export const MEDIA_KINDS = ["images", "videos", "clips"];
const SAFE_ID = /^[a-f0-9]{8,64}$/;
export const SAFE_STORE_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;

const IMAGE_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
};
const VIDEO_EXT = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/x-m4v",
  ".mkv": "video/x-matroska",
  ".ogv": "video/ogg",
};

export function shard(id) {
  return id.slice(0, 2);
}

export function kindFromMime(mime, name = "", clip = false) {
  if (clip) return "clips";
  const ext = path.extname(name).toLowerCase();
  if (String(mime || "").startsWith("image/") || ext in IMAGE_EXT) return "images";
  return "videos";
}

export function extFor(name, mime = "") {
  const ext = path.extname(name).toLowerCase();
  if (ext in IMAGE_EXT || ext in VIDEO_EXT) return ext;
  const mimeMap = Object.fromEntries(
    [...Object.entries(IMAGE_EXT), ...Object.entries(VIDEO_EXT)].map(([k, v]) => [v, k]),
  );
  return mimeMap[String(mime || "").toLowerCase()] || "";
}

export function ensureLayout() {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  for (const kind of MEDIA_KINDS) {
    fs.mkdirSync(path.join(MEDIA_DIR, kind), { recursive: true });
  }
  fs.mkdirSync(NOTES_DIR, { recursive: true });
}

export function mediaDest(id, kind, ext) {
  const folder = path.join(MEDIA_DIR, kind, shard(id));
  fs.mkdirSync(folder, { recursive: true });
  return {
    file: path.join(folder, `${id}${ext}`),
    meta: path.join(folder, `${id}.json`),
  };
}

export function findMedia(id) {
  if (!SAFE_ID.test(id)) return null;
  const prefix = shard(id);
  for (const kind of MEDIA_KINDS) {
    const folder = path.join(MEDIA_DIR, kind, prefix);
    if (!fs.existsSync(folder)) continue;
    for (const name of fs.readdirSync(folder)) {
      if (name.startsWith(id) && !name.endsWith(".json")) {
        const file = path.join(folder, name);
        if (fs.statSync(file).isFile()) {
          return { file, meta: path.join(folder, `${id}.json`), kind };
        }
      }
    }
  }
  const legacy = path.join(MEDIA_DIR, id);
  if (fs.existsSync(legacy)) {
    return { file: legacy, meta: path.join(MEDIA_DIR, `${id}.json`), kind: null };
  }
  return null;
}

export function readMeta(id, filePath) {
  const metaPath = filePath
    ? path.join(path.dirname(filePath), `${id}.json`)
    : path.join(MEDIA_DIR, `${id}.json`);
  try {
    return JSON.parse(fs.readFileSync(metaPath, "utf8"));
  } catch {
    return null;
  }
}

export function writeMeta(id, filePath, meta) {
  const dest = path.join(path.dirname(filePath), `${id}.json`);
  fs.writeFileSync(dest, JSON.stringify(meta, null, 2));
  return dest;
}

function moveFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch {
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

export function deleteMedia(id) {
  const found = findMedia(id);
  let deleted = false;
  if (found) {
    try {
      fs.unlinkSync(found.file);
      deleted = true;
    } catch {
      /* missing is fine */
    }
    try {
      fs.unlinkSync(found.meta);
      deleted = true;
    } catch {
      /* missing is fine */
    }
  }
  const legacyMeta = path.join(MEDIA_DIR, `${id}.json`);
  if (fs.existsSync(legacyMeta)) {
    fs.unlinkSync(legacyMeta);
    deleted = true;
  }
  return deleted;
}

export function migrateLegacyMedia() {
  ensureLayout();
  if (!fs.existsSync(MEDIA_DIR)) return 0;
  let moved = 0;
  for (const name of fs.readdirSync(MEDIA_DIR)) {
    const src = path.join(MEDIA_DIR, name);
    if (!fs.statSync(src).isFile() || name.endsWith(".json")) continue;
    if (!SAFE_ID.test(name)) continue;
    const meta = readMeta(name, src) || {};
    const kind = kindFromMime(meta.mime || "", meta.name || "");
    const ext = extFor(meta.name || "", meta.mime || "");
    const dest = mediaDest(name, kind, ext);
    if (path.resolve(dest.file) === path.resolve(src)) continue;
    const created =
      meta.createdAt || new Date(fs.statSync(src).mtimeMs).toISOString();
    moveFile(src, dest.file);
    const next = {
      ...meta,
      id: name,
      kind,
      rel: path.relative(MEDIA_DIR, dest.file),
      createdAt: created,
    };
    writeMeta(name, dest.file, next);
    const legacyMeta = path.join(MEDIA_DIR, `${name}.json`);
    if (fs.existsSync(legacyMeta) && path.resolve(legacyMeta) !== path.resolve(dest.meta)) {
      fs.unlinkSync(legacyMeta);
    }
    moved += 1;
  }
  return moved;
}

export function notesPath(id) {
  return path.join(NOTES_DIR, `${id}.json`);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function sanitizeStoreDoc(id, raw) {
  if (!SAFE_STORE_ID.test(id)) return null;
  if (!isPlainObject(raw)) return { id };
  const doc = { id };
  if (typeof raw.updatedAt === "string" && raw.updatedAt.trim()) {
    doc.updatedAt = raw.updatedAt.trim();
  }
  for (const key of ["general", "combos"]) {
    if (typeof raw[key] === "string" && raw[key].trim()) doc[key] = raw[key];
  }
  for (const key of ["matchups", "playerNotes", "vodNotes"]) {
    if (!isPlainObject(raw[key])) continue;
    const next = {};
    for (const [entryId, value] of Object.entries(raw[key])) {
      if (typeof entryId !== "string" || !entryId || typeof value !== "string" || !value.trim()) continue;
      next[entryId] = value;
    }
    if (Object.keys(next).length) doc[key] = next;
  }
  if (Array.isArray(raw.players)) {
    const players = raw.players.filter(
      (item) =>
        isPlainObject(item) && typeof item.id === "string" && item.id && typeof item.name === "string" && item.name,
    );
    if (players.length) doc.players = players.map((item) => ({ id: item.id, name: item.name }));
  }
  if (Array.isArray(raw.vods) && raw.vods.length) {
    doc.vods = raw.vods.filter((item) => isPlainObject(item) && typeof item.id === "string");
  }
  if (Array.isArray(raw.stages) && raw.stages.every((item) => typeof item === "string")) {
    doc.stages = raw.stages;
  }
  return doc;
}

export function storeDocIsEmpty(doc) {
  if (!doc) return true;
  return !(
    doc.general ||
    doc.combos ||
    (doc.matchups && Object.keys(doc.matchups).length) ||
    (doc.players && doc.players.length) ||
    (doc.playerNotes && Object.keys(doc.playerNotes).length) ||
    (doc.vods && doc.vods.length) ||
    (doc.vodNotes && Object.keys(doc.vodNotes).length) ||
    (doc.stages && doc.stages.length)
  );
}

export function readNoteDoc(id) {
  if (!SAFE_STORE_ID.test(id)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(notesPath(id), "utf8"));
    return sanitizeStoreDoc(id, raw);
  } catch {
    return null;
  }
}

export function listNoteDocs() {
  ensureLayout();
  const documents = {};
  if (!fs.existsSync(NOTES_DIR)) return documents;
  for (const name of fs.readdirSync(NOTES_DIR)) {
    if (!name.endsWith(".json") || name.startsWith(".")) continue;
    const id = name.slice(0, -5);
    const doc = readNoteDoc(id);
    if (doc) documents[id] = doc;
  }
  return documents;
}

export function writeNoteDoc(id, raw) {
  const doc = sanitizeStoreDoc(id, raw);
  if (!doc) {
    const err = new Error("invalid store id");
    err.status = 400;
    throw err;
  }
  ensureLayout();
  const dest = notesPath(id);
  if (storeDocIsEmpty(doc)) {
    try {
      fs.unlinkSync(dest);
    } catch {
      /* missing is fine */
    }
    return { id, deleted: true };
  }
  if (!doc.updatedAt) doc.updatedAt = new Date().toISOString();
  const tmp = path.join(NOTES_DIR, `.${id}.json.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(tmp, dest);
  return doc;
}

export function deleteNoteDoc(id) {
  if (!SAFE_STORE_ID.test(id)) return false;
  const dest = notesPath(id);
  if (!fs.existsSync(dest)) return false;
  fs.unlinkSync(dest);
  return true;
}
