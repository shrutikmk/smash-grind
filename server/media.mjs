#!/usr/bin/env node
// Local media + notes store for Smash Grind.
//
// POST   /api/media          raw body + X-Filename; returns { id, url, mime, name, size }
// POST   /api/media/from-url { url } Discord CDN/media attachment → local file
// GET    /api/media/:id      file bytes (Range supported for video seeking)
// DELETE /api/media/:id      remove an uploaded file
// GET    /api/store          all fighter documents under data/notes/
// PUT    /api/store          bulk write { documents: { id: doc } }
// GET    /api/store/:id      one fighter document
// PUT    /api/store/:id      write one fighter document
// DELETE /api/store/:id      remove a fighter document
// GET    /api/startgg/schedule  upcoming + recent events (?refresh=1 bypasses cache)
// PUT    /api/startgg/dismissed  persist hidden recent-event ids { ids: string[] }
// GET    /api/catalog/matchup   Smasharchives + YouTube + start.gg VODs
//                               (?q=player or search, ?refresh=1)
// POST   /api/bracket-vods      NDJSON. Body { id, slug, scan? }. Finds the
//                               bracket stream and per-set timestamps.
// GET    /api/stats/lab                 practice inbox / per-main drills / routines
// PUT    /api/stats/lab                 save practice lab JSON
// GET    /api/stats/character-winrates  personal Ultimate winrate vs characters (?venue= ?year= ?from= ?to=)
// GET    /api/stats/player-winrates     personal Ultimate winrate vs players (?venue= ?year= ?from= ?to=)
// GET    /api/stats/players/:id         H2H set history vs one player (?venue= ?year= ?from= ?to=)
// GET    /api/stats/characters/:slug    H2H set history vs one character (?venue= ?year= ?from= ?to=)
// GET    /api/stats/tournament-sets     sets you played at one event (?id= and/or ?slug=; ?refresh=1 live scrape)
// PUT    /api/stats/players/:id/pin     { pinned: boolean }
// PUT    /api/stats/players/:id/characters  characters they play { slugs: string[] }
// PUT    /api/stats/players/:id/alts    merge another account { altId }
// DELETE /api/stats/players/:id/alts/:altId  split that account back out
// GET    /api/stats/sync        current start.gg stats sync status
// POST   /api/stats/sync        start a background sync { refresh?: boolean, deep?: boolean, catchup?: boolean }
// GET    /api/stats/cache       opponent-history coverage + persisted job
// GET    /api/hekate/latest     latest CTCaer/hekate release (tag, Nyx, .bin link)
// GET    /api/hekate/payload    that release's hekate_ctcaer_*.bin
// GET    /api/health
//
// Files live under data/media/{kind}/{ab}/{id}{ext}; notes under data/notes/{id}.json.
// Env: SMASH_GRIND_MEDIA_HOST (127.0.0.1), SMASH_GRIND_MEDIA_PORT (5191),
//      SMASH_GRIND_DATA_DIR / SMASH_GRIND_MEDIA_DIR / SMASH_GRIND_NOTES_DIR,
//      STARTGG_API_TOKEN or STARTGG_API_KEY / SMASH_GRIND_STARTGG_USER
//      (schedule rail; $ROOT/.env, else ../norcal-smash-pr-maker/.env)
import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { filenameFromDiscordUrl, isDiscordMediaUrl, normalizePastedUrl } from "./discordurl.mjs";
import {
  DATA_DIR,
  MEDIA_DIR,
  NOTES_DIR,
  SAFE_STORE_ID,
  deleteMedia,
  deleteNoteDoc,
  ensureLayout,
  extFor,
  findMedia,
  kindFromMime,
  listNoteDocs,
  mediaDest,
  migrateLegacyMedia,
  readMeta,
  readNoteDoc,
  writeMeta,
  writeNoteDoc,
} from "./localstore.mjs";
import { CatalogError, fetchMatchup } from "./smasharchives.mjs";
import { fetchSchedule, StartggError, writeDismissedIds } from "./startgg.mjs";
import { handleStatsRequest } from "./stats/api.mjs";
import { resumeBackgroundJobs } from "./stats/sync.mjs";
import { fetchLatestHekate, readLatestHekateBin } from "./hekate.mjs";
import { BracketVodError, buildBracketVodPlan } from "./bracketVods.mjs";

