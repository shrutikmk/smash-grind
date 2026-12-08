import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../localstore.mjs";
import { fetchConfiguredPlayers, gql } from "../startgg.mjs";
import { getMeta, readJob, saveEventStanding, setMeta } from "./db.mjs";

const ULTIMATE_ID = "1386";
const FRESH_MS = 6 * 60 * 60 * 1000;
const PAGE_GAP_MS = 1100;
const MAX_PAGES = 80;

const EVENTS_QUERY = `
query UserPlacements($slug: String!, $userId: ID!, $page: Int!, $perPage: Int!) {
  user(slug: $slug) {
    events(query: { page: $page, perPage: $perPage }) {
      pageInfo { totalPages }
      nodes {
        id
        name
        type
        numEntrants
        videogame { id }
        userEntrant(userId: $userId) {
          standing { placement }
        }
        tournament {
          id
          images { url type }
        }
      }
    }
  }
}
`;

let task = null;
let state = "idle";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asId(value) {
  if (value == null) return "";
  return String(value).trim();
}

function profileImage(images) {
  if (!Array.isArray(images)) return "";
  const profile = images.find((item) => item && item.type === "profile" && item.url);
  const any = images.find((item) => item && item.url);
  return String(profile?.url || any?.url || "");
}

function userSlug(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  return text.startsWith("user/") ? text : `user/${text}`;
}

export function seedSchedulePlacements() {
  const file = path.join(DATA_DIR, "schedule.json");
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return 0;
  }
  const rows = [...(payload?.recent || []), ...(payload?.upcoming || [])];
  let saved = 0;
  for (const tournament of rows) {
    const tournamentId = asId(tournament?.id);
    if (!tournamentId) continue;
    const imageUrl = String(tournament?.imageUrl || "");
    for (const place of tournament?.placements || []) {
      if (place?.videogameId && String(place.videogameId) !== ULTIMATE_ID) continue;
      if (place?.kind === "doubles") continue;
      saved += saveEventStanding({
        tournamentId,
        eventName: place?.eventName || "",
        placement: place?.placement,
        numEntrants: place?.numEntrants,
        imageUrl,
      });
    }
    if (imageUrl && !(tournament?.placements || []).length) {
      saveEventStanding({ tournamentId, imageUrl });
    }
  }
  return saved;
}

function applyEvent(event) {
  const videogameId = asId(event?.videogame?.id);
  if (videogameId && videogameId !== ULTIMATE_ID) return;
  if (Number(event?.type) === 5) return;
  const tournamentId = asId(event?.tournament?.id);
  const placement = Number(event?.userEntrant?.standing?.placement);
  if (!tournamentId || !Number.isFinite(placement) || placement <= 0) return;
  saveEventStanding({
    eventId: asId(event?.id),
    tournamentId,
    eventName: String(event?.name || ""),
    placement,
    numEntrants: event?.numEntrants,
    imageUrl: profileImage(event?.tournament?.images),
  });
}

function syncBusy() {
  const job = readJob();
  return job?.status === "running";
}

async function pullPlacements() {
  const players = await fetchConfiguredPlayers();
  for (const player of players) {
    const slug = userSlug(player.userSlug);
    if (!slug || !player.userId) continue;
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages && page <= MAX_PAGES) {
      if (syncBusy()) return;
      const data = await gql(EVENTS_QUERY, { slug, userId: player.userId, page, perPage: 30 }, { timeoutMs: 30_000 });
      const block = data?.user?.events;
      totalPages = Number(block?.pageInfo?.totalPages) || page;
      for (const event of block?.nodes || []) applyEvent(event);
      page += 1;
      if (page <= totalPages) await sleep(PAGE_GAP_MS);
    }
  }
  setMeta("placementsSyncedAt", String(Date.now()));
}

export function startPlacementSync({ busy = false } = {}) {
  if (task) return "running";
  const at = Number(getMeta("placementsSyncedAt") || 0);
  if (at && Date.now() - at < FRESH_MS) {
    state = "done";
    return "done";
  }
  if (busy || syncBusy()) {
    state = "deferred";
    return "deferred";
  }
  state = "running";
  task = pullPlacements()
    .then(() => {
      state = getMeta("placementsSyncedAt") ? "done" : "deferred";
    })
    .catch((err) => {
      state = "error";
      console.warn(`[stats] placements failed: ${err instanceof Error ? err.message : err}`);
    })
    .finally(() => {
      task = null;
    });
  return "running";
}

export function placementSyncStatus() {
  return state;
}
