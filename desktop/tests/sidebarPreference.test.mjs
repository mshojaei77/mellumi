import assert from "node:assert/strict";
import test from "node:test";
import { readSidebarCollapsed } from "../src/sidebarPreference.ts";

test("a missing or invalid sidebar preference keeps the full sidebar visible", () => {
  assert.equal(readSidebarCollapsed(), false);
});
