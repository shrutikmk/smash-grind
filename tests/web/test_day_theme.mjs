import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AFTERNOON_START,
  MORNING_START,
  NIGHT_START,
  autoThemeNow,
  parseMode,
  resolveTheme,
} from "../../web/src/lib/dayTheme.ts";

function at(hour) {
  return new Date(2026, 9, 11, hour, 0, 0);
}

test("auto theme follows morning, afternoon, and night windows", () => {
  assert.equal(MORNING_START, 7);
  assert.equal(AFTERNOON_START, 12);
  assert.equal(NIGHT_START, 19);
  assert.equal(autoThemeNow(at(0)), "night");
  assert.equal(autoThemeNow(at(6)), "night");
  assert.equal(autoThemeNow(at(7)), "morning");
  assert.equal(autoThemeNow(at(11)), "morning");
  assert.equal(autoThemeNow(at(12)), "afternoon");
  assert.equal(autoThemeNow(at(18)), "afternoon");
  assert.equal(autoThemeNow(at(19)), "night");
  assert.equal(autoThemeNow(at(23)), "night");
});

test("a chosen mode overrides the clock", () => {
  assert.equal(resolveTheme("morning", at(22)), "morning");
  assert.equal(resolveTheme("afternoon", at(8)), "afternoon");
  assert.equal(resolveTheme("night", at(15)), "night");
  assert.equal(resolveTheme("auto", at(15)), "afternoon");
});

test("unknown saved modes fall back to auto", () => {
  assert.equal(parseMode(null), "auto");
  assert.equal(parseMode(""), "auto");
  assert.equal(parseMode("dark"), "auto");
  assert.equal(parseMode("night"), "night");
});
