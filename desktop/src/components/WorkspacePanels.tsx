import { createEffect, createSignal, For, Show } from "solid-js";
import type {
  DesktopSettings,
  DesktopTask,
  DesktopTaskEvent,
  IntegrationCatalogItem,
  IntegrationConnectInput,
  IntegrationConnection,
  IntegrationTestResult,
  ProviderProfileInput,
} from "../desktopApi";
import type { ProviderStatus } from "../desktopProtocol";
import type { AppearancePreference } from "../appearance";
import ProviderSettingsCard from "./ProviderSettingsCard";
import {
  buildTaskSchedule,
  localDateTimeValue,
  type TaskSchedule,
  type TaskScheduleDraft,
} from "../taskSchedule";
import {
  buildIntegrationConnectInput,
  suggestedStdioCommand,
} from "../integrationForm";

export interface ActivityEntry {
  id: number;
  timestamp: string;
  label: string;
}

interface TaskWorkspaceProps {
  tasks: DesktopTask[];
  taskEngineActive: boolean;
  loading: boolean;
  error: string;
  cancellingId?: string;
  actingId?: string;
  creating: boolean;
  historyTaskId?: string;
  historyEvents: DesktopTaskEvent[];
  historyLoadingId?: string;
  onRefresh: () => void;
  onCreate: (
    prompt: string,
    schedule: TaskSchedule,
    requiresApproval: boolean,
  ) => Promise<boolean>;
  onApprove: (taskId: string) => void;
  onReject: (taskId: string) => void;
  onPause: (taskId: string) => void;
  onResume: (task: DesktopTask) => void;
  onRetry: (task: DesktopTask) => void;
  onHistory: (taskId: string) => void;
  onCancel: (taskId: string) => void;
}

type ScheduleKind = TaskScheduleDraft["kind"];

function defaultScheduleTime(): string {
  const nextMinute = new Date(Math.ceil((Date.now() + 60_000) / 60_000) * 60_000);
  return localDateTimeValue(nextMinute);
}

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function taskEventLabel(event: DesktopTaskEvent): string {
  const to = event.to_state.replace(/_/g, " ");
  if (!event.from_state) return `Created · ${to}`;
  const from = event.from_state.replace(/_/g, " ");
  return from === to ? `${to} update` : `${from} → ${to}`;
}

function taskStateLabel(state: string): string {
  const labels: Record<string, string> = {
    pending: "Scheduled",
    running: "In progress",
    waiting_approval: "Needs your okay",
    completed: "All done",
    failed: "Needs a retry",
    interrupted: "Paused unexpectedly",
    paused: "Paused",
    cancelled: "Cancelled",
    rejected: "Not approved",
  };
  return labels[state] ?? state.replace(/_/g, " ");
}

