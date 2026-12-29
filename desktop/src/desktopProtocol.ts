export interface DesktopEvent {
  protocol_version: 1;
  type: "event";
  event: string;
  id: string | null;
  payload: Record<string, unknown>;
  timestamp?: string;
}

export type ProviderReadiness =
  | "configuration-missing"
  | "credential-missing"
  | "runtime-missing"
  | "ready";

export interface ProviderStatus {
  configured: boolean;
  reason?: string;
  default_model?: string;
  provider?: string;
  model?: string;
  base_url?: string | null;
  max_usd?: number;
  api_key_env?: string | null;
  has_api_key?: boolean;
  agent_runtime_available?: boolean;
  streaming?: boolean;
  credential_store_available?: boolean;
  credential_in_vault?: boolean;
}

export interface ChatDelta {
  executionId: string;
  conversationId: string;
  sequence: number;
  delta: string;
}

export type ChatDeltaDisposition = "accept" | "duplicate" | "gap";

export interface ApprovalRequestView {
  requestId: string;
  executionId: string;
  toolId: string;
  toolName: string;
  description: string;
  reason: string;
  riskScore: number | null;
  target: string;
  estimatedCostUsd: number;
  costKnown: boolean;
  operationFingerprint: string;
  policyRevision: string;
  previewArguments: Record<string, unknown>;
  expiresAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maximum;
}

export function decodeApprovalRequest(event: DesktopEvent): ApprovalRequestView | null {
  if (event.event !== "approval.required") return null;
  const payload = event.payload;
  const requestId = payload.request_id;
  const executionId = payload.execution_id;
  const runId = payload.run_id;
  const operationFingerprint = payload.operation_fingerprint;
  const policyRevision = payload.policy_revision;
  const riskScore = payload.risk_score;
  const estimatedCostUsd = payload.estimated_cost_usd;
  const expiresAt = payload.expires_at;
  if (
    !boundedString(requestId, 128) ||
    event.id !== requestId ||
    !boundedString(executionId, 128) ||
    runId !== executionId ||
    !boundedString(payload.tool_id, 256) ||
    !boundedString(payload.tool_name, 128) ||
    typeof payload.description !== "string" ||
    payload.description.length > 800 ||
    typeof payload.reason !== "string" ||
    payload.reason.length > 800 ||
    !boundedString(payload.target, 128) ||
    typeof estimatedCostUsd !== "number" ||
    !Number.isFinite(estimatedCostUsd) ||
    estimatedCostUsd < 0 ||
    typeof payload.cost_known !== "boolean" ||
    typeof operationFingerprint !== "string" ||
    !/^[0-9a-f]{64}$/.test(operationFingerprint) ||
    typeof policyRevision !== "string" ||
    !/^[0-9a-f]{64}$/.test(policyRevision) ||
    !isRecord(payload.preview_arguments) ||
    !boundedString(expiresAt, 64) ||
    !Number.isFinite(Date.parse(expiresAt)) ||
    (riskScore !== null &&
      (typeof riskScore !== "number" || !Number.isFinite(riskScore)))
  ) {
    return null;
  }
  return {
    requestId,
    executionId,
    toolId: payload.tool_id,
    toolName: payload.tool_name,
    description: payload.description,
    reason: payload.reason,
    riskScore,
    target: payload.target,
    estimatedCostUsd,
    costKnown: payload.cost_known,
    operationFingerprint,
    policyRevision,
    previewArguments: payload.preview_arguments,
    expiresAt,
  };
}

export function decodeDesktopEvent(value: unknown): DesktopEvent | null {
  if (!isRecord(value)) return null;
  if (value.type !== "event") return null;
  const isHostSystemError =
    value.protocol_version === undefined &&
    value.event === "system.error" &&
    value.id === undefined &&
    value.timestamp === undefined;
  if (value.protocol_version !== 1 && !isHostSystemError) return null;
  if (typeof value.event !== "string" || !/^[a-zA-Z0-9._:/-]{1,128}$/.test(value.event)) {
    return null;
  }
  const id = isHostSystemError ? null : value.id;
  if (id !== null && typeof id !== "string") return null;
  if (!isHostSystemError && typeof value.timestamp !== "string") return null;
  if (value.timestamp !== undefined && typeof value.timestamp !== "string") return null;
  if (typeof value.timestamp === "string" && value.timestamp.length > 128) return null;
  if (!isRecord(value.payload)) return null;
  if (isHostSystemError && typeof value.payload.message !== "string") return null;

  return {
    protocol_version: 1,
    type: "event",
    event: value.event,
    id,
    payload: value.payload,
    ...(typeof value.timestamp === "string" ? { timestamp: value.timestamp } : {}),
  };
}

export function decodeChatDelta(event: DesktopEvent): ChatDelta | null {
  if (event.event !== "chat.delta") return null;
  const { execution_id, conversation_id, sequence, delta } = event.payload;
  if (
    event.id !== execution_id ||
    typeof execution_id !== "string" ||
    !execution_id ||
    typeof conversation_id !== "string" ||
    !conversation_id ||
    typeof sequence !== "number" ||
    !Number.isSafeInteger(sequence) ||
    sequence < 0 ||
    typeof delta !== "string" ||
    delta.length === 0 ||
    delta.length > 16_384
  ) {
    return null;
  }
  return {
    executionId: execution_id,
    conversationId: conversation_id,
    sequence,
    delta,
  };
}

export function chatDeltaDisposition(
  lastSequence: number,
  sequence: number,
): ChatDeltaDisposition {
  if (sequence <= lastSequence) return "duplicate";
  return sequence === lastSequence + 1 ? "accept" : "gap";
}

export function providerReadiness(status: ProviderStatus): ProviderReadiness {
  if (!status.configured) return "configuration-missing";
  if (status.agent_runtime_available === false) return "runtime-missing";
  if (status.api_key_env && !status.has_api_key) return "credential-missing";
  return "ready";
}
