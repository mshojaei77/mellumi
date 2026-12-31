import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  decodeDesktopEvent,
  type ApprovalRequestView,
  type DesktopEvent,
  type ProviderStatus,
} from "./desktopProtocol";
import type { TaskSchedule } from "./taskSchedule";
import {
  parseDesktopArtifact,
  parseDesktopArtifactSummary,
  type DesktopArtifact,
  type DesktopArtifactSummary,
} from "./artifactContract";

export type { DesktopArtifact, DesktopArtifactSummary } from "./artifactContract";

export interface Conversation {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  status?: "in_progress" | "accepted" | "completed" | "interrupted" | "failed";
}

export interface ChatResult {
  execution_id: string;
  conversation_id: string;
  reply: string;
  user_message_id: string;
  assistant_message_id: string;
  elapsed_ms: number;
}

export interface DesktopSettings {
  config_path: string | null;
  data_dir: string;
  history_limit: number;
  memory_limit: number;
  include_memory: boolean;
  assistant_name: string;
  onboarding_complete: boolean;
}

export interface ProviderProfileInput {
  provider: "compatible" | "openai" | "openrouter" | "ollama" | "vllm";
  model: string;
  base_url: string | null;
  max_usd: number;
}

export interface DesktopTask {
  id: string;
  prompt: string;
  state: string;
  runner: string;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  attempt: number;
  idempotent: boolean;
  pause_requested: boolean;
  cancel_requested: boolean;
  last_error: string | null;
  last_result: string | null;
  schedule: Record<string, unknown>;
}

export interface DesktopTaskEvent {
  id: number;
  task_id: string;
  from_state: string | null;
  to_state: string;
  reason: string;
  created_at: string;
}

export type GoalStatus = "active" | "paused" | "completed" | "archived";

export interface GoalLink {
  entity_type: "task" | "conversation";
  entity_id: string;
  created_at: string;
}

export interface DesktopGoal {
  id: string;
  title: string;
  description: string;
  status: GoalStatus;
  target_at: string | null;
  created_at: string;
  updated_at: string;
  links: GoalLink[];
}

export interface IntegrationCatalogItem {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  required_permissions: string[];
  auth: string;
  install: string;
  setup: string;
  status: string;
  suggested_command: string | null;
}

export interface IntegrationConnection {
  id: string;
  integration_id: string;
  display_name: string;
  server_name: string;
  transport: "stdio" | "streamable_http";
  enabled: boolean;
  last_health: string | null;
  last_error: string | null;
}

export interface IntegrationConnectInput {
  integration_id: string;
  server_name: string;
  display_name: string;
  transport: "stdio" | "streamable_http";
  command?: string;
  args: string[];
  url?: string;
  headers_env: Record<string, string>;
  credential_env: string;
  trusted: boolean;
}

export interface IntegrationTestTool {
  id: string;
  name: string;
  description: string;
}

export interface IntegrationTestResult {
  connection_id: string;
  healthy: boolean;
  error: string | null;
  tool_count: number;
  tools: IntegrationTestTool[];
  tools_truncated: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`The backend returned an invalid ${label}.`);
  return value;
}

function requiredString(
  value: Record<string, unknown>,
  field: string,
  label: string,
): string {
  const fieldValue = value[field];
  if (typeof fieldValue !== "string") {
    throw new Error(`The backend returned an invalid ${label}.`);
  }
  return fieldValue;
}

function parseConversation(item: unknown): Conversation {
  const value = record(item, "conversation");
  const title = value.title;
  const lastMessage = value.last_message;
  if (
    typeof value.id !== "string" ||
    typeof value.created_at !== "string" ||
    typeof value.updated_at !== "string" ||
    typeof value.message_count !== "number" ||
    !Number.isInteger(value.message_count) ||
    (title !== null && typeof title !== "string") ||
    (lastMessage !== undefined && lastMessage !== null && typeof lastMessage !== "string")
  ) {
    throw new Error("The backend returned invalid conversation data.");
  }
  return {
    id: value.id,
    title,
    created_at: value.created_at,
    updated_at: value.updated_at,
    message_count: value.message_count,
    last_message: lastMessage ?? null,
  };
}

