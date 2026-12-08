import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleCharacters } from "../../server/stats/roster.mjs";

test("an untouched player keeps the inferred main", () => {
  assert.deepEqual(
    visibleCharacters(
      [
        { slug: "mario", name: "Mario" },
        { slug: "luigi", name: "Luigi" },
      ],
      false,
      [],
    ),
    [{ slug: "mario", name: "Mario" }],
  );
});

test("a saved roster replaces the inferred main and can be empty", () => {
  assert.deepEqual(
    visibleCharacters([{ slug: "mario", name: "Mario" }], true, [
      { slug: "fox", name: "Fox" },
      { slug: "falco", name: "Falco" },
    ]),
    [
      { slug: "fox", name: "Fox" },
      { slug: "falco", name: "Falco" },
    ],
  );
  assert.deepEqual(visibleCharacters([{ slug: "mario", name: "Mario" }], true, []), []);
});

test("unknown and duplicate slugs are dropped", () => {
  assert.deepEqual(
    visibleCharacters([], true, [
      { slug: "unknown", name: "Unknown" },
      { slug: "wolf", name: "Wolf" },
      { slug: "wolf", name: "Wolf" },
      { slug: "", name: "" },
    ]),
    [{ slug: "wolf", name: "Wolf" }],
  );
});
