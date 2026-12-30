import assert from "node:assert/strict";
import test from "node:test";
import { isNearScrollEnd } from "../src/scrollFollow.ts";

test("follows output when the reader is at or near the end", () => {
  assert.equal(isNearScrollEnd(1_000, 900, 100), true);
  assert.equal(isNearScrollEnd(1_000, 820, 100), true);
});

test("preserves the reader position when they have scrolled up", () => {
  assert.equal(isNearScrollEnd(1_000, 700, 100), false);
});

test("invalid scroll measurements never trigger forced scrolling", () => {
  assert.equal(isNearScrollEnd(Number.NaN, 0, 100), false);
});