function parseGoal(item: unknown): DesktopGoal {
  const value = record(item, "goal");
  const statuses = new Set<GoalStatus>(["active", "paused", "completed", "archived"]);
  const linksValue = value.links;
  if (
    typeof value.id !== "string" ||
    typeof value.title !== "string" ||
    typeof value.description !== "string" ||
    typeof value.status !== "string" ||
    !statuses.has(value.status as GoalStatus) ||
    (value.target_at !== null && typeof value.target_at !== "string") ||
    typeof value.created_at !== "string" ||
    typeof value.updated_at !== "string" ||
    !Array.isArray(linksValue)
  ) {
    throw new Error("The backend returned invalid goal data.");
  }
  const links = linksValue.map((item) => {
    const link = record(item, "goal link");
    if (
      typeof link.entity_id !== "string" ||
      typeof link.created_at !== "string"
    ) {
      throw new Error("The backend returned invalid goal link data.");
    }
    if (link.entity_type !== "task" && link.entity_type !== "conversation") {
      throw new Error("The backend returned invalid goal link data.");
    }
    return {
      entity_type: link.entity_type as GoalLink["entity_type"],
      entity_id: link.entity_id,
      created_at: link.created_at,
    };
  });
  return {
    id: value.id,
    title: value.title,
    description: value.description,
    status: value.status as GoalStatus,
    target_at: value.target_at,
    created_at: value.created_at,
    updated_at: value.updated_at,
    links,
  };
}

async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return invoke<T>("rpc", { method, params });
}

export async function subscribeToDesktopEvents(
  handler: (event: DesktopEvent) => void,
): Promise<UnlistenFn> {
  return listen<unknown>("reactor://event", ({ payload }) => {
    const event = decodeDesktopEvent(payload);
    if (event) handler(event);
  });
}

export async function checkBackend(): Promise<{ taskEngineActive: boolean }> {
  const hello = record(await rpc<unknown>("system.hello"), "handshake");
  if (hello.protocol_version !== 1) {
    throw new Error("The Mellumi backend uses an incompatible protocol.");
  }
  const health = record(await rpc<unknown>("system.health"), "health status");
  if (health.ok !== true || health.protocol_version !== 1) {
    throw new Error("The Mellumi backend did not report readiness.");
  }
  const runtime = record(health.runtime, "runtime capabilities");
  if (typeof runtime.task_engine !== "boolean") {
    throw new Error("The backend returned invalid runtime capabilities.");
  }
  return { taskEngineActive: runtime.task_engine };
}

function parseProviderStatus(value: Record<string, unknown>): ProviderStatus {
  if (typeof value.configured !== "boolean") {
    throw new Error("The backend returned an invalid provider status.");
  }
  const status: ProviderStatus = { configured: value.configured };
  for (const field of ["reason", "default_model", "provider", "model"] as const) {
    const fieldValue = value[field];
    if (fieldValue !== undefined && typeof fieldValue !== "string") {
      throw new Error("The backend returned an invalid provider status.");
    }
    if (typeof fieldValue === "string") status[field] = fieldValue;
  }
  if (
    value.base_url !== undefined &&
    value.base_url !== null &&
    typeof value.base_url !== "string"
  ) {
    throw new Error("The backend returned an invalid provider status.");
  }
  if (value.base_url === null || typeof value.base_url === "string") {
    status.base_url = value.base_url;
  }
  if (
    value.max_usd !== undefined &&
    (typeof value.max_usd !== "number" || !Number.isFinite(value.max_usd))
  ) {
    throw new Error("The backend returned an invalid provider status.");
  }
  if (typeof value.max_usd === "number") status.max_usd = value.max_usd;
  if (
    value.api_key_env !== undefined &&
    value.api_key_env !== null &&
    typeof value.api_key_env !== "string"
  ) {
    throw new Error("The backend returned an invalid provider status.");
  }
  if (value.api_key_env === null || typeof value.api_key_env === "string") {
    status.api_key_env = value.api_key_env;
  }
  if (value.has_api_key !== undefined) {
    if (typeof value.has_api_key !== "boolean") {
      throw new Error("The backend returned an invalid provider status.");
    }
    status.has_api_key = value.has_api_key;
  }
  if (value.agent_runtime_available !== undefined) {
    if (typeof value.agent_runtime_available !== "boolean") {
      throw new Error("The backend returned an invalid provider status.");
    }
    status.agent_runtime_available = value.agent_runtime_available;
  }
  if (value.streaming !== undefined) {
    if (typeof value.streaming !== "boolean") {
      throw new Error("The backend returned an invalid provider status.");
    }
    status.streaming = value.streaming;
  }
  for (const field of ["credential_store_available", "credential_in_vault"] as const) {
    const fieldValue = value[field];
    if (fieldValue !== undefined && typeof fieldValue !== "boolean") {
      throw new Error("The backend returned an invalid provider status.");
    }
    if (typeof fieldValue === "boolean") status[field] = fieldValue;
  }
  return status;
}

