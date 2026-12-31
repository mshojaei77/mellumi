export type AvatarState =
  | "idle"
  | "acknowledged"
  | "thinking"
  | "working"
  | "reading"
  | "waiting"
  | "success"
  | "error"
  | "offline";

export interface AssistantSnapshot {
  engineReady: boolean;
  aiConfigured: boolean;
  aiReachability: "unknown" | "reachable" | "unavailable";
  pendingApprovalCount: number;
  activeModelRequests: number;
  activeToolCalls: number;
  activeSourceReads: number;
  activeExecutionIds: readonly string[];
  activeBackgroundTaskIds: readonly string[];
  currentActionLabel?: string;
  latestFailure?: string;
}

export interface AssistantPresence {
  state: AvatarState;
  label: string;
  activeCount: number;
  needsAttention: boolean;
}

export function resolveAvatarState(
  presence: AvatarState,
  transientState?: "acknowledged" | "success",
  responseCompleted = false,
): AvatarState {
  if (presence === "offline" || presence === "waiting") return presence;
  if (transientState) return transientState;
  if (responseCompleted && presence === "idle") return "success";
  return presence;
}

function nonNegativeCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function distinctIds(values: readonly string[]): Set<string> {
  return new Set(values.filter((value) => typeof value === "string" && value.trim()));
}

export function deriveAssistantPresence(snapshot: AssistantSnapshot): AssistantPresence {
  const activeIds = distinctIds([
    ...snapshot.activeExecutionIds,
    ...snapshot.activeBackgroundTaskIds,
  ]);
  const activeCount = activeIds.size;
  const needsAttention = nonNegativeCount(snapshot.pendingApprovalCount) > 0;
  const label = snapshot.currentActionLabel?.trim();

  if (!snapshot.engineReady) {
    return { state: "offline", label: "Mellumi is unavailable", activeCount, needsAttention };
  }
  if (needsAttention) {
    return { state: "waiting", label: "I need your permission", activeCount, needsAttention: true };
  }
  if (nonNegativeCount(snapshot.activeSourceReads) > 0) {
    return { state: "reading", label: label || "Reading your sources", activeCount, needsAttention };
  }
  if (
    nonNegativeCount(snapshot.activeToolCalls) > 0 ||
    snapshot.activeBackgroundTaskIds.some((id) => id.trim())
  ) {
    return { state: "working", label: label || "Working for you", activeCount, needsAttention };
  }
  if (nonNegativeCount(snapshot.activeModelRequests) > 0) {
    return { state: "thinking", label: label || "Thinking", activeCount, needsAttention };
  }
  if (snapshot.aiReachability === "unavailable") {
    return { state: "offline", label: "AI connection unavailable", activeCount, needsAttention };
  }
  if (snapshot.latestFailure?.trim()) {
    return { state: "error", label: snapshot.latestFailure.trim(), activeCount, needsAttention };
  }
  if (!snapshot.aiConfigured) {
    return { state: "idle", label: "Let’s finish setting up", activeCount, needsAttention };
  }
  return { state: "idle", label: "Available", activeCount, needsAttention };
}
