// Latest Hekate release from CTCaer/hekate.
// GET /api/hekate/latest   release metadata
// GET /api/hekate/payload  the hekate_ctcaer_*.bin (cached under data/cache/hekate)

import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./localstore.mjs";

export const HEKATE_REPO = "CTCaer/hekate";
export const HEKATE_REPO_URL = "https://github.com/CTCaer/hekate";
const RELEASES_URL = `https://api.github.com/repos/${HEKATE_REPO}/releases/latest`;

/** Standard RCM payload. Skips the 8GB-RAM variant and the Nyx zip. */
const PAYLOAD_BIN = /^hekate_ctcaer_\d+(?:\.\d+)+\.bin$/;
const CACHE_MS = 15 * 60 * 1000;
const MIN_BYTES = 8 * 1024;
const MAX_BYTES = 4 * 1024 * 1024;

let metaCache = null;

export function pickPayloadAsset(assets) {
  if (!Array.isArray(assets)) return null;
  return (
    assets.find((asset) => PAYLOAD_BIN.test(asset?.name || "") && asset.browser_download_url) ||
    null
  );
}

export function describeHekateRelease(release) {
  const asset = pickPayloadAsset(release?.assets);
  if (!asset) return null;
  const nyx = /Nyx\s+v?([\d.]+)/i.exec(release?.name || "");
  return {
    tag: String(release.tag_name || ""),
    name: String(release.name || ""),
    htmlUrl: String(release.html_url || HEKATE_REPO_URL),
    publishedAt: String(release.published_at || ""),
    repoUrl: HEKATE_REPO_URL,
    nyx: nyx ? nyx[1] : null,
    asset: {
      name: asset.name,
      size: Number(asset.size) || 0,
      downloadUrl: asset.browser_download_url,
    },
  };
}

function cacheFile(name) {
  if (!PAYLOAD_BIN.test(name)) {
    throw new Error("refusing unexpected Hekate payload name");
  }
  return path.join(DATA_DIR, "cache", "hekate", name);
}

export async function fetchLatestHekate({ fetchImpl = fetch, now = () => Date.now() } = {}) {
  if (metaCache && now() - metaCache.at < CACHE_MS) return metaCache.value;
  const res = await fetchImpl(RELEASES_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "smash-grind",
    },
  });
  if (!res.ok) {
    throw new Error(`Hekate release lookup failed (${res.status})`);
  }
  const described = describeHekateRelease(await res.json());
  if (!described) {
    throw new Error("Latest Hekate release has no payload .bin");
  }
  metaCache = { at: now(), value: described };
  return described;
}

export function clearHekateCache() {
  metaCache = null;
}

export async function readLatestHekateBin({ fetchImpl = fetch } = {}) {
  const info = await fetchLatestHekate({ fetchImpl });
  const file = cacheFile(info.asset.name);
  if (fs.existsSync(file)) {
    const cached = fs.readFileSync(file);
    if (cached.length >= MIN_BYTES && cached.length <= MAX_BYTES) {
      return { info, bytes: cached };
    }
  }

  const res = await fetchImpl(info.asset.downloadUrl, {
    headers: {
      Accept: "application/octet-stream",
      "User-Agent": "smash-grind",
    },
    redirect: "follow",
  });
  if (!res.ok) {
    throw new Error(`Hekate download failed (${res.status})`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < MIN_BYTES || bytes.length > MAX_BYTES) {
    throw new Error("Unexpected Hekate payload size");
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return { info, bytes };
}