function TaskCreateForm(
  props: Pick<TaskWorkspaceProps, "creating" | "onCreate"> & { disabled: boolean },
) {
  const [prompt, setPrompt] = createSignal("");
  const [kind, setKind] = createSignal<ScheduleKind>("once");
  const [runAt, setRunAt] = createSignal(defaultScheduleTime());
  const [intervalMinutes, setIntervalMinutes] = createSignal("60");
  const [recurringAt, setRecurringAt] = createSignal("09:00");
  const [weekday, setWeekday] = createSignal("0");
  const [until, setUntil] = createSignal("");
  const [requiresApproval, setRequiresApproval] = createSignal(false);
  const [formError, setFormError] = createSignal("");

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (props.disabled || props.creating) return;
    setFormError("");
    try {
      let schedule: TaskScheduleDraft;
      if (kind() === "once") {
        schedule = { kind: "once", atLocal: runAt() };
      } else if (kind() === "interval") {
        schedule = {
          kind: "interval",
          intervalMinutes: intervalMinutes(),
          untilLocal: until(),
        };
      } else if (kind() === "daily") {
        schedule = {
          kind: "daily",
          at: recurringAt(),
          timezone: localTimeZone(),
          untilLocal: until(),
        };
      } else {
        schedule = {
          kind: "weekly",
          at: recurringAt(),
          weekday: Number(weekday()),
          timezone: localTimeZone(),
          untilLocal: until(),
        };
      }
      const validatedSchedule = buildTaskSchedule(schedule);
      const created = await props.onCreate(
        prompt().trim(),
        validatedSchedule,
        requiresApproval(),
      );
      if (created) setPrompt("");
    } catch (failure) {
      setFormError(
        failure instanceof Error ? failure.message : "The task schedule is invalid.",
      );
    }
  }

  return (
    <form class="task-create-form" onSubmit={(event) => void submit(event)}>
      <label class="task-prompt-field" for="task-prompt">
        <span>What should Mellumi do?</span>
        <textarea
          id="task-prompt"
          rows="3"
          maxlength="32768"
          required
          value={prompt()}
          onInput={(event) => setPrompt(event.currentTarget.value)}
          placeholder="Example: Summarize new releases from the projects I’m following."
          disabled={props.disabled || props.creating}
        />
      </label>

      <div class="task-schedule-fields">
        <label for="task-schedule-kind">
          <span>Schedule</span>
          <select
            id="task-schedule-kind"
            value={kind()}
            onChange={(event) => setKind(event.currentTarget.value as ScheduleKind)}
            disabled={props.disabled || props.creating}
          >
            <option value="once">Once</option>
            <option value="interval">Every interval</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </label>
        <Show when={kind() === "once"}>
          <label for="task-run-at">
            <span>Run at (local time)</span>
            <input
              id="task-run-at"
              type="datetime-local"
              required
              value={runAt()}
              onInput={(event) => setRunAt(event.currentTarget.value)}
              disabled={props.disabled || props.creating}
            />
          </label>
        </Show>
        <Show when={kind() === "interval"}>
          <label for="task-interval">
            <span>Repeat every (minutes)</span>
            <input
              id="task-interval"
              type="number"
              min="1"
              max="525600"
              step="1"
              required
              value={intervalMinutes()}
              onInput={(event) => setIntervalMinutes(event.currentTarget.value)}
              disabled={props.disabled || props.creating}
            />
          </label>
        </Show>
        <Show when={kind() === "daily" || kind() === "weekly"}>
          <label for="task-recurring-at">
            <span>Local time</span>
            <input
              id="task-recurring-at"
              type="time"
              required
              value={recurringAt()}
              onInput={(event) => setRecurringAt(event.currentTarget.value)}
              disabled={props.disabled || props.creating}
            />
          </label>
        </Show>
        <Show when={kind() === "weekly"}>
          <label for="task-weekday">
            <span>Day</span>
            <select
              id="task-weekday"
              value={weekday()}
              onChange={(event) => setWeekday(event.currentTarget.value)}
              disabled={props.disabled || props.creating}
            >
              <option value="0">Monday</option>
              <option value="1">Tuesday</option>
              <option value="2">Wednesday</option>
              <option value="3">Thursday</option>
              <option value="4">Friday</option>
              <option value="5">Saturday</option>
              <option value="6">Sunday</option>
            </select>
          </label>
        </Show>
        <Show when={kind() !== "once"}>
          <label for="task-until">
            <span>End recurrence (optional)</span>
            <input
              id="task-until"
              type="datetime-local"
              value={until()}
              onInput={(event) => setUntil(event.currentTarget.value)}
              disabled={props.disabled || props.creating}
            />
          </label>
        </Show>
      </div>
      <Show when={kind() === "daily" || kind() === "weekly"}>
        <p class="task-timezone-note">Uses {localTimeZone()} for daylight-saving changes.</p>
      </Show>
      <label class="task-approval-option">
        <input
          type="checkbox"
          checked={requiresApproval()}
          onChange={(event) => setRequiresApproval(event.currentTarget.checked)}
          disabled={props.disabled || props.creating}
        />
        <span>Require approval before the first run</span>
      </label>
      <Show when={formError()}>
        <p class="panel-error" role="alert">
          {formError()}
        </p>
      </Show>
      <button
        class="task-create-button"
        type="submit"
        disabled={props.disabled || props.creating || !prompt().trim()}
      >
        {props.creating ? "Creating task…" : "Create task"}
      </button>
    </form>
  );
}

