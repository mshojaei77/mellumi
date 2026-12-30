import assert from "node:assert/strict";
import test from "node:test";
import { normalizeAppearance, resolveAppearance } from "../src/appearance.ts";

test("unknown or missing appearance preferences follow the device", () => {
  assert.equal(normalizeAppearance(null), "system");
  assert.equal(normalizeAppearance("sepia"), "system");
});

test("system appearance resolves to the current device preference", () => {
  assert.equal(resolveAppearance("system", false), "light");
  assert.equal(resolveAppearance("system", true), "dark");
});

test("explicit light and dark appearance override the device", () => {
  assert.equal(resolveAppearance("light", true), "light");
  assert.equal(resolveAppearance("dark", false), "dark");
});