export async function getProviderStatus(): Promise<ProviderStatus> {
  return parseProviderStatus(record(await rpc<unknown>("provider.status"), "provider status"));
}

export async function configureProvider(
  profile: ProviderProfileInput,
): Promise<ProviderStatus> {
  const value = record(
    await rpc<unknown>("provider.configure", { ...profile }),
    "provider configuration",
  );
  return parseProviderStatus(value);
}

export async function saveProviderCredential(secret: string): Promise<void> {
  const result = record(
    await rpc<unknown>("provider.credential.set", { secret }),
    "credential storage response",
  );
  if (result.stored !== true || typeof result.api_key_env !== "string") {
    throw new Error("The backend did not confirm secure credential storage.");
  }
}

export async function deleteProviderCredential(): Promise<boolean> {
  const result = record(
    await rpc<unknown>("provider.credential.delete"),
    "credential removal response",
  );
  if (typeof result.deleted !== "boolean" || typeof result.api_key_env !== "string") {
    throw new Error("The backend returned an invalid credential removal response.");
  }
  return result.deleted;
}

export async function getSettings(): Promise<DesktopSettings> {
  const value = record(await rpc<unknown>("settings.get"), "settings");
  if (
    (value.config_path !== null && typeof value.config_path !== "string") ||
    typeof value.data_dir !== "string" ||
    typeof value.history_limit !== "number" ||
    !Number.isInteger(value.history_limit) ||
    typeof value.memory_limit !== "number" ||
    !Number.isInteger(value.memory_limit) ||
    typeof value.include_memory !== "boolean" ||
    typeof value.assistant_name !== "string" ||
    typeof value.onboarding_complete !== "boolean"
  ) {
    throw new Error("The backend returned invalid settings.");
  }
  return {
    config_path: value.config_path,
    data_dir: value.data_dir,
    history_limit: value.history_limit,
    memory_limit: value.memory_limit,
    include_memory: value.include_memory,
    assistant_name: value.assistant_name,
    onboarding_complete: value.onboarding_complete,
  };
}

