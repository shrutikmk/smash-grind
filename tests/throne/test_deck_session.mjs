import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DECK_STORAGE_KEY,
  nextStudyId,
  parseDeckSession,
  readDeckSession,
  reconcileSession,
  resetSession,
  startSession,
  stepCard,
  stepPrevious,
  writeDeckSession,
} from "../../web/src/lib/throneDeck.ts";

function player(id, wins, losses, recent = []) {
  const sets = wins + losses;
  return { id, sets, wins, losses, winrate: sets ? wins / sets : 0, recent };
}

const roster = [
  player("hard", 2, 8, ["L", "L", "L", "W", "L"]),
  player("even", 5, 5, ["W", "L", "W", "L"]),
  player("easy", 8, 2, ["W", "W", "W", "L", "W"]),
];

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, value),
  };
}

test("reset starts a new cycle at the first card", () => {
  const moved = stepCard(stepCard(startSession(roster), roster, "done"), roster, "skip");
  const fresh = resetSession(roster);
  assert.ok(moved.index > 0);
  assert.deepEqual(fresh, startSession(roster));
  assert.equal(fresh.index, 0);
  assert.deepEqual(fresh.history, [fresh.history[0]]);
});

test("the next card is who Done reveals", () => {
  const session = startSession(roster);
  const upcoming = nextStudyId(session, roster);
  const done = stepCard(session, roster, "done");
  assert.equal(upcoming, done.history[done.index]);
  assert.notEqual(upcoming, session.history[session.index]);
});

test("previous still previews the card Done will open", () => {
  const started = startSession(roster);
  const later = stepCard(started, roster, "done");
  const back = stepPrevious(later);
  assert.equal(nextStudyId(back, roster), stepCard(back, roster, "done").history.at(-1));
});

test("a saved stack survives a reload when the pinned list is unchanged", () => {
  const storage = memoryStorage();
  const moved = stepCard(startSession(roster), roster, "done");
  writeDeckSession(moved, storage);
  const restored = reconcileSession(readDeckSession(storage), roster);
  assert.equal(storage.getItem(DECK_STORAGE_KEY)?.includes(moved.history.at(-1)), true);
  assert.equal(restored.index, moved.index);
  assert.deepEqual(restored.history, moved.history);
  assert.deepEqual(restored.queue, moved.queue);
});

test("reset then save replaces the stored position", () => {
  const storage = memoryStorage();
  writeDeckSession(stepCard(startSession(roster), roster, "done"), storage);
  const fresh = resetSession(roster);
  writeDeckSession(fresh, storage);
  const restored = reconcileSession(readDeckSession(storage), roster);
  assert.deepEqual(restored, fresh);
});

test("a changed pin list starts over instead of keeping a stale card", () => {
  const stored = stepCard(startSession(roster), roster, "done");
  const nextRoster = roster.filter((row) => row.id !== stored.history[stored.index]);
  const restored = reconcileSession(stored, nextRoster);
  assert.deepEqual(restored, startSession(nextRoster));
});

test("the current card stays when someone else joins the pin list", () => {
  const stored = stepCard(startSession(roster), roster, "done");
  const extra = player("extra", 1, 1, ["W"]);
  const restored = reconcileSession(stored, [...roster, extra]);
  assert.equal(restored.history[restored.index], stored.history[stored.index]);
  assert.notEqual(restored.memberKey, stored.memberKey);
});

test("a saved position is the card you see on the next visit", () => {
  const storage = memoryStorage();
  const moved = stepCard(stepCard(startSession(roster), roster, "done"), roster, "skip");
  writeDeckSession(moved, storage);
  const restored = reconcileSession(readDeckSession(storage), roster);
  assert.equal(restored.history[restored.index], moved.history[moved.index]);
  assert.deepEqual(restored.queue, moved.queue);
});

test("corrupt stored sessions are ignored", () => {
  assert.equal(parseDeckSession(null), null);
  assert.equal(parseDeckSession({ history: ["a"], index: 4, queue: [], memberKey: "a" }), null);
  assert.equal(parseDeckSession({ history: [1], index: 0, queue: [], memberKey: "" }), null);
  const storage = memoryStorage();
  storage.setItem(DECK_STORAGE_KEY, "{");
  assert.equal(readDeckSession(storage), null);
});
