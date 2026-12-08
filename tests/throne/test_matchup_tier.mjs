import assert from "node:assert/strict";
import { test } from "node:test";
import { matchupTier } from "../../web/src/lib/throneDeck.ts";

function player(wins, losses, recent) {
  const sets = wins + losses;
  return {
    id: "p",
    sets,
    wins,
    losses,
    winrate: sets ? wins / sets : 0,
    recent,
  };
}

test("no sets is a new tier", () => {
  assert.equal(matchupTier(player(0, 0, [])), "new");
});

test("a losing record they still own is losing", () => {
  assert.equal(matchupTier(player(2, 8, ["L", "L", "L", "W", "L"])), "losing");
  assert.equal(matchupTier(player(0, 1, ["L"])), "losing");
});

test("a winning record they just took is slipping", () => {
  assert.equal(matchupTier(player(8, 2, ["L", "L", "L", "W", "W"])), "slipping");
  assert.equal(matchupTier(player(5, 5, ["L", "L", "W"])), "slipping");
});

test("a losing record you just took is climbing", () => {
  assert.equal(matchupTier(player(3, 7, ["W", "W", "W", "L", "L"])), "climbing");
});

test("a winning record you still own is winning", () => {
  assert.equal(matchupTier(player(7, 3, ["W", "W", "L", "W", "L"])), "winning");
  assert.equal(matchupTier(player(1, 0, ["W"])), "winning");
  assert.equal(matchupTier(player(5, 5, ["W", "W", "L"])), "winning");
});

test("a split in the last few sets falls back to the record", () => {
  assert.equal(matchupTier(player(5, 5, ["W", "L", "W", "L"])), "even");
  assert.equal(matchupTier(player(3, 7, ["W", "L", "W", "L"])), "losing");
  assert.equal(matchupTier(player(8, 2, ["W", "L", "W", "L"])), "winning");
});

test("only the last five sets count", () => {
  assert.equal(matchupTier(player(8, 2, ["L", "L", "L", "W", "W", "W", "W"])), "slipping");
});