export async function updateSettings(
  values: Partial<
    Pick<
      DesktopSettings,
      "history_limit" | "memory_limit" | "include_memory" | "onboarding_complete"
    >
  >,
): Promise<DesktopSettings> {
  const result = record(await rpc<unknown>("settings.update", values), "settings update");
  const settings = record(result.settings, "updated settings");
  if (
    (settings.config_path !== null && typeof settings.config_path !== "string") ||
    typeof settings.data_dir !== "string" ||
    typeof settings.history_limit !== "number" ||
    !Number.isInteger(settings.history_limit) ||
    typeof settings.memory_limit !== "number" ||
    !Number.isInteger(settings.memory_limit) ||
    typeof settings.include_memory !== "boolean" ||
    typeof settings.assistant_name !== "string" ||
    typeof settings.onboarding_complete !== "boolean"
  ) {
    throw new Error("The backend returned invalid updated settings.");
  }
  return {
    config_path: settings.config_path,
    data_dir: settings.data_dir,
    history_limit: settings.history_limit,
    memory_limit: settings.memory_limit,
    include_memory: settings.include_memory,
    assistant_name: settings.assistant_name,
    onboarding_complete: settings.onboarding_complete,
  };
}
export async function listConversations(): Promise<Conversation[]> {
  const result = record(await rpc<unknown>("chat.conversations.list", { limit: 50 }), "history");
  if (!Array.isArray(result.conversations)) {
    throw new Error("The backend returned invalid conversation history.");
  }
  return result.conversations.map(parseConversation);
}

export async function createConversation(title = "New conversation"): Promise<Conversation> {
  const result = record(
    await rpc<unknown>("chat.conversations.create", { title }),
    "created conversation",
  );
  if (typeof result.conversation_id !== "string") {
    throw new Error("The backend returned an invalid created conversation.");
  }
  const conversation = parseConversation(result.conversation);
  if (conversation.id !== result.conversation_id) {
    throw new Error("The backend returned mismatched conversation identifiers.");
  }
  return conversation;
}

export async function getMainConversation(): Promise<Conversation> {
  const result = record(await rpc<unknown>("chat.main.get"), "main conversation");
  return parseConversation(result.conversation);
}

export async function listGoals(): Promise<DesktopGoal[]> {
  const result = record(await rpc<unknown>("goals.list"), "goal list");
  if (!Array.isArray(result.goals)) throw new Error("The backend returned an invalid goal list.");
  return result.goals.map(parseGoal);
}

export async function getGoal(goalId: string): Promise<DesktopGoal> {
  const result = record(await rpc<unknown>("goals.get", { goal_id: goalId }), "goal lookup");
  if (result.goal === null) throw new Error("The requested goal is no longer available.");
  return parseGoal(result.goal);
}

export async function createGoal(
  title: string,
  description: string,
): Promise<DesktopGoal> {
  const result = record(
    await rpc<unknown>("goals.create", { title, description }),
    "created goal",
  );
  return parseGoal(result.goal);
}

export async function updateGoal(
  goalId: string,
  changes: Partial<Pick<DesktopGoal, "title" | "description" | "status" | "target_at">>,
): Promise<DesktopGoal> {
  const result = record(
    await rpc<unknown>("goals.update", {
      goal_id: goalId,
      ...changes,
    }),
    "updated goal",
  );
  return parseGoal(result.goal);
}

export async function linkGoal(
  goalId: string,
  entityType: GoalLink["entity_type"],
  entityId: string,
): Promise<boolean> {
  const result = record(
    await rpc<unknown>("goals.link", {
      goal_id: goalId,
      entity_type: entityType,
      entity_id: entityId,
    }),
    "goal link",
  );
  if (typeof result.linked !== "boolean") {
    throw new Error("The backend returned an invalid goal link result.");
  }
  return result.linked;
}

export async function deleteGoal(goalId: string): Promise<boolean> {
  const result = record(
    await rpc<unknown>("goals.delete", { goal_id: goalId }),
    "goal deletion",
  );
  if (typeof result.deleted !== "boolean") {
    throw new Error("The backend returned an invalid goal deletion result.");
  }
  return result.deleted;
}

export async function listArtifacts(): Promise<DesktopArtifactSummary[]> {
  const result = record(await rpc<unknown>("artifacts.list", { limit: 200 }), "artifact list");
  if (!Array.isArray(result.artifacts)) {
    throw new Error("The backend returned an invalid artifact list.");
  }
  return result.artifacts.map(parseDesktopArtifactSummary);
}

export async function getArtifact(artifactId: string): Promise<DesktopArtifact> {
  const result = record(
    await rpc<unknown>("artifacts.get", { artifact_id: artifactId }),
    "artifact response",
  );
  return parseDesktopArtifact(result.artifact);
}

