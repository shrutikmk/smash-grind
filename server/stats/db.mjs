import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DATA_DIR } from "../localstore.mjs";

export const STATS_DIR = path.join(DATA_DIR, "stats");
export const STATS_DB_PATH = path.join(STATS_DIR, "stats.sqlite");

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  gamer_tag TEXT NOT NULL DEFAULT '',
  prefix TEXT NOT NULL DEFAULT '',
  user_slug TEXT NOT NULL DEFAULT '',
  history_synced_at INTEGER NOT NULL DEFAULT 0,
  history_pages INTEGER NOT NULL DEFAULT 0,
  pinned_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL DEFAULT '',
  start_at INTEGER NOT NULL DEFAULT 0,
  is_online INTEGER
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  videogame_id TEXT NOT NULL DEFAULT '',
  type INTEGER,
  num_entrants INTEGER,
  is_online INTEGER
);

CREATE TABLE IF NOT EXISTS sets (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  tournament_id TEXT NOT NULL,
  completed_at INTEGER NOT NULL DEFAULT 0,
  round_text TEXT NOT NULL DEFAULT '',
  display_score TEXT NOT NULL DEFAULT '',
  dq INTEGER NOT NULL DEFAULT 0,
  me_entrant_id TEXT NOT NULL DEFAULT '',
  opp_entrant_id TEXT NOT NULL DEFAULT '',
  opp_player_id TEXT NOT NULL DEFAULT '',
  me_won INTEGER NOT NULL DEFAULT 0,
  me_character_slug TEXT,
  me_character_name TEXT,
  me_character_source TEXT,
  opp_character_slug TEXT,
  opp_character_name TEXT,
  opp_character_source TEXT
);

CREATE TABLE IF NOT EXISTS character_obs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id TEXT NOT NULL,
  character_slug TEXT NOT NULL,
  character_name TEXT NOT NULL DEFAULT '',
  event_id TEXT NOT NULL DEFAULT '',
  tournament_id TEXT NOT NULL DEFAULT '',
  set_id TEXT NOT NULL DEFAULT '',
  completed_at INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  UNIQUE (player_id, set_id, character_slug, source)
);

CREATE INDEX IF NOT EXISTS idx_sets_opp ON sets(opp_player_id);
CREATE INDEX IF NOT EXISTS idx_sets_event ON sets(event_id);
CREATE INDEX IF NOT EXISTS idx_sets_tournament ON sets(tournament_id);
CREATE INDEX IF NOT EXISTS idx_obs_player ON character_obs(player_id, completed_at);
CREATE INDEX IF NOT EXISTS idx_obs_event ON character_obs(player_id, event_id);

CREATE TABLE IF NOT EXISTS player_coverage (
  player_id TEXT PRIMARY KEY,
  last_page INTEGER NOT NULL DEFAULT 0,
  total_pages INTEGER NOT NULL DEFAULT 0,
  pages_fetched INTEGER NOT NULL DEFAULT 0,
  complete INTEGER NOT NULL DEFAULT 0,
  last_fetched INTEGER NOT NULL DEFAULT 0,
  obs_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS set_fetch_cache (
  player_id TEXT NOT NULL,
  set_id TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, set_id)
);

CREATE INDEX IF NOT EXISTS idx_coverage_complete ON player_coverage(complete);
CREATE INDEX IF NOT EXISTS idx_fetch_player ON set_fetch_cache(player_id);
`;

let db = null;

function ensureColumn(dbh, table, column, spec) {
  const cols = dbh.prepare(`PRAGMA table_info(${table})`).all();
  if (cols.some((col) => String(col.name) === column)) return;
  dbh.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${spec}`);
}

