import assert from "node:assert/strict";
import { test } from "node:test";
import { planHistoryFill, splitSides } from "../../server/stats/catchup.mjs";
import { configuredUserSlugs } from "../../server/startgg.mjs";

function missingSet(pages) {
  const missing = new Set(pages);
  return (page) => missing.has(page);
}

test("a full history plans every page in order", () => {
  assert.deepEqual(planHistoryFill(4, () => true), { head: [1, 2, 3, 4], tailFrom: null });
});

test("a complete history plans nothing", () => {
  assert.deepEqual(planHistoryFill(8, () => false), { head: [], tailFrom: null });
});

test("new sets on the first pages are the head", () => {
  assert.deepEqual(planHistoryFill(6, missingSet([1, 2])), { head: [1, 2], tailFrom: null });
});

test("an older gap is found without replaying the stored middle", () => {
  assert.deepEqual(planHistoryFill(10, missingSet([7, 8, 9, 10])), { head: [], tailFrom: 7 });
});

test("a new head and an older tail are both planned", () => {
  assert.deepEqual(planHistoryFill(10, missingSet([1, 8, 9, 10])), { head: [1], tailFrom: 8 });
});

test("the other slot is the opponent when both of your accounts are in the set", () => {
  const sides = splitSides(
    [
      { id: "2244606" },
      { id: "351927" },
    ],
    new Set(["1758326", "2244606"]),
  );
  assert.equal(sides.me.id, "2244606");
  assert.equal(sides.opp.id, "351927");
});

test("a set between your own accounts has no opponent", () => {
  const sides = splitSides([{ id: "1758326" }, { id: "2244606" }], new Set(["1758326", "2244606"]));
  assert.equal(sides.me.id, "1758326");
  assert.equal(sides.opp, null);
});

test("the default nazura user also pulls the EB$ account", () => {
  const previousUser = process.env.SMASH_GRIND_STARTGG_USER;
  const previousAliases = process.env.SMASH_GRIND_STARTGG_ALIASES;
  process.env.SMASH_GRIND_STARTGG_USER = "e81679bd";
  process.env.SMASH_GRIND_STARTGG_ALIASES = "";
  try {
    assert.deepEqual(configuredUserSlugs(), ["user/e81679bd", "user/68fbef6c"]);
  } finally {
    if (previousUser === undefined) delete process.env.SMASH_GRIND_STARTGG_USER;
    else process.env.SMASH_GRIND_STARTGG_USER = previousUser;
    if (previousAliases === undefined) delete process.env.SMASH_GRIND_STARTGG_ALIASES;
    else process.env.SMASH_GRIND_STARTGG_ALIASES = previousAliases;
  }
});

test("another start.gg user does not inherit nazura's alias", () => {
  const previousUser = process.env.SMASH_GRIND_STARTGG_USER;
  const previousAliases = process.env.SMASH_GRIND_STARTGG_ALIASES;
  process.env.SMASH_GRIND_STARTGG_USER = "someone";
  process.env.SMASH_GRIND_STARTGG_ALIASES = "extra";
  try {
    assert.deepEqual(configuredUserSlugs(), ["user/someone", "user/extra"]);
  } finally {
    if (previousUser === undefined) delete process.env.SMASH_GRIND_STARTGG_USER;
    else process.env.SMASH_GRIND_STARTGG_USER = previousUser;
    if (previousAliases === undefined) delete process.env.SMASH_GRIND_STARTGG_ALIASES;
    else process.env.SMASH_GRIND_STARTGG_ALIASES = previousAliases;
  }
});