export async function createArtifact(title: string, content: string): Promise<DesktopArtifact> {
  const result = record(
    await rpc<unknown>("artifacts.create", { title, content }),
    "artifact creation response",
  );
  return parseDesktopArtifact(result.artifact);
}

export async function updateArtifact(
  artifactId: string,
  changes: { title?: string; content?: string },
): Promise<DesktopArtifact> {
  const result = record(
    await rpc<unknown>("artifacts.update", {
      artifact_id: artifactId,
      ...changes,
    }),
    "artifact update response",
  );
  return parseDesktopArtifact(result.artifact);
}

export async function deleteArtifact(artifactId: string): Promise<boolean> {
  const result = record(
    await rpc<unknown>("artifacts.delete", { artifact_id: artifactId }),
    "artifact deletion response",
  );
  if (typeof result.deleted !== "boolean") {
    throw new Error("The backend returned an invalid artifact deletion response.");
  }
  return result.deleted;
}

export async function renameConversation(conversationId: string, title: string): Promise<void> {
  const result = record(
    await rpc<unknown>("chat.conversations.rename", { conversation_id: conversationId, title }),
    "conversation rename",
  );
  if (result.conversation_id !== conversationId || result.renamed !== true) {
    throw new Error("The backend did not confirm the conversation rename.");
  }
}

export async function deleteConversation(conversationId: string): Promise<boolean> {
  const value = record(
    await rpc<unknown>("chat.conversations.delete", { conversation_id: conversationId }),
    "conversation deletion",
  );
  if (typeof value.deleted !== "boolean") {
    throw new Error("The backend returned an invalid conversation deletion response.");
  }
  return value.deleted;
}

export async function loadMessages(conversationId: string): Promise<ChatMessage[]> {
  const result = record(
    await rpc<unknown>("chat.history", { conversation_id: conversationId, limit: 200 }),
    "conversation messages",
  );
  if (!Array.isArray(result.messages)) {
    throw new Error("The backend returned invalid conversation messages.");
  }
  return result.messages.map((item) => {
    const value = record(item, "message");
    if (
      typeof value.id !== "string" ||
      typeof value.conversation_id !== "string" ||
      (value.role !== "user" && value.role !== "assistant") ||
      typeof value.content !== "string" ||
      typeof value.created_at !== "string"
    ) {
      throw new Error("The backend returned invalid conversation messages.");
    }
    const provenance = value.provenance;
    if (provenance !== undefined && !isRecord(provenance)) {
      throw new Error("The backend returned invalid conversation messages.");
    }
    const status = isRecord(provenance) ? provenance.status : undefined;
    if (
      status !== undefined &&
      status !== "in_progress" &&
      status !== "completed" &&
      status !== "interrupted" &&
      status !== "failed"
    ) {
      throw new Error("The backend returned invalid conversation messages.");
    }
    return {
      id: value.id,
      conversation_id: value.conversation_id,
      role: value.role,
      content: value.content,
      created_at: value.created_at,
      ...(status ? { status } : {}),
    };
  });
}

export async function sendChat(
  text: string,
  executionId: string,
  conversationId?: string,
): Promise<ChatResult> {
  const params: Record<string, unknown> = {
    text,
    execution_id: executionId,
  };
  if (conversationId) params.conversation_id = conversationId;
  const value = record(await rpc<unknown>("chat.send", params), "chat response");
  const elapsedMs = value.elapsed_ms;
  if (typeof elapsedMs !== "number" || !Number.isFinite(elapsedMs)) {
    throw new Error("The backend returned an invalid chat response.");
  }
  return {
    execution_id: requiredString(value, "execution_id", "chat response"),
    conversation_id: requiredString(value, "conversation_id", "chat response"),
    reply: requiredString(value, "reply", "chat response"),
    user_message_id: requiredString(value, "user_message_id", "chat response"),
    assistant_message_id: requiredString(value, "assistant_message_id", "chat response"),
    elapsed_ms: elapsedMs,
  };
}