export function openStatsDb() {
  if (db) return db;
  fs.mkdirSync(STATS_DIR, { recursive: true });
  db = new DatabaseSync(STATS_DB_PATH);
  db.exec(SCHEMA);
  ensureColumn(db, "players", "pinned_at", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "players", "characters_set", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "players", "history_pages", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "tournaments", "is_online", "INTEGER");
  ensureColumn(db, "tournaments", "image_url", "TEXT");
  ensureColumn(db, "events", "is_online", "INTEGER");
  ensureColumn(db, "events", "placement", "INTEGER");
  db.exec(`
    CREATE TABLE IF NOT EXISTS player_coverage (
      player_id TEXT PRIMARY KEY,
      last_page INTEGER NOT NULL DEFAULT 0,
      total_pages INTEGER NOT NULL DEFAULT 0,
      pages_fetched INTEGER NOT NULL DEFAULT 0,
      complete INTEGER NOT NULL DEFAULT 0,
      last_fetched INTEGER NOT NULL DEFAULT 0,
      obs_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS set_fetch_cache (
      player_id TEXT NOT NULL,
      set_id TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (player_id, set_id)
    );
    CREATE INDEX IF NOT EXISTS idx_coverage_complete ON player_coverage(complete);
    CREATE INDEX IF NOT EXISTS idx_fetch_player ON set_fetch_cache(player_id);
    CREATE INDEX IF NOT EXISTS idx_sets_tournament ON sets(tournament_id);
    CREATE TABLE IF NOT EXISTS player_alts (
      alt_id TEXT PRIMARY KEY,
      primary_id TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_player_alts_primary ON player_alts(primary_id);
    CREATE TABLE IF NOT EXISTS player_characters (
      player_id TEXT NOT NULL,
      character_slug TEXT NOT NULL,
      character_name TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (player_id, character_slug)
    );
  `);
  return db;
}

export function getMeta(key) {
  const row = openStatsDb().prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return row ? String(row.value) : null;
}