export function TaskWorkspace(props: TaskWorkspaceProps) {
  return (
    <section class="panel-workspace" aria-labelledby="tasks-title">
      <header class="panel-heading">
        <div>
          <p class="eyebrow">Background work</p>
          <h2 id="tasks-title">Tasks</h2>
        </div>
        <button type="button" onClick={props.onRefresh} disabled={props.loading}>
          {props.loading ? "Refreshing…" : "Refresh"}
        </button>
      </header>

      <Show when={!props.taskEngineActive}>
        <p class="panel-notice" role="status">
          Task records are saved locally, but the desktop task worker is not running. Scheduled
          tasks will not execute in this build.
        </p>
      </Show>
      <Show when={props.error}>
        <p class="panel-error" role="alert">
          {props.error}
        </p>
      </Show>
      <details class="task-create-details">
        <summary>
          <span class="task-create-plus" aria-hidden="true">+</span>
          <span>Make a new task</span>
          <span class="task-create-caption">Schedule a little help for later</span>
        </summary>
        <TaskCreateForm
          disabled={!props.taskEngineActive}
          creating={props.creating}
          onCreate={props.onCreate}
        />
      </details>
      <Show
        when={!props.loading && props.tasks.length > 0}
        fallback={
          <Show when={!props.loading && !props.error}>
            <p class="panel-empty">No saved tasks.</p>
          </Show>
        }
      >
        <ul class="task-list">
          <For each={props.tasks}>
            {(task) => {
              const canCancel =
                task.state === "pending" ||
                task.state === "waiting_approval" ||
                task.state === "paused" ||
                task.state === "running";
              const canPause =
                task.state === "pending" ||
                (task.state === "running" && task.schedule.kind !== "once");
              const canResume = task.state === "paused" || task.state === "interrupted";
              return (
                <li class="task-card">
                  <div class="task-card-heading">
                    <span class="task-state">{taskStateLabel(task.state)}</span>
                    <time datetime={task.updated_at}>
                      {new Date(task.updated_at).toLocaleDateString()}
                    </time>
                  </div>
                  <p class="task-prompt">{task.prompt}</p>
                  <p class="task-next-run">
                    {task.next_run_at
                      ? `Next up · ${new Date(task.next_run_at).toLocaleString()}`
                      : task.state === "completed"
                        ? "Finished"
                        : "No upcoming run"}
                  </p>
                  <Show when={task.last_error}>
                    <p class="task-error">{task.last_error}</p>
                  </Show>
                  <Show when={task.last_result}>
                    <p class="task-result" aria-label="Task result">
                      {task.last_result}
                    </p>
                  </Show>
                  <Show when={task.state === "waiting_approval"}>
                    <div class="task-review-actions" aria-label="Task approval">
                      <button
                        class="quiet-action"
                        type="button"
                        disabled={Boolean(props.actingId)}
                        onClick={() => props.onApprove(task.id)}
                      >
                        {props.actingId === task.id ? "Updating…" : "Approve task"}
                      </button>
                      <button
                        class="quiet-action task-reject-action"
                        type="button"
                        disabled={Boolean(props.actingId)}
                        onClick={() => props.onReject(task.id)}
                      >
                        {props.actingId === task.id ? "Updating…" : "Not now"}
                      </button>
                    </div>
                  </Show>
                  <details class="task-options">
                    <summary>Manage task</summary>
                    <dl class="task-metadata">
                      <div>
                        <dt>Schedule</dt>
                        <dd>{String(task.schedule.kind ?? "One-time")}</dd>
                      </div>
                      <div>
                        <dt>Runner</dt>
                        <dd>{task.runner}</dd>
                      </div>
                      <div>
                        <dt>Attempts</dt>
                        <dd>{task.attempt}</dd>
                      </div>
                    </dl>
                    <div class="task-actions">
                    <Show when={canPause}>
                      <button
                        class="quiet-action"
                        type="button"
                        disabled={Boolean(props.actingId) || task.pause_requested}
                        onClick={() => props.onPause(task.id)}
                      >
                        {task.pause_requested
                          ? "Pausing after run…"
                          : task.state === "running"
                            ? "Pause after run"
                            : "Pause"}
                      </button>
                    </Show>
                    <Show when={canResume}>
                      <button
                        class="quiet-action"
                        type="button"
                        disabled={Boolean(props.actingId)}
                        onClick={() => props.onResume(task)}
                      >
                        {props.actingId === task.id
                          ? "Updating…"
                          : task.state === "interrupted" && !task.idempotent
                            ? "Review and resume"
                            : "Resume"}
                      </button>
                    </Show>
                    <Show when={task.state === "failed"}>
                      <button
                        class="quiet-action"
                        type="button"
                        disabled={Boolean(props.actingId)}
                        onClick={() => props.onRetry(task)}
                      >
                        {props.actingId === task.id ? "Updating…" : "Retry"}
                      </button>
                    </Show>
                    <Show when={canCancel}>
                      <button
                        class="quiet-action"
                        type="button"
                        disabled={Boolean(props.actingId) || task.cancel_requested}
                        onClick={() => props.onCancel(task.id)}
                      >
                        {task.cancel_requested
                          ? "Cancellation requested"
                          : props.cancellingId === task.id || props.actingId === task.id
                            ? "Updating…"
                            : "Cancel task"}
                      </button>
                    </Show>
                    <button
                      class="quiet-action"
                      type="button"
                      disabled={Boolean(props.historyLoadingId)}
                      aria-expanded={props.historyTaskId === task.id}
                      onClick={() => props.onHistory(task.id)}
                    >
                      {props.historyLoadingId === task.id
                        ? "Loading history…"
                        : props.historyTaskId === task.id
                          ? "Hide history"
                          : "View history"}
                    </button>
                  </div>
                  </details>
                  <Show when={props.historyTaskId === task.id}>
                    <Show
                      when={props.historyLoadingId === task.id}
                      fallback={
                        <Show
                          when={props.historyEvents.length > 0}
                          fallback={
                            <p class="task-history-empty">No recorded task events.</p>
                          }
                        >
                          <ol class="task-history" aria-label="Task history">
                            <For each={props.historyEvents}>
                              {(event) => (
                                <li>
                                  <span>{taskEventLabel(event)}</span>
                                  <time datetime={event.created_at}>
                                    {new Date(event.created_at).toLocaleString()}
                                  </time>
                                </li>
                              )}
                            </For>
                          </ol>
                        </Show>
                      }
                    >
                      <p class="task-history-empty" role="status">
                        Loading task history…
                      </p>
                    </Show>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </section>
  );
}

interface IntegrationsWorkspaceProps {
  catalog: IntegrationCatalogItem[];
  connections: IntegrationConnection[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onConnect: (input: IntegrationConnectInput) => Promise<void>;
  onTest: (connectionId: string) => Promise<IntegrationTestResult>;
  onSetEnabled: (connectionId: string, enabled: boolean) => Promise<void>;
  onDisconnect: (connectionId: string) => Promise<void>;
}

export function IntegrationsWorkspace(props: IntegrationsWorkspaceProps) {
  const [selectedIntegrationId, setSelectedIntegrationId] = createSignal("");
  const [builderOpen, setBuilderOpen] = createSignal(false);
  const [displayName, setDisplayName] = createSignal("");
  const [serverName, setServerName] = createSignal("");
  const [transport, setTransport] = createSignal<"stdio" | "streamable_http">("stdio");
  const [command, setCommand] = createSignal("");
  const [argsText, setArgsText] = createSignal("");
  const [url, setUrl] = createSignal("");
  const [credentialEnv, setCredentialEnv] = createSignal("");
  const [headerName, setHeaderName] = createSignal("");
  const [trusted, setTrusted] = createSignal(false);
  const [connecting, setConnecting] = createSignal(false);
  const [busyConnectionId, setBusyConnectionId] = createSignal<string>();
  const [actionError, setActionError] = createSignal("");
  const [testResults, setTestResults] = createSignal<Record<string, IntegrationTestResult>>({});

  const connectable = () =>
    props.catalog.filter(
      (item) =>
        item.install === "mcp" &&
        item.status !== "blocked" &&
        !props.connections.some((connection) => connection.integration_id === item.id),
    );
  const selectedIntegration = () =>
    connectable().find((item) => item.id === selectedIntegrationId());

  createEffect(() => {
    const candidates = connectable();
    const currentId = selectedIntegrationId();
    const integration =
      candidates.find((item) => item.id === currentId) ??
      candidates[0];
    if (!integration) {
      if (currentId) setSelectedIntegrationId("");
      return;
    }
    if (integration.id !== currentId) setSelectedIntegrationId(integration.id);
    const suggestion = suggestedStdioCommand(integration.suggested_command);
    setDisplayName(integration.name);
    setServerName(integration.id);
    setTransport("stdio");
    setCommand(suggestion.command);
    setArgsText(suggestion.argsText);
    setUrl("");
    setCredentialEnv("");
    setHeaderName("");
    setTrusted(false);
  });

  async function submitConnection(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (connecting()) return;
    const integration = selectedIntegration();
    if (!integration) return;
    setActionError("");
    setConnecting(true);
    try {
      const input = buildIntegrationConnectInput(integration, {
        displayName: displayName(),
        serverName: serverName(),
        transport: transport(),
        command: command(),
        argsText: argsText(),
        url: url(),
        credentialEnv: credentialEnv(),
        headerName: headerName(),
        trusted: trusted(),
      });
      await props.onConnect(input);
      setTrusted(false);
      setBuilderOpen(false);
    } catch (failure) {
      setActionError(
        failure instanceof Error ? failure.message : "The connection could not be saved.",
      );
    } finally {
      setConnecting(false);
    }
  }

  async function testConnection(connectionId: string): Promise<void> {
    if (busyConnectionId()) return;
    setActionError("");
    setBusyConnectionId(connectionId);
    try {
      const result = await props.onTest(connectionId);
      setTestResults((current) => ({ ...current, [connectionId]: result }));
    } catch (failure) {
      setActionError(
        failure instanceof Error ? failure.message : "The connection test could not run.",
      );
    } finally {
      setBusyConnectionId(undefined);
    }
  }

  async function setConnectionEnabled(
    connectionId: string,
    enabled: boolean,
  ): Promise<void> {
    if (busyConnectionId()) return;
    setActionError("");
    setBusyConnectionId(connectionId);
    try {
      await props.onSetEnabled(connectionId, enabled);
    } catch (failure) {
      setActionError(
        failure instanceof Error ? failure.message : "The connection state could not change.",
      );
    } finally {
      setBusyConnectionId(undefined);
    }
  }

  async function disconnectConnection(connectionId: string): Promise<void> {
    if (busyConnectionId()) return;
    setActionError("");
    setBusyConnectionId(connectionId);
    try {
      await props.onDisconnect(connectionId);
      setTestResults((current) => {
        const next = { ...current };
        delete next[connectionId];
        return next;
      });
    } catch (failure) {
      setActionError(
        failure instanceof Error ? failure.message : "The connection could not be removed.",
      );
    } finally {
      setBusyConnectionId(undefined);
    }
  }

  return (
    <section class="integrations-workspace" aria-labelledby="integrations-title">
      <header class="panel-heading">
        <div>
          <p class="eyebrow">A few helpful connections</p>
          <h2 id="integrations-title">Apps</h2>
        </div>
        <button type="button" onClick={props.onRefresh} disabled={props.loading}>
          {props.loading ? "Refreshing…" : "Refresh"}
        </button>
      </header>
      <p class="panel-notice">
        Apps stay off until you review the setup, test the connection, and choose to turn them on.
      </p>
      <Show when={props.error}>
        <p class="panel-error" role="alert">
          {props.error}
        </p>
      </Show>
      <Show when={actionError()}>
        <p class="panel-error" role="alert">
          {actionError()}
        </p>
      </Show>
      <Show when={props.loading}>
        <p class="panel-empty app-catalog-loading" role="status">
          Getting your apps ready…
        </p>
      </Show>
      <Show when={!props.loading && props.catalog.length === 0 && !props.error}>
        <p class="panel-empty">No apps are available right now.</p>
      </Show>
      <Show when={connectable().length > 0 && builderOpen()}>
        <section class="integration-builder">
          <div class="integration-form-heading">
            <div>
              <h3>Set up an app</h3>
              <p>It will stay off until you test and enable it.</p>
            </div>
            <button type="button" onClick={() => setBuilderOpen(false)}>Close</button>
          </div>
          <form class="integration-connect-form" onSubmit={(event) => void submitConnection(event)}>
            <div class="integration-form-fields integration-basic-fields">
            <label for="integration-to-connect">
              <span>Integration</span>
              <select
                id="integration-to-connect"
                value={selectedIntegrationId()}
                onChange={(event) => setSelectedIntegrationId(event.currentTarget.value)}
                disabled={connecting() || props.loading}
              >
                <For each={connectable()}>
                  {(integration) => <option value={integration.id}>{integration.name}</option>}
                </For>
              </select>
            </label>
            <label for="integration-display-name">
              <span>Display name</span>
              <input
                id="integration-display-name"
                maxlength="128"
                required
                value={displayName()}
                onInput={(event) => setDisplayName(event.currentTarget.value)}
                disabled={connecting() || props.loading}
              />
            </label>
            </div>
            <details class="integration-advanced-fields">
              <summary>Advanced setup details</summary>
              <div class="integration-form-fields">
            <label for="integration-server-name">
              <span>Runtime server name</span>
              <input
                id="integration-server-name"
                maxlength="64"
                pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,63}"
                required
                value={serverName()}
                onInput={(event) => setServerName(event.currentTarget.value)}
                disabled={connecting() || props.loading}
              />
            </label>
            <label for="integration-transport">
              <span>Transport</span>
              <select
                id="integration-transport"
                value={transport()}
                onChange={(event) =>
                  setTransport(event.currentTarget.value as "stdio" | "streamable_http")
                }
                disabled={connecting() || props.loading}
              >
                <option value="stdio">Local process (stdio)</option>
                <option value="streamable_http">Streamable HTTP</option>
              </select>
            </label>
            <Show when={transport() === "stdio"}>
              <label for="integration-command">
                <span>Executable command</span>
                <input
                  id="integration-command"
                  maxlength="1024"
                  required
                  value={command()}
                  onInput={(event) => setCommand(event.currentTarget.value)}
                  disabled={connecting() || props.loading}
                />
              </label>
              <label class="integration-args-field" for="integration-args">
                <span>Arguments (one per line)</span>
                <textarea
                  id="integration-args"
                  rows="3"
                  value={argsText()}
                  onInput={(event) => setArgsText(event.currentTarget.value)}
                  disabled={connecting() || props.loading}
                />
              </label>
              <Show when={selectedIntegration()?.id === "filesystem"}>
                <p class="integration-form-hint">
                  Add only directory roots you approve. The filesystem server can access the paths
                  you pass here.
                </p>
              </Show>
            </Show>
            <Show when={transport() === "streamable_http"}>
              <label class="integration-url-field" for="integration-url">
                <span>Server URL</span>
                <input
                  id="integration-url"
                  type="url"
                  maxlength="2048"
                  required
                  value={url()}
                  onInput={(event) => setUrl(event.currentTarget.value)}
                  placeholder="https://example.test/mcp"
                  disabled={connecting() || props.loading}
                />
              </label>
            </Show>
            <label for="integration-credential-env">
              <span>Credential environment variable (optional)</span>
              <input
                id="integration-credential-env"
                maxlength="128"
                pattern="[A-Za-z_][A-Za-z0-9_]*"
                value={credentialEnv()}
                onInput={(event) => setCredentialEnv(event.currentTarget.value)}
                placeholder="MCP_SERVER_TOKEN"
                disabled={connecting() || props.loading}
              />
            </label>
            <Show when={transport() === "streamable_http"}>
              <label for="integration-header-name">
                <span>HTTP header for that variable (optional)</span>
                <input
                  id="integration-header-name"
                  maxlength="128"
                  pattern="[A-Za-z0-9-]+"
                  value={headerName()}
                  onInput={(event) => setHeaderName(event.currentTarget.value)}
                  disabled={connecting() || props.loading}
                />
              </label>
            </Show>
              </div>
              <p class="integration-credential-note">
                Credentials are referenced by environment-variable name only. Secret values are not
                saved in the connection record.
              </p>
            </details>
          <label class="integration-trust-option">
            <input
              type="checkbox"
              checked={trusted()}
              onChange={(event) => setTrusted(event.currentTarget.checked)}
              disabled={connecting() || props.loading}
            />
            <span>I reviewed the setup details and trust this app’s access.</span>
          </label>
          <button
            class="integration-connect-button"
            type="submit"
            disabled={!trusted() || connecting() || props.loading || !selectedIntegration()}
          >
            {connecting() ? "Saving…" : "Save app (starts off)"}
          </button>
          </form>
        </section>
      </Show>
      <Show when={!props.loading && props.catalog.length > 0}>
        <ul class="integration-list">
          <For each={props.catalog}>
            {(integration) => {
              const connection = () =>
                props.connections.find((item) => item.integration_id === integration.id);
              return (
                <li class="integration-card">
                  <div class="integration-card-heading">
                    <div>
                      <h3>{integration.name}</h3>
                      <p>{integration.description}</p>
                    </div>
                    <span class="integration-status">
                      {connection()
                        ? connection()!.enabled
                          ? "On"
                          : "Off"
                        : integration.status === "blocked"
                          ? "Unavailable"
                          : "Ready to add"}
                    </span>
                  </div>
                  <Show
                    when={
                      !connection() &&
                      integration.install === "mcp" &&
                      integration.status !== "blocked"
                    }
                  >
                    <button
                      class="app-setup-action"
                      type="button"
                      disabled={props.loading || connecting()}
                      onClick={() => {
                        setSelectedIntegrationId(integration.id);
                        setBuilderOpen(true);
                      }}
                    >
                      Set up
                    </button>
                  </Show>
                  <details class="integration-card-details">
                    <summary>What this app can do</summary>
                    <p class="integration-setup">{integration.setup}</p>
                    <dl class="integration-metadata">
                      <div>
                        <dt>Sign-in</dt>
                        <dd>{integration.auth.replace(/_/g, " ")}</dd>
                      </div>
                      <div>
                        <dt>Connection</dt>
                        <dd>
                          {connection()
                            ? connection()!.enabled
                              ? "On"
                              : "Off"
                            : "Not connected"}
                        </dd>
                      </div>
                    </dl>
                    <Show when={integration.required_permissions.length > 0}>
                      <p class="integration-permissions">
                        Access: {integration.required_permissions.join(", ")}
                      </p>
                    </Show>
                  </details>
                  <Show when={connection()}>
                    {(saved) => {
                      const testResult = () => testResults()[saved().id];
                      const busy = () => busyConnectionId() === saved().id;
                      return (
                        <details class="integration-manage-details">
                          <summary>Manage connection</summary>
                          <div class="integration-saved-controls">
                          <p class="integration-connection-detail">
                            {saved().display_name} · {saved().server_name} ·{" "}
                            {saved().transport === "stdio" ? "stdio" : "Streamable HTTP"} ·{" "}
                            {saved().last_health ?? "not tested"}
                          </p>
                          <Show when={saved().last_error}>
                            <p class="integration-error-detail" role="status">
                              Last test: {saved().last_error}
                            </p>
                          </Show>
                          <Show when={testResult()}>
                            {(result) => (
                              <div class="integration-test-summary" role="status">
                                <p>
                                  {result().healthy
                                    ? `Healthy · ${result().tool_count} tool${result().tool_count === 1 ? "" : "s"} discovered`
                                    : `Test failed: ${result().error ?? "No tool response was received."}`}
                                </p>
                                <Show when={result().tools.length > 0}>
                                  <ul>
                                    <For each={result().tools.slice(0, 12)}>
                                      {(tool) => (
                                        <li>
                                          <strong>{tool.name}</strong>
                                          <span>{tool.description}</span>
                                        </li>
                                      )}
                                    </For>
                                  </ul>
                                </Show>
                                <Show
                                  when={result().tools.length > 12 || result().tools_truncated}
                                >
                                  <p>
                                    Showing the first 12 of {result().tool_count} discovered tools.
                                  </p>
                                </Show>
                              </div>
                            )}
                          </Show>
                          <div class="integration-actions">
                            <button
                              type="button"
                              aria-label={`Test ${saved().display_name}`}
                              onClick={() => void testConnection(saved().id)}
                              disabled={Boolean(busyConnectionId())}
                            >
                              {busy() ? "Working…" : "Test"}
                            </button>
                            <button
                              type="button"
                              aria-label={`${saved().enabled ? "Disable" : "Enable"} ${
                                saved().display_name
                              }`}
                              onClick={() =>
                                void setConnectionEnabled(saved().id, !saved().enabled)
                              }
                              disabled={
                                Boolean(busyConnectionId()) ||
                                (!saved().enabled && saved().last_health !== "healthy")
                              }
                            >
                              {saved().enabled ? "Disable" : "Enable"}
                            </button>
                            <button
                              class="integration-disconnect-action"
                              type="button"
                              aria-label={`Disconnect ${saved().display_name}`}
                              onClick={() => void disconnectConnection(saved().id)}
                              disabled={Boolean(busyConnectionId())}
                            >
                              Disconnect
                            </button>
                          </div>
                          </div>
                        </details>
                      );
                    }}
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
      <Show when={!props.loading && props.catalog.length === 0 && !props.error}>
        <p class="panel-empty">No integrations are listed by this backend.</p>
      </Show>
    </section>
  );
}

interface ActivityWorkspaceProps {
  entries: ActivityEntry[];
  pendingApprovals: number;
  onOpenChat: () => void;
}

export function ActivityWorkspace(props: ActivityWorkspaceProps) {
  return (
    <section class="panel-workspace" aria-labelledby="activity-title">
      <header class="panel-heading">
        <div>
          <p class="eyebrow">Little things to catch up on</p>
          <h2 id="activity-title">Updates</h2>
        </div>
      </header>
      <Show when={props.pendingApprovals > 0}>
        <div class="update-approval-banner" role="status">
          <span class="update-approval-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 7v5m0 4h.01M12 3 2.8 20h18.4L12 3Z" /></svg>
          </span>
          <div>
            <strong>
              {props.pendingApprovals === 1
                ? "Mellumi is waiting for your okay"
                : `${props.pendingApprovals} things are waiting for your okay`}
            </strong>
            <span>Review each request in its conversation.</span>
          </div>
          <button type="button" onClick={props.onOpenChat}>Open chat</button>
        </div>
      </Show>
      <p class="updates-scope-note">Recent moments from this app session.</p>
      <Show
        when={props.entries.length > 0}
        fallback={<p class="panel-empty">You’re all caught up.</p>}
      >
        <ol class="activity-list update-list">
          <For each={props.entries}>
            {(entry) => (
              <li>
                <span class="update-list-mark" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="m12 3 2.1 6.1L20 11l-5.9 1.9L12 19l-2.1-6.1L4 11l5.9-1.9L12 3Z" /></svg>
                </span>
                <div>
                  <span>{entry.label}</span>
                  <time datetime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time>
                </div>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </section>
  );
}

interface SettingsWorkspaceProps {
  settings?: DesktopSettings;
  provider?: ProviderStatus;
  integrationCatalog: IntegrationCatalogItem[];
  integrationConnections: IntegrationConnection[];
  integrationsLoading: boolean;
  integrationsError: string;
  appearance: AppearancePreference;
  saving: boolean;
  credentialSaving: boolean;
  onSave: (historyLimit: number, memoryLimit: number, includeMemory: boolean) => void;
  onSaveProvider: (profile: ProviderProfileInput) => Promise<boolean>;
  onSaveCredential: (secret: string) => Promise<boolean>;
  onDeleteCredential: () => Promise<boolean>;
  onRefreshProvider: () => void;
  onRefreshIntegrations: () => void;
  onConnectIntegration: (input: IntegrationConnectInput) => Promise<void>;
  onTestIntegration: (connectionId: string) => Promise<IntegrationTestResult>;
  onSetIntegrationEnabled: (connectionId: string, enabled: boolean) => Promise<void>;
  onDisconnectIntegration: (connectionId: string) => Promise<void>;
  onAppearanceChange: (appearance: AppearancePreference) => void;
}

export function SettingsWorkspace(props: SettingsWorkspaceProps) {
  const [historyLimit, setHistoryLimit] = createSignal("8");
  const [memoryLimit, setMemoryLimit] = createSignal("5");
  const [includeMemory, setIncludeMemory] = createSignal(true);

  createEffect(() => {
    const settings = props.settings;
    if (!settings) return;
    setHistoryLimit(String(settings.history_limit));
    setMemoryLimit(String(settings.memory_limit));
    setIncludeMemory(settings.include_memory);
  });

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    const history = Number(historyLimit());
    const memory = Number(memoryLimit());
    if (
      Number.isInteger(history) &&
      history >= 1 &&
      history <= 100 &&
      Number.isInteger(memory) &&
      memory >= 0 &&
      memory <= 50
    ) {
      props.onSave(history, memory, includeMemory());
    }
  }

  return (
    <section class="panel-workspace settings-workspace" aria-labelledby="settings-title">
      <header class="panel-heading settings-page-heading">
        <div>
          <p class="eyebrow">How Mellumi works on this device</p>
          <h2 id="settings-title">Settings</h2>
          <p>Changes are saved locally. Provider credentials stay in the operating-system vault.</p>
        </div>
      </header>

      <div class="settings-page-grid">
        <section class="settings-page-card settings-page-card-wide" aria-label="Model provider">
          <ProviderSettingsCard
            settings={props.settings}
            provider={props.provider}
            saving={props.saving}
            credentialSaving={props.credentialSaving}
            onSaveProvider={props.onSaveProvider}
            onSaveCredential={props.onSaveCredential}
            onDeleteCredential={props.onDeleteCredential}
            onRefreshProvider={props.onRefreshProvider}
          />
        </section>

        <section class="settings-page-card" aria-labelledby="appearance-title">
          <section class="settings-card appearance-card">
            <div class="settings-card-heading">
              <div>
                <h3 id="appearance-title">Color theme</h3>
                <p>System follows the appearance set in Windows.</p>
              </div>
            </div>
            <label class="appearance-field" for="appearance-setting">
              <span>Theme</span>
              <select
                id="appearance-setting"
                value={props.appearance}
                onChange={(event) =>
                  props.onAppearanceChange(event.currentTarget.value as AppearancePreference)
                }
              >
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
          </section>
        </section>

        <section class="settings-page-card" aria-labelledby="conversation-settings-title">
          <section class="settings-card">
            <div class="settings-card-heading">
              <div>
                <h3 id="conversation-settings-title">Conversation context</h3>
                <p>Choose how much recent chat and saved memory to include in a reply.</p>
              </div>
            </div>
            <form class="settings-form" onSubmit={submit}>
              <label>
                <span>Recent turns</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  required
                  value={historyLimit()}
                  onInput={(event) => setHistoryLimit(event.currentTarget.value)}
                  disabled={!props.settings || props.saving}
                />
              </label>
              <label>
                <span>Relevant memories</span>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="1"
                  required
                  value={memoryLimit()}
                  onInput={(event) => setMemoryLimit(event.currentTarget.value)}
                  disabled={!props.settings || props.saving}
                />
              </label>
              <label class="settings-memory-toggle" for="include-memory-setting">
                <input
                  id="include-memory-setting"
                  type="checkbox"
                  checked={includeMemory()}
                  onChange={(event) => setIncludeMemory(event.currentTarget.checked)}
                  disabled={!props.settings || props.saving}
                />
                <span>Use saved memories in replies</span>
              </label>
              <button
                id="save-conversation-preferences"
                class="conversation-action-primary"
                type="submit"
                disabled={!props.settings || props.saving}
              >
                {props.saving ? "Saving…" : "Save preferences"}
              </button>
            </form>
          </section>
        </section>

        <section class="settings-page-card" aria-labelledby="storage-settings-title">
          <Show when={props.settings}>
            <section class="settings-card">
              <h3 id="storage-settings-title">Local data</h3>
              <p class="settings-hint">
                Conversations, goals, tasks and Library notes remain in the local database.
              </p>
              <p class="settings-path">
                Data folder <code dir="ltr">{props.settings?.data_dir}</code>
              </p>
            </section>
          </Show>
        </section>

        <section class="settings-page-card settings-page-card-wide" aria-labelledby="integrations-title">
          <IntegrationsWorkspace
            catalog={props.integrationCatalog}
            connections={props.integrationConnections}
            loading={props.integrationsLoading}
            error={props.integrationsError}
            onRefresh={props.onRefreshIntegrations}
            onConnect={props.onConnectIntegration}
            onTest={props.onTestIntegration}
            onSetEnabled={props.onSetIntegrationEnabled}
            onDisconnect={props.onDisconnectIntegration}
          />
        </section>
      </div>
    </section>
  );
}