export async function cancelChat(executionId: string): Promise<boolean> {
  const value = record(
    await rpc<unknown>("chat.cancel", { execution_id: executionId }),
    "cancellation response",
  );
  if (typeof value.cancelled !== "boolean") {
    throw new Error("The backend returned an invalid cancellation response.");
  }
  return value.cancelled;
}

export async function respondToApproval(
  request: ApprovalRequestView,
  approved: boolean,
): Promise<void> {
  const result = record(
    await rpc<unknown>("approval.respond", {
      request_id: request.requestId,
      execution_id: request.executionId,
      operation_fingerprint: request.operationFingerprint,
      policy_revision: request.policyRevision,
      approved,
    }),
    "approval response",
  );
  if (
    result.request_id !== request.requestId ||
    typeof result.approved !== "boolean" ||
    !["approved", "denied", "expired"].includes(String(result.state))
  ) {
    throw new Error("The backend returned an invalid approval response.");
  }
}

export async function listTasks(): Promise<DesktopTask[]> {
  const result = record(await rpc<unknown>("task.list", { limit: 200 }), "task list");
  if (!Array.isArray(result.tasks)) throw new Error("The backend returned an invalid task list.");
  return result.tasks.map(parseTask);
}

export async function createTask(
  prompt: string,
  schedule: TaskSchedule,
  requiresApproval: boolean,
): Promise<DesktopTask> {
  const result = record(
    await rpc<unknown>("task.create", {
      prompt,
      schedule,
      requires_approval: requiresApproval,
    }),
    "task creation",
  );
  const taskId = requiredString(result, "task_id", "task creation");
  const task = parseTask(result.task);
  if (task.id !== taskId) {
    throw new Error("The backend returned an invalid task creation response.");
  }
  return task;
}

export async function getTask(taskId: string): Promise<DesktopTask> {
  const result = record(await rpc<unknown>("task.get", { task_id: taskId }), "task details");
  return parseTask(result.task);
}

export async function getTaskHistory(taskId: string): Promise<DesktopTaskEvent[]> {
  const result = record(
    await rpc<unknown>("task.history", { task_id: taskId, limit: 50 }),
    "task history",
  );
  if (!Array.isArray(result.events)) {
    throw new Error("The backend returned an invalid task history.");
  }
  return result.events.map((item) => {
    const event = record(item, "task history entry");
    const fromState = event.from_state;
    if (
      typeof event.id !== "number" ||
      !Number.isInteger(event.id) ||
      event.id < 1 ||
      event.task_id !== taskId ||
      (fromState !== null && typeof fromState !== "string") ||
      typeof event.to_state !== "string" ||
      typeof event.reason !== "string" ||
      typeof event.created_at !== "string"
    ) {
      throw new Error("The backend returned an invalid task history entry.");
    }
    return {
      id: event.id,
      task_id: taskId,
      from_state: fromState,
      to_state: event.to_state,
      reason: event.reason,
      created_at: event.created_at,
    };
  });
}

function parseTask(item: unknown): DesktopTask {
  const value = record(item, "task");
  const nullableString = (field: string): string | null => {
    const fieldValue = value[field];
    if (fieldValue !== null && typeof fieldValue !== "string") {
      throw new Error("The backend returned an invalid task.");
    }
    return fieldValue as string | null;
  };
  const booleanValue = (field: string): boolean => {
    const fieldValue = value[field];
    if (typeof fieldValue !== "boolean") {
      throw new Error("The backend returned an invalid task.");
    }
    return fieldValue;
  };
  if (
    typeof value.id !== "string" ||
    typeof value.prompt !== "string" ||
    typeof value.state !== "string" ||
    typeof value.runner !== "string" ||
    typeof value.created_at !== "string" ||
    typeof value.updated_at !== "string" ||
    typeof value.attempt !== "number" ||
    !isRecord(value.schedule)
  ) {
    throw new Error("The backend returned an invalid task.");
  }
  return {
    id: value.id,
    prompt: value.prompt,
    state: value.state,
    runner: value.runner,
    created_at: value.created_at,
    updated_at: value.updated_at,
    next_run_at: nullableString("next_run_at"),
    started_at: nullableString("started_at"),
    finished_at: nullableString("finished_at"),
    attempt: value.attempt,
    idempotent: booleanValue("idempotent"),
    pause_requested: booleanValue("pause_requested"),
    cancel_requested: booleanValue("cancel_requested"),
    last_error: nullableString("last_error"),
    last_result: nullableString("last_result"),
    schedule: value.schedule,
  };
}