export function setMeta(key, value) {
  openStatsDb()
    .prepare("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, String(value));
}

export function setsPresent(ids) {
  const unique = [...new Set((ids || []).map((id) => String(id || "").trim()).filter(Boolean))];
  if (!unique.length) return new Set();
  const placeholders = unique.map(() => "?").join(", ");
  const rows = openStatsDb()
    .prepare(`SELECT id FROM sets WHERE id IN (${placeholders})`)
    .all(...unique);
  return new Set(rows.map((row) => String(row.id)));
}

export function upsertPlayer(player) {
  openStatsDb()
    .prepare(
      `INSERT INTO players(id, gamer_tag, prefix, user_slug, history_synced_at)
       VALUES(?, ?, ?, ?, COALESCE((SELECT history_synced_at FROM players WHERE id = ?), 0))
       ON CONFLICT(id) DO UPDATE SET
         gamer_tag = excluded.gamer_tag,
         prefix = excluded.prefix,
         user_slug = CASE WHEN excluded.user_slug != '' THEN excluded.user_slug ELSE players.user_slug END`,
    )
    .run(
      player.id,
      player.gamerTag || "",
      player.prefix || "",
      player.userSlug || "",
      player.id,
    );
}

export function markPlayerHistorySynced(playerId, pages = 0, at = Math.floor(Date.now() / 1000)) {
  openStatsDb()
    .prepare("UPDATE players SET history_synced_at = ?, history_pages = ? WHERE id = ?")
    .run(at, Number(pages) || 0, playerId);
}

export function playerHistorySyncedAt(playerId) {
  const row = openStatsDb().prepare("SELECT history_synced_at FROM players WHERE id = ?").get(playerId);
  return row ? Number(row.history_synced_at) || 0 : 0;
}

export function onlineInt(value) {
  if (value === true || value === 1 || value === "1" || value === 1n) return 1;
  if (value === false || value === 0 || value === "0" || value === 0n) return 0;
  return null;
}

export function venueOf(row) {
  const flag = onlineInt(row?.event_is_online ?? row?.is_online ?? row?.tournament_is_online);
  if (flag === 1) return "online";
  if (flag === 0) return "offline";
  return "unknown";
}

export function upsertTournament(row) {
  const isOnline = onlineInt(row.isOnline);
  openStatsDb()
    .prepare(
      `INSERT INTO tournaments(id, name, slug, start_at, is_online) VALUES(?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         slug = excluded.slug,
         start_at = excluded.start_at,
         is_online = COALESCE(excluded.is_online, tournaments.is_online)`,
    )
    .run(row.id, row.name || "", row.slug || "", row.startAt || 0, isOnline);
}

export function upsertEvent(row) {
  const isOnline = onlineInt(row.isOnline);
  openStatsDb()
    .prepare(
      `INSERT INTO events(id, tournament_id, name, videogame_id, type, num_entrants, is_online)
       VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         tournament_id = excluded.tournament_id,
         name = excluded.name,
         videogame_id = excluded.videogame_id,
         type = excluded.type,
         num_entrants = excluded.num_entrants,
         is_online = COALESCE(excluded.is_online, events.is_online)`,
    )
    .run(
      row.id,
      row.tournamentId,
      row.name || "",
      row.videogameId || "",
      row.type ?? null,
      row.numEntrants ?? null,
      isOnline,
    );
}

export function listTournamentsMissingOnline() {
  return openStatsDb()
    .prepare("SELECT id, slug, name FROM tournaments WHERE is_online IS NULL")
    .all();
}

export function listEventsMissingOnline() {
  return openStatsDb()
    .prepare("SELECT id, name, tournament_id FROM events WHERE is_online IS NULL")
    .all();
}

export function setTournamentOnline(id, isOnline) {
  const flag = onlineInt(isOnline);
  if (flag == null) return 0;
  const dbh = openStatsDb();
  const result = dbh.prepare("UPDATE tournaments SET is_online = ? WHERE id = ?").run(flag, id);
  dbh.prepare("UPDATE events SET is_online = COALESCE(is_online, ?) WHERE tournament_id = ?").run(flag, id);
  return Number(result.changes) || 0;
}

export function setEventOnline(id, isOnline) {
  const flag = onlineInt(isOnline);
  if (flag == null) return 0;
  const result = openStatsDb().prepare("UPDATE events SET is_online = ? WHERE id = ?").run(flag, id);
  return Number(result.changes) || 0;
}

export function saveEventStanding({ eventId, tournamentId, eventName, placement, numEntrants, imageUrl }) {
  const dbh = openStatsDb();
  const place = Number(placement);
  const entrants = Number(numEntrants);
  const placeVal = Number.isFinite(place) && place > 0 ? place : null;
  const entrantsVal = Number.isFinite(entrants) && entrants > 0 ? entrants : null;
  if (imageUrl && tournamentId) {
    dbh.prepare("UPDATE tournaments SET image_url = ? WHERE id = ?").run(String(imageUrl), String(tournamentId));
  }
  if (!placeVal) return 0;
  if (eventId) {
    const byId = dbh
      .prepare("UPDATE events SET placement = ?, num_entrants = COALESCE(?, num_entrants) WHERE id = ?")
      .run(placeVal, entrantsVal, String(eventId));
    if (Number(byId.changes) > 0) return Number(byId.changes);
  }
  if (tournamentId && eventName) {
    const byName = dbh
      .prepare(
        "UPDATE events SET placement = ?, num_entrants = COALESCE(?, num_entrants) WHERE tournament_id = ? AND name = ?",
      )
      .run(placeVal, entrantsVal, String(tournamentId), String(eventName));
    if (Number(byName.changes) > 0) return Number(byName.changes);
  }
  if (!tournamentId) return 0;
  const events = dbh
    .prepare(
      `SELECT id FROM events
       WHERE tournament_id = ?
         AND (videogame_id = '1386' OR videogame_id = '')
         AND IFNULL(type, 1) != 5`,
    )
    .all(String(tournamentId));
  if (events.length !== 1) return 0;
  const only = dbh
    .prepare("UPDATE events SET placement = ?, num_entrants = COALESCE(?, num_entrants) WHERE id = ?")
    .run(placeVal, entrantsVal, events[0].id);
  return Number(only.changes) || 0;
}

const SET_VENUE_SELECT = `COALESCE(e.is_online, t.is_online) AS is_online,
              e.is_online AS event_is_online,
              t.is_online AS tournament_is_online`;

export function upsertSet(row) {
  openStatsDb()
    .prepare(
      `INSERT INTO sets(
         id, event_id, tournament_id, completed_at, round_text, display_score, dq,
         me_entrant_id, opp_entrant_id, opp_player_id, me_won,
         me_character_slug, me_character_name, me_character_source,
         opp_character_slug, opp_character_name, opp_character_source
       ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         event_id = excluded.event_id,
         tournament_id = excluded.tournament_id,
         completed_at = excluded.completed_at,
         round_text = excluded.round_text,
         display_score = excluded.display_score,
         dq = excluded.dq,
         me_entrant_id = excluded.me_entrant_id,
         opp_entrant_id = excluded.opp_entrant_id,
         opp_player_id = excluded.opp_player_id,
         me_won = excluded.me_won,
         me_character_slug = excluded.me_character_slug,
         me_character_name = excluded.me_character_name,
         me_character_source = excluded.me_character_source,
         opp_character_slug = COALESCE(excluded.opp_character_slug, sets.opp_character_slug),
         opp_character_name = COALESCE(excluded.opp_character_name, sets.opp_character_name),
         opp_character_source = COALESCE(excluded.opp_character_source, sets.opp_character_source)`,
    )
    .run(
      row.id,
      row.eventId,
      row.tournamentId,
      row.completedAt || 0,
      row.roundText || "",
      row.displayScore || "",
      row.dq ? 1 : 0,
      row.meEntrantId || "",
      row.oppEntrantId || "",
      row.oppPlayerId || "",
      row.meWon ? 1 : 0,
      row.meCharacterSlug ?? null,
      row.meCharacterName ?? null,
      row.meCharacterSource ?? null,
      row.oppCharacterSlug ?? null,
      row.oppCharacterName ?? null,
      row.oppCharacterSource ?? null,
    );
}

export function insertCharacterObs(row) {
  openStatsDb()
    .prepare(
      `INSERT OR IGNORE INTO character_obs(
         player_id, character_slug, character_name, event_id, tournament_id, set_id, completed_at, source
       ) VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.playerId,
      row.characterSlug,
      row.characterName || "",
      row.eventId || "",
      row.tournamentId || "",
      row.setId || "",
      row.completedAt || 0,
      row.source,
    );
}

export function listSetsForWinrate() {
  return openStatsDb()
    .prepare(
      `SELECT s.id, s.event_id, s.tournament_id, s.completed_at, s.dq, s.me_won, s.opp_player_id,
              s.opp_character_slug, s.opp_character_name, s.opp_character_source,
              ${SET_VENUE_SELECT}
       FROM sets s
       LEFT JOIN events e ON e.id = s.event_id
       LEFT JOIN tournaments t ON t.id = s.tournament_id
       WHERE s.dq = 0 AND s.opp_player_id != ''`,
    )
    .all();
}

export function listSetsMissingOppCharacter() {
  return openStatsDb()
    .prepare(
      `SELECT id, event_id, tournament_id, completed_at, opp_player_id
       FROM sets
       WHERE dq = 0 AND opp_player_id != ''
         AND (opp_character_source IS NULL OR opp_character_source = '' OR opp_character_source = 'unknown')`,
    )
    .all();
}

export function clearInferredCharacters() {
  openStatsDb()
    .prepare(
      `UPDATE sets
       SET opp_character_slug = NULL, opp_character_name = NULL, opp_character_source = NULL
       WHERE opp_character_source IS NULL OR opp_character_source != 'reported'`,
    )
    .run();
}

export function listOpponentIdsNeedingHistory(minPages) {
  return openStatsDb()
    .prepare(
      `SELECT DISTINCT s.opp_player_id AS id
       FROM sets s
       LEFT JOIN players p ON p.id = s.opp_player_id
       WHERE s.dq = 0 AND s.opp_player_id != ''
         AND (s.opp_character_source IS NULL OR s.opp_character_source = '' OR s.opp_character_source = 'unknown')
         AND COALESCE(p.history_pages, 0) < ?`,
    )
    .all(minPages)
    .map((row) => String(row.id));
}

export function getPlayerCoverage(playerId) {
  return openStatsDb().prepare("SELECT * FROM player_coverage WHERE player_id = ?").get(playerId) || null;
}

export function upsertPlayerCoverage(row) {
  const at = Math.floor(Date.now() / 1000);
  openStatsDb()
    .prepare(
      `INSERT INTO player_coverage(
         player_id, last_page, total_pages, pages_fetched, complete, last_fetched, obs_count
       ) VALUES(?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(player_id) DO UPDATE SET
         last_page = excluded.last_page,
         total_pages = excluded.total_pages,
         pages_fetched = player_coverage.pages_fetched + 1,
         complete = excluded.complete,
         last_fetched = excluded.last_fetched,
         obs_count = player_coverage.obs_count + excluded.obs_count`,
    )
    .run(
      row.playerId,
      Number(row.lastPage) || 0,
      Number(row.totalPages) || 0,
      row.complete ? 1 : 0,
      at,
      Number(row.obsDelta) || 0,
    );
}

export function recordFetchedSets(playerId, setIds) {
  const stmt = openStatsDb().prepare(
    "INSERT OR IGNORE INTO set_fetch_cache(player_id, set_id, fetched_at) VALUES(?, ?, ?)",
  );
  const at = Math.floor(Date.now() / 1000);
  for (const setId of setIds || []) {
    if (setId) stmt.run(playerId, String(setId), at);
  }
}

export function listOpponentsNeedingCoverage(mePlayerId) {
  return openStatsDb()
    .prepare(
      `SELECT DISTINCT s.opp_player_id AS id,
              COALESCE(c.last_page, 0) AS last_page,
              COALESCE(c.total_pages, 0) AS total_pages
       FROM sets s
       LEFT JOIN player_coverage c ON c.player_id = s.opp_player_id
       WHERE s.dq = 0 AND s.opp_player_id != '' AND s.opp_player_id != ?
         AND COALESCE(c.complete, 0) = 0
       ORDER BY COALESCE(c.last_page, 0) DESC, s.opp_player_id`,
    )
    .all(mePlayerId || "")
    .map((row) => ({
      id: String(row.id),
      lastPage: Number(row.last_page) || 0,
      totalPages: Number(row.total_pages) || 0,
    }));
}

export function coverageSummary() {
  const row = openStatsDb()
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN complete = 1 THEN 1 ELSE 0 END), 0) AS complete,
         COALESCE(SUM(CASE WHEN complete = 0 THEN 1 ELSE 0 END), 0) AS pending,
         COALESCE(SUM(pages_fetched), 0) AS pages
       FROM player_coverage`,
    )
    .get();
  return {
    complete: Number(row?.complete) || 0,
    pending: Number(row?.pending) || 0,
    pages: Number(row?.pages) || 0,
  };
}

export function persistJob(job) {
  setMeta("statsJob", JSON.stringify({ ...job, updatedAt: Date.now() }));
}

export function readJob() {
  try {
    const raw = JSON.parse(getMeta("statsJob") || "null");
    return raw && typeof raw === "object" ? raw : null;
  } catch {
    return null;
  }
}

export function inferSetsForOpponent(playerId, guess) {
  if (!guess?.slug) return 0;
  const result = openStatsDb()
    .prepare(
      `UPDATE sets
       SET opp_character_slug = ?, opp_character_name = ?, opp_character_source = ?
       WHERE dq = 0 AND opp_player_id = ?
         AND (opp_character_source IS NULL OR opp_character_source = '' OR opp_character_source = 'unknown')`,
    )
    .run(guess.slug, guess.name || guess.slug, guess.source || "history", playerId);
  return Number(result.changes) || 0;
}

export function mostPlayedCharacters() {
  const rows = openStatsDb()
    .prepare(
      `SELECT player_id, character_slug, character_name, COUNT(*) AS n
       FROM character_obs
       GROUP BY player_id, character_slug
       ORDER BY n DESC`,
    )
    .all();
  const best = new Map();
  for (const row of rows) {
    const id = String(row.player_id);
    if (best.has(id)) continue;
    best.set(id, {
      slug: String(row.character_slug || ""),
      name: String(row.character_name || row.character_slug || ""),
    });
  }
  return best;
}

export function observationsForPlayer(playerId) {
  return openStatsDb()
    .prepare(
      `SELECT character_slug, character_name, event_id, tournament_id, completed_at, source
       FROM character_obs WHERE player_id = ?`,
    )
    .all(playerId);
}

export function updateSetOppCharacter(setId, slug, name, source) {
  openStatsDb()
    .prepare(
      `UPDATE sets SET opp_character_slug = ?, opp_character_name = ?, opp_character_source = ? WHERE id = ?`,
    )
    .run(slug, name, source, setId);
}

export function listPlayers() {
  return openStatsDb()
    .prepare("SELECT id, gamer_tag, prefix, user_slug, pinned_at, characters_set FROM players")
    .all();
}

export function getPlayer(playerId) {
  return openStatsDb()
    .prepare("SELECT id, gamer_tag, prefix, user_slug, pinned_at, characters_set FROM players WHERE id = ?")
    .get(playerId);
}

export function listPlayerCharacters() {
  return openStatsDb()
    .prepare(
      `SELECT player_id, character_slug, character_name, position
       FROM player_characters
       ORDER BY player_id ASC, position ASC`,
    )
    .all();
}

export function replacePlayerCharacters(playerId, characters) {
  const dbh = openStatsDb();
  const existing = dbh.prepare("SELECT id FROM players WHERE id = ?").get(playerId);
  if (!existing) return false;
  dbh.exec("BEGIN");
  try {
    writePlayerCharacters(dbh, playerId, characters);
    dbh.prepare("UPDATE players SET characters_set = 1 WHERE id = ?").run(playerId);
    dbh.exec("COMMIT");
  } catch (err) {
    dbh.exec("ROLLBACK");
    throw err;
  }
  return true;
}

function writePlayerCharacters(dbh, playerId, characters) {
  dbh.prepare("DELETE FROM player_characters WHERE player_id = ?").run(playerId);
  const insert = dbh.prepare(
    `INSERT INTO player_characters(player_id, character_slug, character_name, position)
     VALUES(?, ?, ?, ?)`,
  );
  characters.forEach((row, index) => {
    insert.run(playerId, row.slug, row.name || row.slug, index);
  });
}

function absorbPlayerCharacters(dbh, root, alt) {
  const flags = dbh.prepare("SELECT characters_set FROM players WHERE id = ?");
  const rootSet = Number(flags.get(root)?.characters_set) === 1;
  const altSet = Number(flags.get(alt)?.characters_set) === 1;
  if (!rootSet && !altSet) {
    dbh.prepare("DELETE FROM player_characters WHERE player_id = ?").run(alt);
    return;
  }
  const select = dbh.prepare(
    `SELECT character_slug, character_name, position
     FROM player_characters WHERE player_id = ? ORDER BY position ASC`,
  );
  const merged = [];
  const seen = new Set();
  for (const row of [...(rootSet ? select.all(root) : []), ...(altSet ? select.all(alt) : [])]) {
    const slug = String(row.character_slug || "");
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    merged.push({ slug, name: String(row.character_name || slug) });
  }
  dbh.prepare("DELETE FROM player_characters WHERE player_id = ?").run(alt);
  writePlayerCharacters(dbh, root, merged);
  dbh.prepare("UPDATE players SET characters_set = 1 WHERE id = ?").run(root);
  dbh.prepare("UPDATE players SET characters_set = 0 WHERE id = ?").run(alt);
}

export function setPlayerPinned(playerId, pinned) {
  const dbh = openStatsDb();
  const existing = dbh.prepare("SELECT id FROM players WHERE id = ?").get(playerId);
  if (!existing) return false;
  dbh.prepare("UPDATE players SET pinned_at = ? WHERE id = ?").run(pinned ? Math.floor(Date.now() / 1000) : 0, playerId);
  return true;
}

export function listPlayerAlts() {
  return openStatsDb().prepare("SELECT alt_id, primary_id FROM player_alts").all();
}

export function linkPlayerAlt(primaryId, altId) {
  const dbh = openStatsDb();
  const primary = String(primaryId || "");
  const alt = String(altId || "");
  const primaryRow = dbh.prepare("SELECT id, pinned_at FROM players WHERE id = ?").get(primary);
  const altRow = dbh.prepare("SELECT id, pinned_at FROM players WHERE id = ?").get(alt);
  if (!primaryRow || !altRow) return { ok: false, error: "player not found", status: 404 };
  const parentOf = dbh.prepare("SELECT primary_id FROM player_alts WHERE alt_id = ?");
  let root = primary;
  const seen = new Set();
  while (!seen.has(root)) {
    seen.add(root);
    const parent = parentOf.get(root);
    if (!parent) break;
    root = String(parent.primary_id);
  }
  if (!root || root === alt) return { ok: false, error: "that account is already part of this player", status: 400 };

  dbh.exec("BEGIN");
  try {
    dbh.prepare("UPDATE player_alts SET primary_id = ? WHERE primary_id = ? AND alt_id != ?").run(root, alt, root);
    dbh.prepare("DELETE FROM player_alts WHERE alt_id = ? OR alt_id = ?").run(alt, root);
    dbh.prepare("INSERT INTO player_alts(alt_id, primary_id) VALUES(?, ?)").run(alt, root);
    const pinned = dbh
      .prepare(
        `SELECT MAX(pinned_at) AS pinned_at FROM players
         WHERE id = ? OR id IN (SELECT alt_id FROM player_alts WHERE primary_id = ?)`,
      )
      .get(root, root);
    const pinnedAt = Number(pinned?.pinned_at) || 0;
    if (pinnedAt) dbh.prepare("UPDATE players SET pinned_at = ? WHERE id = ?").run(pinnedAt, root);
    dbh.prepare(
      "UPDATE players SET pinned_at = 0 WHERE id IN (SELECT alt_id FROM player_alts WHERE primary_id = ?)",
    ).run(root);
    absorbPlayerCharacters(dbh, root, alt);
    dbh.exec("COMMIT");
  } catch (err) {
    dbh.exec("ROLLBACK");
    throw err;
  }
  return { ok: true, primaryId: root };
}

export function unlinkPlayerAlt(primaryId, altId) {
  const dbh = openStatsDb();
  const row = dbh.prepare("SELECT primary_id FROM player_alts WHERE alt_id = ?").get(String(altId));
  if (!row || String(row.primary_id) !== String(primaryId)) return false;
  dbh.prepare("DELETE FROM player_alts WHERE alt_id = ?").run(String(altId));
  return true;
}

const SETS_VS_PLAYER_SQL = `SELECT s.id, s.completed_at, s.round_text, s.display_score, s.me_won,
              s.me_character_slug, s.me_character_name,
              s.opp_character_slug, s.opp_character_name, s.opp_character_source,
              s.opp_player_id,
              t.name AS tournament_name, t.slug AS tournament_slug, t.start_at,
              ${SET_VENUE_SELECT}
       FROM sets s
       LEFT JOIN events e ON e.id = s.event_id
       LEFT JOIN tournaments t ON t.id = s.tournament_id
       WHERE s.dq = 0 AND s.opp_player_id`;

export function listSetsVsPlayer(playerId) {
  return listSetsVsPlayers([playerId]);
}

export function listSetsVsPlayers(playerIds) {
  const ids = [...new Set((playerIds || []).map((id) => String(id || "")).filter(Boolean))];
  if (!ids.length) return [];
  const marks = ids.map(() => "?").join(", ");
  return openStatsDb()
    .prepare(`${SETS_VS_PLAYER_SQL} IN (${marks}) ORDER BY s.completed_at DESC, s.id DESC`)
    .all(...ids);
}

function slugVariants(raw) {
  const s = String(raw || "").trim();
  if (!s) return [];
  const out = [];
  const add = (value) => {
    if (value && !out.includes(value)) out.push(value);
  };
  add(s);
  if (s.startsWith("tournament/")) add(s.slice("tournament/".length));
  else add(`tournament/${s}`);
  return out;
}

export function findTournament(id, slug) {
  const dbh = openStatsDb();
  const rawId = String(id || "").trim();
  if (rawId) {
    const byId = dbh.prepare("SELECT id, name, slug, start_at, is_online FROM tournaments WHERE id = ?").get(rawId);
    if (byId) return byId;
  }
  for (const value of slugVariants(slug || rawId)) {
    const bySlug = dbh.prepare("SELECT id, name, slug, start_at, is_online FROM tournaments WHERE slug = ?").get(value);
    if (bySlug) return bySlug;
  }
  return null;
}

const TOURNAMENT_SET_SELECT = `SELECT s.id, s.completed_at, s.round_text, s.display_score, s.me_won,
              s.me_character_slug, s.me_character_name,
              s.opp_character_slug, s.opp_character_name, s.opp_character_source,
              s.opp_player_id,
              p.gamer_tag, p.prefix, p.user_slug,
              e.name AS event_name, e.type AS event_type, e.videogame_id, e.num_entrants,
              t.id AS tournament_row_id, t.name AS tournament_name, t.slug AS tournament_slug, t.start_at,
              ${SET_VENUE_SELECT}
       FROM sets s
       LEFT JOIN events e ON e.id = s.event_id
       LEFT JOIN tournaments t ON t.id = s.tournament_id
       LEFT JOIN players p ON p.id = s.opp_player_id`;

export function listSetsForTournament(id, slug) {
  const dbh = openStatsDb();
  const tourney = findTournament(id, slug);
  const ids = [];
  const addId = (value) => {
    const text = String(value || "").trim();
    if (text && !ids.includes(text)) ids.push(text);
  };
  addId(tourney?.id);
  addId(id);
  if (ids.length) {
    const placeholders = ids.map(() => "?").join(", ");
    return dbh
      .prepare(
        `${TOURNAMENT_SET_SELECT}
         WHERE s.dq = 0 AND s.opp_player_id != '' AND s.tournament_id IN (${placeholders})
         ORDER BY s.completed_at ASC, s.id ASC`,
      )
      .all(...ids);
  }
  const slugs = slugVariants(slug);
  if (!slugs.length) return [];
  const placeholders = slugs.map(() => "?").join(", ");
  return dbh
    .prepare(
      `${TOURNAMENT_SET_SELECT}
       WHERE s.dq = 0 AND s.opp_player_id != '' AND t.slug IN (${placeholders})
       ORDER BY s.completed_at ASC, s.id ASC`,
    )
    .all(...slugs);
}

export function listActivitySets() {
  return openStatsDb()
    .prepare(
      `SELECT s.id, s.completed_at, s.round_text, s.display_score, s.me_won,
              s.me_character_slug, s.me_character_name,
              s.opp_character_slug, s.opp_character_name,
              s.opp_player_id, s.event_id, s.tournament_id,
              p.gamer_tag, p.prefix,
              e.name AS event_name, e.num_entrants, e.placement,
              t.name AS tournament_name, t.slug AS tournament_slug, t.start_at, t.image_url,
              ${SET_VENUE_SELECT}
       FROM sets s
       LEFT JOIN events e ON e.id = s.event_id
       LEFT JOIN tournaments t ON t.id = s.tournament_id
       LEFT JOIN players p ON p.id = s.opp_player_id
       WHERE s.dq = 0 AND s.opp_player_id != ''
       ORDER BY s.completed_at ASC, s.id ASC`,
    )
    .all();
}

export function listSetsWithOpponents() {
  return openStatsDb()
    .prepare(
      `SELECT s.id, s.completed_at, s.round_text, s.display_score, s.me_won,
              s.me_character_slug, s.me_character_name,
              s.opp_character_slug, s.opp_character_name, s.opp_character_source,
              s.opp_player_id,
              p.gamer_tag, p.prefix, p.user_slug,
              t.name AS tournament_name, t.slug AS tournament_slug, t.start_at,
              ${SET_VENUE_SELECT}
       FROM sets s
       LEFT JOIN events e ON e.id = s.event_id
       LEFT JOIN tournaments t ON t.id = s.tournament_id
       LEFT JOIN players p ON p.id = s.opp_player_id
       WHERE s.dq = 0 AND s.opp_player_id != ''
       ORDER BY s.completed_at DESC, s.id DESC`,
    )
    .all();
}

export function statsSummary() {
  const dbh = openStatsDb();
  const sets = dbh.prepare("SELECT COUNT(*) AS n FROM sets WHERE dq = 0").get();
  const reported = dbh
    .prepare("SELECT COUNT(*) AS n FROM sets WHERE dq = 0 AND opp_character_source = 'reported'")
    .get();
  const inferred = dbh
    .prepare(
      "SELECT COUNT(*) AS n FROM sets WHERE dq = 0 AND opp_character_source IN ('same_event', 'history')",
    )
    .get();
  const unknown = dbh
    .prepare(
      "SELECT COUNT(*) AS n FROM sets WHERE dq = 0 AND (opp_character_source IS NULL OR opp_character_source = '' OR opp_character_source = 'unknown')",
    )
    .get();
  const opponents = dbh.prepare("SELECT COUNT(DISTINCT opp_player_id) AS n FROM sets WHERE dq = 0 AND opp_player_id != ''").get();
  const tournaments = dbh.prepare("SELECT COUNT(*) AS n FROM tournaments").get();
  return {
    sets: Number(sets?.n) || 0,
    reported: Number(reported?.n) || 0,
    inferred: Number(inferred?.n) || 0,
    unknown: Number(unknown?.n) || 0,
    opponents: Number(opponents?.n) || 0,
    tournaments: Number(tournaments?.n) || 0,
  };
}
