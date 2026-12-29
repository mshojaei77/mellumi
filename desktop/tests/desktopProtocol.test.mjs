import assert from "node:assert/strict";
import test from "node:test";
import {
  chatDeltaDisposition,
  decodeApprovalRequest,
  decodeChatDelta,
  decodeDesktopEvent,
  providerReadiness,
} from "../src/desktopProtocol.ts";

test("decodes a valid desktop event without changing its payload", () => {
  const payload = {
    execution_id: "exec-1",
    label: "Preparing your answer",
  };
  const frame = {
    protocol_version: 1,
    type: "event",
    event: "chat.activity",
    id: "exec-1",
    payload,
    timestamp: "2026-12-26T08:00:00Z",
  };

  assert.deepEqual(decodeDesktopEvent(frame), frame);
  assert.equal(frame.payload, payload);
});

test("rejects malformed or incompatible desktop events", () => {
  const valid = {
    protocol_version: 1,
    type: "event",
    event: "system.ready",
    id: null,
    payload: {},
    timestamp: "2026-12-26T08:00:00Z",
  };

  assert.equal(decodeDesktopEvent({ ...valid, protocol_version: 2 }), null);
  assert.equal(decodeDesktopEvent({ ...valid, payload: [] }), null);
  assert.equal(decodeDesktopEvent({ ...valid, event: "" }), null);
  assert.equal(decodeDesktopEvent({ ...valid, timestamp: undefined }), null);
  assert.equal(decodeDesktopEvent(null), null);
});

test("accepts the native host's narrowly scoped startup error event", () => {
  assert.deepEqual(
    decodeDesktopEvent({
      type: "event",
      event: "system.error",
      payload: { message: "backend resources unavailable" },
    }),
    {
      protocol_version: 1,
      type: "event",
      event: "system.error",
      id: null,
      payload: { message: "backend resources unavailable" },
    },
  );
  assert.equal(
    decodeDesktopEvent({
      type: "event",
      event: "system.ready",
      payload: {},
    }),
    null,
  );
});

test("decodes bounded ordered chat deltas and rejects malformed payloads", () => {
  const event = decodeDesktopEvent({
    protocol_version: 1,
    type: "event",
    event: "chat.delta",
    id: "exec-1",
    payload: {
      execution_id: "exec-1",
      conversation_id: "conversation-1",
      sequence: 0,
      delta: "Hello",
    },
    timestamp: "2026-12-26T08:00:00Z",
  });
  assert.deepEqual(decodeChatDelta(event), {
    executionId: "exec-1",
    conversationId: "conversation-1",
    sequence: 0,
    delta: "Hello",
  });
  assert.equal(
    decodeChatDelta({
      ...event,
      payload: { ...event.payload, sequence: -1 },
    }),
    null,
  );
  assert.equal(decodeChatDelta({ ...event, id: "another-execution" }), null);
  assert.equal(
    decodeChatDelta({
      ...event,
      payload: { ...event.payload, delta: "x".repeat(16_385) },
    }),
    null,
  );
  assert.equal(decodeChatDelta({ ...event, event: "chat.activity" }), null);
});

test("chat delta sequence tracking accepts the next item and detects duplicates and gaps", () => {
  assert.equal(chatDeltaDisposition(-1, 0), "accept");
  assert.equal(chatDeltaDisposition(0, 1), "accept");
  assert.equal(chatDeltaDisposition(1, 1), "duplicate");
  assert.equal(chatDeltaDisposition(1, 0), "duplicate");
  assert.equal(chatDeltaDisposition(1, 3), "gap");
});

test("decodes operation-bound approval events and rejects malformed identities", () => {
  const approvalEvent = {
    protocol_version: 1,
    type: "event",
    event: "approval.required",
    id: "request-1",
    payload: {
      request_id: "request-1",
      execution_id: "exec-1",
      run_id: "exec-1",
      tool_id: "files.write",
      tool_name: "write",
      description: "Write one file",
      reason: "This operation changes a file.",
      risk_score: 2.5,
      target: "files",
      estimated_cost_usd: 0.02,
      cost_known: true,
      operation_fingerprint: "a".repeat(64),
      policy_revision: "b".repeat(64),
      preview_arguments: { path: "report.md", token: "[REDACTED]" },
      expires_at: "2026-12-29T10:02:00+00:00",
    },
  };
  assert.deepEqual(decodeApprovalRequest(approvalEvent), {
    requestId: "request-1",
    executionId: "exec-1",
    toolId: "files.write",
    toolName: "write",
    description: "Write one file",
    reason: "This operation changes a file.",
    riskScore: 2.5,
    target: "files",
    estimatedCostUsd: 0.02,
    costKnown: true,
    operationFingerprint: "a".repeat(64),
    policyRevision: "b".repeat(64),
    previewArguments: { path: "report.md", token: "[REDACTED]" },
    expiresAt: "2026-12-29T10:02:00+00:00",
  });
  assert.equal(
    decodeApprovalRequest({
      ...approvalEvent,
      payload: { ...approvalEvent.payload, execution_id: "another-run" },
    }),
    null,
  );
  assert.equal(
    decodeApprovalRequest({
      ...approvalEvent,
      payload: { ...approvalEvent.payload, operation_fingerprint: "invalid" },
    }),
    null,
  );
  assert.equal(
    decodeApprovalRequest({
      ...approvalEvent,
      payload: { ...approvalEvent.payload, preview_arguments: [] },
    }),
    null,
  );
});

test("requires configured credentials but permits local models without an API key", () => {
  assert.equal(providerReadiness({ configured: false }), "configuration-missing");
  assert.equal(
    providerReadiness({ configured: true, agent_runtime_available: false }),
    "runtime-missing",
  );
  assert.equal(
    providerReadiness({
      configured: true,
      api_key_env: "AI_API_KEY",
      has_api_key: false,
    }),
    "credential-missing",
  );
  assert.equal(
    providerReadiness({
      configured: true,
      api_key_env: "AI_API_KEY",
      has_api_key: true,
    }),
    "ready",
  );
  assert.equal(
    providerReadiness({
      configured: true,
      api_key_env: null,
      has_api_key: false,
    }),
    "ready",
  );
});