export async function pauseTask(taskId: string): Promise<boolean> {
  const result = record(
    await rpc<unknown>("task.pause", { task_id: taskId }),
    "task pause",
  );
  if (typeof result.paused !== "boolean") {
    throw new Error("The backend returned an invalid task pause response.");
  }
  return result.paused;
}

export async function resumeTask(
  taskId: string,
  allowSideEffects: boolean,
): Promise<boolean> {
  const result = record(
    await rpc<unknown>("task.resume", {
      task_id: taskId,
      allow_side_effects: allowSideEffects,
    }),
    "task resume",
  );
  if (typeof result.resumed !== "boolean") {
    throw new Error("The backend returned an invalid task resume response.");
  }
  return result.resumed;
}

export async function retryTask(
  taskId: string,
  allowSideEffects: boolean,
): Promise<boolean> {
  const result = record(
    await rpc<unknown>("task.retry", {
      task_id: taskId,
      allow_side_effects: allowSideEffects,
    }),
    "task retry",
  );
  if (typeof result.retried !== "boolean") {
    throw new Error("The backend returned an invalid task retry response.");
  }
  return result.retried;
}

export async function approveTask(taskId: string): Promise<boolean> {
  const result = record(
    await rpc<unknown>("task.approve", { task_id: taskId }),
    "task approval",
  );
  if (typeof result.approved !== "boolean") {
    throw new Error("The backend returned an invalid task approval response.");
  }
  return result.approved;
}

export async function rejectTask(taskId: string): Promise<boolean> {
  const result = record(
    await rpc<unknown>("task.reject", { task_id: taskId }),
    "task rejection",
  );
  if (typeof result.rejected !== "boolean") {
    throw new Error("The backend returned an invalid task rejection response.");
  }
  return result.rejected;
}

export async function cancelTask(taskId: string): Promise<boolean> {
  const result = record(await rpc<unknown>("task.cancel", { task_id: taskId }), "task cancellation");
  if (typeof result.cancelled !== "boolean") {
    throw new Error("The backend returned an invalid task cancellation response.");
  }
  return result.cancelled;
}

export async function loadIntegrationCatalog(): Promise<IntegrationCatalogItem[]> {
  const result = record(
    await rpc<unknown>("integrations.catalog"),
    "integration catalog",
  );
  if (!Array.isArray(result.integrations)) {
    throw new Error("The backend returned an invalid integration catalog.");
  }
  return result.integrations.map((item) => {
    const value = record(item, "integration");
    if (
      typeof value.id !== "string" ||
      typeof value.name !== "string" ||
      typeof value.description !== "string" ||
      typeof value.auth !== "string" ||
      typeof value.install !== "string" ||
      typeof value.setup !== "string" ||
      typeof value.status !== "string" ||
      (value.suggested_command !== null && typeof value.suggested_command !== "string") ||
      !Array.isArray(value.capabilities) ||
      !Array.isArray(value.required_permissions)
    ) {
      throw new Error("The backend returned an invalid integration.");
    }
    return {
      id: value.id,
      name: value.name,
      description: value.description,
      auth: value.auth,
      install: value.install,
      setup: value.setup,
      status: value.status,
      suggested_command: value.suggested_command,
      capabilities: value.capabilities.filter((entry): entry is string => typeof entry === "string"),
      required_permissions: value.required_permissions.filter(
        (entry): entry is string => typeof entry === "string",
      ),
    };
  });
}