const HOST = process.env.SMASH_GRIND_MEDIA_HOST || "127.0.0.1";
const PORT = Number(process.env.SMASH_GRIND_MEDIA_PORT || 5191);
const MAX_BYTES = Number(process.env.SMASH_GRIND_MEDIA_MAX_BYTES || 8 * 1024 * 1024 * 1024);
const COACH_PORT = Number(process.env.SMASH_GRIND_COACH_PORT || 5195);
const DISCORD_PORT = Number(process.env.SMASH_GRIND_DISCORD_PORT || 5196);

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp"]);
const VIDEO_EXT = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv", ".ogv"]);

/** Debounced coach reindex after note saves (does not block the response). */
const reindexTimers = new Map();
function scheduleCoachReindex(storeId) {
  if (!storeId || !SAFE_STORE_ID.test(storeId)) return;
  const prev = reindexTimers.get(storeId);
  if (prev) clearTimeout(prev);
  reindexTimers.set(
    storeId,
    setTimeout(() => {
      reindexTimers.delete(storeId);
      const body = JSON.stringify({ store_id: storeId });
      const req = http.request(
        {
          host: "127.0.0.1",
          port: COACH_PORT,
          path: "/api/coach/reindex",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          },
          timeout: 5000,
        },
        (res) => {
          res.resume();
        },
      );
      req.on("error", () => {});
      req.write(body);
      req.end();
    }, 800),
  );
}

/** Debounced Discord thread update after note saves (does not block the response). */
const discordTimers = new Map();
function scheduleDiscordSync(storeId) {
  if (!storeId || !SAFE_STORE_ID.test(storeId)) return;
  const prev = discordTimers.get(storeId);
  if (prev) clearTimeout(prev);
  discordTimers.set(
    storeId,
    setTimeout(() => {
      discordTimers.delete(storeId);
      const body = JSON.stringify({ store_id: storeId });
      const req = http.request(
        {
          host: "127.0.0.1",
          port: DISCORD_PORT,
          path: "/api/discord/sync",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          },
          timeout: 5000,
        },
        (res) => {
          res.resume();
        },
      );
      req.on("error", () => {});
      req.write(body);
      req.end();
    }, 400),
  );
}

ensureLayout();
const migrated = migrateLegacyMedia();
if (migrated) {
  console.log(`Migrated ${migrated} legacy media file(s) into data/media/{kind}/{shard}/`);
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readJsonBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.destroy();
        const err = new Error("payload too large");
        err.status = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8") || "{}";
        resolve(JSON.parse(text));
      } catch {
        const err = new Error("invalid json");
        err.status = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sanitizeName(raw) {
  const base = String(raw || "upload").replace(/\\/g, "/").split("/").pop() || "upload";
  return base.replace(/[^\w.\- ()]+/g, "_").slice(0, 180) || "upload";
}

function extOf(name) {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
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

function sendFile(req, res, filePath, mime) {
  const stat = fs.statSync(filePath);
  const isHead = req.method === "HEAD";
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
    if (isHead) {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end: safeEnd }).pipe(res);
    return;
  }
  res.writeHead(200, {
    "Content-Length": stat.size,
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  if (isHead) {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

const DISCORD_FETCH_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  Accept: "*/*",
  Referer: "https://discord.com/",
};

function persistIncomingStream(readable, { name, mime }) {
  return new Promise((resolve, reject) => {
    const resolvedMime = resolveMime(mime, name);
    if (!isAllowed(resolvedMime, name)) {
      const err = new Error("that Discord link is not an image or video");
      err.status = 415;
      reject(err);
      return;
    }
    const id = crypto.randomUUID().replaceAll("-", "");
    const kind = kindFromMime(resolvedMime, name);
    const ext = extFor(name, resolvedMime) || (kind === "images" ? ".png" : ".mp4");
    const dest = mediaDest(id, kind, ext);
    const ws = fs.createWriteStream(dest.file);
    let size = 0;
    let limited = false;

    readable.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES && !limited) {
        limited = true;
        readable.destroy();
        ws.destroy();
        fs.unlink(dest.file, () => {});
      }
    });
    readable.on("error", (err) => {
      ws.destroy();
      fs.unlink(dest.file, () => {});
      reject(err);
    });
    ws.on("error", (err) => {
      readable.destroy();
      fs.unlink(dest.file, () => {});
      reject(err);
    });
    ws.on("finish", () => {
      if (limited) {
        const err = new Error("file too large");
        err.status = 413;
        reject(err);
        return;
      }
      try {
        writeMeta(id, dest.file, {
          id,
          kind,
          name,
          mime: resolvedMime,
          size,
          rel: dest.file.slice(MEDIA_DIR.length + 1),
          createdAt: new Date().toISOString(),
        });
      } catch (err) {
        reject(err);
        return;
      }
      resolve({ id, url: `/api/media/${id}`, mime: resolvedMime, name, size, kind });
    });
    readable.pipe(ws);
  });
}

