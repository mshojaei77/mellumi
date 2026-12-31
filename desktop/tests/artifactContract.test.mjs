import assert from "node:assert/strict";
import test from "node:test";
import {
  parseDesktopArtifact,
  parseDesktopArtifactSummary,
} from "../src/artifactContract.ts";

const summary = {
  id: "artifact-1",
  title: "Research notes",
  format: "markdown",
  created_at: "2026-12-30T10:00:00+00:00",
  updated_at: "2026-12-30T10:00:00+00:00",
  content_bytes: 32,
};

test("accepts a bounded Markdown artifact summary", () => {
  assert.deepEqual(parseDesktopArtifactSummary(summary), summary);
});

test("rejects malformed or oversized artifact summaries", () => {
  assert.throws(() => parseDesktopArtifactSummary(null), /invalid artifact/);
  assert.throws(
    () => parseDesktopArtifactSummary({ ...summary, format: "html" }),
    /invalid artifact/,
  );
  assert.throws(
    () => parseDesktopArtifactSummary({ ...summary, content_bytes: 512_001 }),
    /invalid artifact/,
  );
});

test("accepts durable Markdown artifact content", () => {
  const artifact = {
    id: "artifact-1",
    title: "Research notes",
    format: "markdown",
    created_at: "2026-12-30T10:00:00+00:00",
    updated_at: "2026-12-30T10:00:00+00:00",
    content: "# Findings\n\nSaved locally.",
  };
  assert.deepEqual(parseDesktopArtifact(artifact), artifact);
});

test("rejects empty artifact content and unsupported formats", () => {
  assert.throws(
    () =>
      parseDesktopArtifact({
        id: "artifact-1",
        title: "Empty",
        format: "markdown",
        created_at: "now",
        updated_at: "now",
        content: "  ",
      }),
    /invalid artifact/,
  );
  assert.throws(
    () =>
      parseDesktopArtifact({
        id: "artifact-1",
        title: "Wrong",
        format: "text",
        created_at: "now",
        updated_at: "now",
        content: "content",
      }),
    /invalid artifact/,
  );
});