export async function loadIntegrationConnections(): Promise<IntegrationConnection[]> {
  const result = record(
    await rpc<unknown>("integrations.connections"),
    "integration connections",
  );
  if (!Array.isArray(result.connections)) {
    throw new Error("The backend returned an invalid integration connections list.");
  }
  return result.connections.map(parseIntegrationConnection);
}

function parseIntegrationConnection(item: unknown): IntegrationConnection {
  const value = record(item, "integration connection");
  if (
    typeof value.id !== "string" ||
    typeof value.integration_id !== "string" ||
    typeof value.display_name !== "string" ||
    typeof value.server_name !== "string" ||
    (value.transport !== "stdio" && value.transport !== "streamable_http") ||
    typeof value.enabled !== "boolean"
  ) {
    throw new Error("The backend returned an invalid integration connection.");
  }
  const lastHealth = value.last_health;
  const lastError = value.last_error;
  if (
    (lastHealth !== null && typeof lastHealth !== "string") ||
    (lastError !== null && typeof lastError !== "string")
  ) {
    throw new Error("The backend returned an invalid integration connection.");
  }
  return {
    id: value.id,
    integration_id: value.integration_id,
    display_name: value.display_name,
    server_name: value.server_name,
    transport: value.transport,
    enabled: value.enabled,
    last_health: lastHealth,
    last_error: lastError,
  };
}

export async function connectIntegration(
  input: IntegrationConnectInput,
): Promise<IntegrationConnection> {
  const result = record(
    await rpc<unknown>("integrations.connect", {
      integration_id: input.integration_id,
      server_name: input.server_name,
      display_name: input.display_name,
      transport: input.transport,
      command: input.command,
      args: input.args,
      url: input.url,
      headers_env: input.headers_env,
      credential_env: input.credential_env,
      trusted: input.trusted,
    }),
    "integration connection",
  );
  const connection = parseIntegrationConnection(result.connection);
  if (connection.enabled) {
    throw new Error("The backend unexpectedly enabled a new integration connection.");
  }
  return connection;
}

export async function testIntegration(connectionId: string): Promise<IntegrationTestResult> {
  const value = record(
    await rpc<unknown>("integrations.test", { connection_id: connectionId }),
    "integration test result",
  );
  if (
    typeof value.connection_id !== "string" ||
    typeof value.healthy !== "boolean" ||
    (value.error !== null && typeof value.error !== "string") ||
    typeof value.tool_count !== "number" ||
    !Number.isInteger(value.tool_count) ||
    value.tool_count < 0 ||
    !Array.isArray(value.tools) ||
    typeof value.tools_truncated !== "boolean"
  ) {
    throw new Error("The backend returned an invalid integration test result.");
  }
  const tools = value.tools.map((item) => {
    const tool = record(item, "integration test tool");
    if (
      typeof tool.id !== "string" ||
      typeof tool.name !== "string" ||
      typeof tool.description !== "string"
    ) {
      throw new Error("The backend returned an invalid integration test tool.");
    }
    return { id: tool.id, name: tool.name, description: tool.description };
  });
  return {
    connection_id: value.connection_id,
    healthy: value.healthy,
    error: value.error,
    tool_count: value.tool_count,
    tools,
    tools_truncated: value.tools_truncated,
  };
}

export async function disconnectIntegration(connectionId: string): Promise<boolean> {
  const result = record(
    await rpc<unknown>("integrations.disconnect", { connection_id: connectionId }),
    "integration disconnect",
  );
  if (typeof result.disconnected !== "boolean") {
    throw new Error("The backend returned an invalid integration disconnect response.");
  }
  return result.disconnected;
}

export async function setIntegrationEnabled(connectionId: string, enabled: boolean): Promise<boolean> {
  const result = record(
    await rpc<unknown>("integrations.set_enabled", { connection_id: connectionId, enabled }),
    "integration update",
  );
  return result.enabled === true;
}
