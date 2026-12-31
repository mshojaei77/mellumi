import assert from "node:assert/strict";
import test from "node:test";
import { deriveAssistantPresence, resolveAvatarState } from "../src/assistantPresence.ts";

const ready = {
  engineReady: true,
  aiConfigured: true,
  aiReachability: "unknown",
  pendingApprovalCount: 0,
  activeModelRequests: 0,
  activeToolCalls: 0,
  activeSourceReads: 0,
  activeExecutionIds: [],
  activeBackgroundTaskIds: [],
};

test("presence is calm and available when no work is active", () => {
  assert.deepEqual(deriveAssistantPresence(ready), {
    state: "idle",
    label: "Available",
    activeCount: 0,
    needsAttention: false,
  });
});

test("engine failure takes precedence over stale activity", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    engineReady: false,
    activeToolCalls: 1,
    activeExecutionIds: ["execution-1"],
  });
  assert.equal(presence.state, "offline");
  assert.equal(presence.activeCount, 1);
});

test("an approval is visible while other work remains active", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    pendingApprovalCount: 1,
    activeToolCalls: 1,
    activeExecutionIds: ["execution-1"],
    activeBackgroundTaskIds: ["task-1"],
  });
  assert.deepEqual(presence, {
    state: "waiting",
    label: "I need your permission",
    activeCount: 2,
    needsAttention: true,
  });
});

test("reading is more specific than general tool activity", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    activeSourceReads: 1,
    activeToolCalls: 1,
    activeExecutionIds: ["execution-1"],
    currentActionLabel: "Reading the articles",
  });
  assert.equal(presence.state, "reading");
  assert.equal(presence.label, "Reading the articles");
});

test("local background work remains visible when the AI provider is unavailable", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    aiReachability: "unavailable",
    activeBackgroundTaskIds: ["task-local"],
  });
  assert.equal(presence.state, "working");
  assert.equal(presence.activeCount, 1);
});

test("active tool work takes precedence over a foreground model request", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    activeModelRequests: 1,
    activeToolCalls: 1,
    activeExecutionIds: ["execution-1"],
    currentActionLabel: "Searching sources",
  });
  assert.equal(presence.state, "working");
  assert.equal(presence.label, "Searching sources");
});

test("model requests are thinking rather than generic work", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    activeModelRequests: 1,
    activeExecutionIds: ["execution-1"],
  });
  assert.equal(presence.state, "thinking");
});

test("failure is shown only after active work and provider checks", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    latestFailure: "The last request failed",
  });
  assert.equal(presence.state, "error");
  assert.equal(presence.label, "The last request failed");
});

test("the setup state does not imply provider reachability", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    aiConfigured: false,
  });
  assert.equal(presence.state, "idle");
  assert.equal(presence.label, "Let’s finish setting up");
});

test("duplicate execution and task identities are counted once", () => {
  const presence = deriveAssistantPresence({
    ...ready,
    activeExecutionIds: ["execution-1", "execution-1", ""],
    activeBackgroundTaskIds: ["task-1", "task-1"],
  });
  assert.equal(presence.activeCount, 2);
});

test("offline and approval states stay visible over a transient moment", () => {
  assert.equal(resolveAvatarState("offline", "acknowledged", true), "offline");
  assert.equal(resolveAvatarState("waiting", "success", true), "waiting");
});

test("an acknowledgement can briefly represent an active request", () => {
  assert.equal(resolveAvatarState("thinking", "acknowledged"), "acknowledged");
});

test("completion only replaces an idle presence state", () => {
  assert.equal(resolveAvatarState("idle", undefined, true), "success");
  assert.equal(resolveAvatarState("working", undefined, true), "working");
});
