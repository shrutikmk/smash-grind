#!/usr/bin/env node
// Local media store for Smash Grind notes (images + uploaded VODs).
//
// POST   /api/media          raw body + X-Filename; returns { id, url, mime, name, size }
// GET    /api/media/:id      file bytes (Range supported for video seeking)
// DELETE /api/media/:id      remove an uploaded file
// GET    /api/health
//
// Env: SMASH_GRIND_MEDIA_HOST (127.0.0.1), SMASH_GRIND_MEDIA_PORT (5191),
//      SMASH_GRIND_MEDIA_DIR (defaults to <repo>/data/media)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = process.env.SMASH_GRIND_MEDIA_HOST || "127.0.0.1";
const PORT = Number(process.env.SMASH_GRIND_MEDIA_PORT || 5191);
const MEDIA_DIR = process.env.SMASH_GRIND_MEDIA_DIR || path.join(ROOT, "data", "media");
const MAX_BYTES = Number(process.env.SMASH_GRIND_MEDIA_MAX_BYTES || 8 * 1024 * 1024 * 1024);

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp"]);
const VIDEO_EXT = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv", ".ogv"]);

fs.mkdirSync(MEDIA_DIR, { recursive: true });

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function sanitizeName(raw) {
  const base = path.basename(String(raw || "upload")).replace(/[^\w.\- ()]+/g, "_");
  return base.slice(0, 180) || "upload";
}

function extOf(name) {
  return path.extname(name).toLowerCase();
}

function isAllowed(mime, name) {
  const ext = extOf(name);
  if (mime.startsWith("image/") || mime.startsWith("video/")) return true;
  if (IMAGE_EXT.has(ext) || VIDEO_EXT.has(ext)) return true;
  return false;
}

function resolveMime(mime, name) {
  if (mime && mime !== "application/octet-stream") return mime;
  const ext = extOf(name);
  const map = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v",
    ".mkv": "video/x-matroska",
    ".ogv": "video/ogg",
  };
  return map[ext] || mime || "application/octet-stream";
}

function readMeta(id) {
  const metaPath = path.join(MEDIA_DIR, `${id}.json`);
  try {
    return JSON.parse(fs.readFileSync(metaPath, "utf8"));
  } catch {
    return null;
  }
}

function sendFile(req, res, filePath, mime) {
  const stat = fs.statSync(filePath);
  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (!match) {
      res.writeHead(416);
      res.end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : stat.size - 1;
    if (start > end || start >= stat.size) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    const safeEnd = Math.min(end, stat.size - 1);
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${safeEnd}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": safeEnd - start + 1,
      "Content-Type": mime,
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    fs.createReadStream(filePath, { start, end: safeEnd }).pipe(res);
    return;
  }
  res.writeHead(200, {
    "Content-Length": stat.size,
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  fs.createReadStream(filePath).pipe(res);
}

function handleUpload(req, res) {
  const name = sanitizeName(req.headers["x-filename"] || "upload");
  const mime = resolveMime(String(req.headers["content-type"] || ""), name);
  if (!isAllowed(mime, name)) {
    json(res, 415, { error: "unsupported type — use an image or video file" });
    return;
  }

  const id = crypto.randomUUID().replaceAll("-", "");
  const dest = path.join(MEDIA_DIR, id);
  const ws = fs.createWriteStream(dest);
  let size = 0;
  let limited = false;

  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BYTES && !limited) {
      limited = true;
      req.destroy();
      ws.destroy();
      fs.unlink(dest, () => {});
    }
  });
  req.pipe(ws);
  req.on("error", () => {
    ws.destroy();
    fs.unlink(dest, () => {});
  });
  ws.on("error", () => {
    if (!res.headersSent) json(res, 500, { error: "failed to write file" });
  });
  ws.on("finish", () => {
    if (limited) {
      json(res, 413, { error: "file too large" });
      return;
    }
    fs.writeFileSync(path.join(MEDIA_DIR, `${id}.json`), JSON.stringify({ name, mime, size }));
    json(res, 201, { id, url: `/api/media/${id}`, mime, name, size });
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const route = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "GET" && (route === "/api/health" || route === "/health")) {
    json(res, 200, { ok: true, mediaDir: MEDIA_DIR });
    return;
  }

  if (req.method === "POST" && route === "/api/media") {
    handleUpload(req, res);
    return;
  }

  const mediaId = /^\/api\/media\/([a-f0-9]+)$/.exec(route);
  if (req.method === "DELETE" && mediaId) {
    const id = mediaId[1];
    const filePath = path.join(MEDIA_DIR, id);
    const metaPath = path.join(MEDIA_DIR, `${id}.json`);
    if (!fs.existsSync(filePath) && !fs.existsSync(metaPath)) {
      json(res, 404, { error: "not found" });
      return;
    }
    fs.unlink(filePath, () => {});
    fs.unlink(metaPath, () => {});
    json(res, 200, { ok: true, deleted: true });
    return;
  }

  if (req.method === "GET" && mediaId) {
    const id = mediaId[1];
    const filePath = path.join(MEDIA_DIR, id);
    if (!fs.existsSync(filePath)) {
      json(res, 404, { error: "not found" });
      return;
    }
    const meta = readMeta(id);
    sendFile(req, res, filePath, meta?.mime || "application/octet-stream");
    return;
  }

  json(res, 404, { error: "not found" });
});

server.listen(PORT, HOST, () => {
  console.log(`Smash Grind media on http://${HOST}:${PORT}/  dir=${MEDIA_DIR}`);
});