async function ingestDiscordUrl(rawUrl) {
  const url = normalizePastedUrl(rawUrl);
  if (!isDiscordMediaUrl(url)) {
    const err = new Error("paste a Discord media link (cdn.discordapp.com or media.discordapp.net)");
    err.status = 400;
    throw err;
  }

  let res;
  try {
    res = await fetch(url, {
      headers: DISCORD_FETCH_HEADERS,
      redirect: "follow",
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    const err = new Error("could not reach Discord — check the link and try again");
    err.status = 502;
    throw err;
  }

  if (!res.ok) {
    const expired = res.status === 401 || res.status === 403 || res.status === 404;
    const err = new Error(
      expired ? "that Discord link expired — copy it again from Discord" : `Discord returned ${res.status}`,
    );
    err.status = 502;
    throw err;
  }
  if (!res.body) {
    const err = new Error("Discord returned an empty file");
    err.status = 502;
    throw err;
  }

  const contentType = String(res.headers.get("content-type") || "")
    .split(";")[0]
    .trim();
  const name = sanitizeName(filenameFromDiscordUrl(url));
  let mime = resolveMime(contentType, name);
  if (mime === "application/octet-stream") mime = "video/mp4";
  return persistIncomingStream(Readable.fromWeb(res.body), { name, mime });
}

function handleFromUrl(req, res) {
  readJsonBody(req, 64 * 1024)
    .then((body) => ingestDiscordUrl(body?.url))
    .then((payload) => json(res, 201, payload))
    .catch((err) => {
      if (!res.headersSent) {
        json(res, err.status || 502, { error: err.message || "download failed" });
      }
    });
}

function handleUpload(req, res) {
  const name = sanitizeName(req.headers["x-filename"] || "upload");
  const mime = resolveMime(String(req.headers["content-type"] || ""), name);
  if (!isAllowed(mime, name)) {
    json(res, 415, { error: "unsupported type — use an image or video file" });
    return;
  }

  const id = crypto.randomUUID().replaceAll("-", "");
  const kind = kindFromMime(mime, name);
  const ext = extFor(name, mime);
  const dest = mediaDest(id, kind, ext);
  const ws = fs.createWriteStream(dest.file);
  let size = 0;
  let limited = false;

  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BYTES && !limited) {
      limited = true;
      req.destroy();
      ws.destroy();
      fs.unlink(dest.file, () => {});
    }
  });
  req.pipe(ws);
  req.on("error", () => {
    ws.destroy();
    fs.unlink(dest.file, () => {});
  });
  ws.on("error", () => {
    if (!res.headersSent) json(res, 500, { error: "failed to write file" });
  });
  ws.on("finish", () => {
    if (limited) {
      json(res, 413, { error: "file too large" });
      return;
    }
    try {
      writeMeta(id, dest.file, {
        id,
        kind,
        name,
        mime,
        size,
        rel: dest.file.slice(MEDIA_DIR.length + 1),
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error("[media] writeMeta failed", err);
      if (!res.headersSent) json(res, 500, { error: "failed to write file" });
      return;
    }
    json(res, 201, { id, url: `/api/media/${id}`, mime, name, size, kind });
  });
}

function handleRequest(req, res) {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const route = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "GET" && (route === "/api/health" || route === "/health")) {
    json(res, 200, { ok: true, dataDir: DATA_DIR, mediaDir: MEDIA_DIR, notesDir: NOTES_DIR });
    return;
  }

  if (req.method === "GET" && route === "/api/hekate/latest") {
    fetchLatestHekate()
      .then((info) => json(res, 200, info))
      .catch((err) => {
        json(res, 502, { error: err instanceof Error ? err.message : "Hekate lookup failed" });
      });
    return;
  }

  if (req.method === "GET" && route === "/api/hekate/payload") {
    readLatestHekateBin()
      .then(({ info, bytes }) => {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": bytes.length,
          "Content-Disposition": `attachment; filename="${info.asset.name}"`,
          "Cache-Control": "no-store",
          "X-Hekate-Tag": info.tag,
          "X-Hekate-Asset": info.asset.name,
        });
        res.end(bytes);
      })
      .catch((err) => {
        if (res.headersSent) return;
        json(res, 502, { error: err instanceof Error ? err.message : "Hekate download failed" });
      });
    return;
  }

  if (
    handleStatsRequest(req, url, (status, body) => json(res, status, body), readJsonBody)
  ) {
    return;
  }

  if (req.method === "GET" && route === "/api/startgg/schedule") {
    const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
    fetchSchedule({ refresh })
      .then((payload) => json(res, 200, payload))
      .catch((err) => {
        const status = err instanceof StartggError ? err.status : 502;
        json(res, status, { error: err.message || "start.gg request failed" });
      });
    return;
  }

  if (req.method === "POST" && route === "/api/bracket-vods") {
    readJsonBody(req, 64 * 1024)
      .then(async (body) => {
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        });
        const send = (event) => {
          res.write(`${JSON.stringify(event)}\n`);
        };
        try {
          const plan = await buildBracketVodPlan({
            id: body?.id,
            slug: body?.slug,
            scan: body?.scan !== false,
            videoUrl: typeof body?.videoUrl === "string" ? body.videoUrl : "",
            onStatus: (message) => send({ type: "status", message }),
          });
          send({ type: "done", ...plan });
        } catch (err) {
          const status = err instanceof BracketVodError || err instanceof StartggError ? err.status : 500;
          send({
            type: "error",
            status: status || 500,
            message: err instanceof Error ? err.message : "bracket vod lookup failed",
          });
        }
        res.end();
      })
      .catch((err) => {
        if (!res.headersSent) json(res, err.status || 400, { error: err.message || "invalid json" });
      });
    return;
  }

  if (req.method === "GET" && route === "/api/catalog/matchup") {
    const main = String(url.searchParams.get("main") || "").trim().toLowerCase();
    const vs = String(url.searchParams.get("vs") || "").trim().toLowerCase();
    const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
    const slugOk = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    if (!slugOk.test(main) || !slugOk.test(vs)) {
      json(res, 400, { error: "main and vs must be fighter slugs" });
      return;
    }
    const query = String(url.searchParams.get("q") || url.searchParams.get("query") || "").trim();
    fetchMatchup({ main, vs, query, refresh })
      .then((payload) => json(res, 200, payload))
      .catch((err) => {
        const status = err instanceof CatalogError ? err.status : 502;
        json(res, status, { error: err.message || "catalog request failed" });
      });
    return;
  }

  if (req.method === "PUT" && route === "/api/startgg/dismissed") {
    readJsonBody(req)
      .then((body) => json(res, 200, { ok: true, dismissed: writeDismissedIds(body?.ids) }))
      .catch((err) => json(res, err.status || 400, { error: err.message || "invalid json" }));
    return;
  }

  if (req.method === "GET" && route === "/api/store") {
    json(res, 200, { documents: listNoteDocs() });
    return;
  }

  if (req.method === "PUT" && route === "/api/store") {
    readJsonBody(req)
      .then((body) => {
        const incoming = body?.documents;
        if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
          json(res, 400, { error: "expected { documents: { id: doc } }" });
          return;
        }
        const documents = {};
        for (const [id, raw] of Object.entries(incoming)) {
          documents[id] = writeNoteDoc(id, raw);
          scheduleCoachReindex(id);
          scheduleDiscordSync(id);
        }
        json(res, 200, { ok: true, documents });
      })
      .catch((err) => json(res, err.status || 400, { error: err.message || "invalid json" }));
    return;
  }

  const storeId = /^\/api\/store\/([a-z0-9][a-z0-9_-]{0,79})$/.exec(route);
  if (storeId) {
    const id = storeId[1];
    if (!SAFE_STORE_ID.test(id)) {
      json(res, 400, { error: "invalid store id" });
      return;
    }
    if (req.method === "GET") {
      const doc = readNoteDoc(id);
      if (!doc) {
        json(res, 404, { error: "not found" });
        return;
      }
      json(res, 200, doc);
      return;
    }
    if (req.method === "PUT") {
      readJsonBody(req)
        .then((body) => {
          const doc = writeNoteDoc(id, body);
          scheduleCoachReindex(id);
          scheduleDiscordSync(id);
          json(res, 200, doc);
        })
        .catch((err) => json(res, err.status || 400, { error: err.message || "invalid json" }));
      return;
    }
    if (req.method === "DELETE") {
      const deleted = deleteNoteDoc(id);
      scheduleDiscordSync(id);
      json(res, 200, { ok: true, deleted });
      return;
    }
  }

  if (req.method === "POST" && route === "/api/media") {
    handleUpload(req, res);
    return;
  }

  if (req.method === "POST" && route === "/api/media/from-url") {
    handleFromUrl(req, res);
    return;
  }

  const mediaId = /^\/api\/media\/([a-f0-9]+)$/.exec(route);
  if (req.method === "DELETE" && mediaId) {
    const id = mediaId[1];
    if (!deleteMedia(id) && !findMedia(id)) {
      json(res, 404, { error: "not found" });
      return;
    }
    json(res, 200, { ok: true, deleted: true });
    return;
  }

  if ((req.method === "GET" || req.method === "HEAD") && mediaId) {
    const id = mediaId[1];
    const found = findMedia(id);
    if (!found) {
      json(res, 404, { error: "not found" });
      return;
    }
    const meta = readMeta(id, found.file);
    sendFile(req, res, found.file, meta?.mime || "application/octet-stream");
    return;
  }

  json(res, 404, { error: "not found" });
}

process.on("uncaughtException", (err) => {
  console.error("[media] uncaughtException", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[media] unhandledRejection", reason);
});

const server = http.createServer((req, res) => {
  try {
    handleRequest(req, res);
  } catch (err) {
    console.error(`[media] ${req.method} ${req.url}`, err);
    if (!res.headersSent) {
      json(res, 500, { error: err instanceof Error ? err.message : "internal error" });
    }
  }
});
server.on("error", (err) => {
  console.error(`[media] listen failed: ${err.message}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Smash Grind media on http://${HOST}:${PORT}/  dir=${MEDIA_DIR} notes=${NOTES_DIR}`);
  setTimeout(() => {
    try {
      resumeBackgroundJobs();
    } catch (err) {
      console.warn(`[stats] resume failed: ${err instanceof Error ? err.message : err}`);
    }
  }, 1500);
});
