import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addPracticeFor,
  addPracticePartner,
  assignPracticeFor,
  assignPracticePartner,
  clearPracticeFor,
  clearPracticePartner,
  playerNoteTarget,
  readPracticeBoard,
  recentEvents,
  rememberDeskVod,
  removePracticeFor,
  removePracticePartner,
} from "../../web/src/lib/throneDesk.ts";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
    keys: () => [...data.keys()],
  };
}

function match(id, name, slug, me, opp, meWon = me > opp) {
  return {
    id,
    meWon,
    games: me == null ? null : { me, opp },
    tournament: { name, slug },
  };
}

test("recent events keep the last three and the set count", () => {
  const lines = recentEvents([
    match("a", "Luminosity", "lum", 0, 2),
    match("b", "Collision", "col", 2, 1),
    match("c", "Collision", "col", 1, 2),
    match("d", "Summit", "sum", 3, 1),
    match("e", "Genesis", "gen", 2, 0),
  ]);
  assert.deepEqual(
    lines.map((line) => [line.name, line.scores.map((score) => score.text).join(", ")]),
    [
      ["Luminosity", "0–2"],
      ["Collision", "2–1, 1–2"],
      ["Summit", "3–1"],
    ],
  );
});

test("recent events can return the full history", () => {
  const lines = recentEvents(
    [
      match("a", "Luminosity", "lum", 0, 2),
      match("b", "Collision", "col", 2, 1),
      match("c", "Collision", "col", 1, 2),
      match("d", "Summit", "sum", 3, 1),
      match("e", "Genesis", "gen", 2, 0),
    ],
    Number.POSITIVE_INFINITY,
  );
  assert.deepEqual(
    lines.map((line) => line.name),
    ["Luminosity", "Collision", "Summit", "Genesis"],
  );
  assert.deepEqual(
    lines[1].scores.map((score) => [score.text, score.won]),
    [
      ["2–1", true],
      ["1–2", false],
    ],
  );
});

test("a set without game scores falls back to the result", () => {
  const lines = recentEvents([match("a", "Locals", "loc", null, null, false)]);
  assert.deepEqual(lines[0].scores, [{ text: "L", won: false }]);
});

test("practice tags file under a character and round-trip", () => {
  const storage = memoryStorage();
  const added = addPracticePartner([], "Alice");
  assert.equal(added.length, 1);
  assert.equal(added[0].characterSlug, "");
  const again = addPracticePartner(added, " alice ");
  assert.equal(again.length, 1);
  const filed = assignPracticePartner(added, added[0].id, "palutena");
  assert.equal(filed[0].characterSlug, "palutena");
  const moved = clearPracticePartner(filed, filed[0].id);
  assert.equal(moved[0].characterSlug, "");
  const solo = addPracticePartner(moved, "Bob", "samus");
  assert.equal(solo.find((partner) => partner.name === "Bob").characterSlug, "samus");
  const cleared = solo.reduce((list, partner) => removePracticePartner(list, partner.id), solo);
  assert.deepEqual(cleared, []);
});

test("a practice partner filed under a character shows on every player who has it", () => {
  const storage = memoryStorage();
  storage.setItem(
    "smash-grind.throne.practice.lui",
    JSON.stringify([
      { id: "tohru", name: "Tohru", characterSlug: "palutena" },
      { id: "nexus", name: "Nexus", characterSlug: "" },
    ]),
  );
  const ako = readPracticeBoard("ako", ["palutena"], storage);
  assert.deepEqual(
    ako.map((partner) => partner.name),
    ["Tohru"],
  );
  const lui = readPracticeBoard("lui", ["palutena", "samus"], storage);
  assert.deepEqual(
    lui.map((partner) => [partner.name, partner.characterSlug]),
    [
      ["Nexus", ""],
      ["Tohru", "palutena"],
    ],
  );
  assert.deepEqual(readPracticeBoard("ako", ["samus"], storage), []);

  const added = addPracticeFor("ako", ["palutena"], "Webb", storage);
  assert.equal(added.some((partner) => partner.name === "Webb"), true);
  assert.equal(readPracticeBoard("lui", ["palutena"], storage).some((partner) => partner.name === "Webb"), true);

  const webbing = readPracticeBoard("ako", ["palutena"], storage).find((partner) => partner.name === "Webb");
  removePracticeFor("ako", ["palutena"], webbing.id, storage);
  assert.equal(readPracticeBoard("lui", ["palutena"], storage).some((partner) => partner.name === "Webb"), false);

  const filed = assignPracticeFor("lui", ["palutena", "samus"], "nexus", "samus", storage);
  assert.deepEqual(
    filed.map((partner) => [partner.name, partner.characterSlug]),
    [
      ["Tohru", "palutena"],
      ["Nexus", "samus"],
    ],
  );
  assert.equal(readPracticeBoard("mira", ["samus"], storage).some((partner) => partner.name === "Nexus"), true);
  assert.equal(readPracticeBoard("ako", ["palutena"], storage).some((partner) => partner.name === "Nexus"), false);

  const nexus = readPracticeBoard("mira", ["samus"], storage).find((partner) => partner.name === "Nexus");
  const parked = clearPracticeFor("mira", ["samus"], nexus.id, storage);
  assert.deepEqual(parked.map((partner) => partner.characterSlug), [""]);
  assert.equal(readPracticeBoard("lui", ["samus"], storage).some((partner) => partner.name === "Nexus"), false);
});

test("a player note defers to the first character", () => {
  assert.deepEqual(
    playerNoteTarget([
      { slug: "palutena", name: "Palutena" },
      { slug: "samus", name: "Samus" },
    ]),
    { slug: "palutena", name: "Palutena" },
  );
  assert.equal(playerNoteTarget([]), null);
});

test("desk vods keep the newest review for Open", () => {
  const storage = memoryStorage();
  rememberDeskVod("lui", { id: "one", title: "First", meSlug: "inkling", oppSlug: "palutena", createdAt: 1 }, storage);
  const next = rememberDeskVod(
    "lui",
    { id: "two", title: "Second", meSlug: "inkling", oppSlug: "samus", createdAt: 2 },
    storage,
  );
  assert.deepEqual(
    next.map((row) => row.id),
    ["two", "one"],
  );
  const replaced = rememberDeskVod(
    "lui",
    { id: "one", title: "First again", meSlug: "terry", oppSlug: "luigi", createdAt: 3 },
    storage,
  );
  assert.deepEqual(
    replaced.map((row) => row.id),
    ["one", "two"],
  );
});
