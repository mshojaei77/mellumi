import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import {
  approveTask,
  cancelChat,
  cancelTask,
  checkBackend,
  connectIntegration,
  configureProvider,
  createConversation,
  createTask,
  deleteProviderCredential,
  deleteConversation,
  disconnectIntegration,
  getProviderStatus,
  getSettings,
  getTaskHistory,
  listConversations,
  listTasks,
  loadIntegrationCatalog,
  loadIntegrationConnections,
  loadMessages,
  pauseTask,
  renameConversation,
  rejectTask,
  resumeTask,
  retryTask,
  respondToApproval,
  saveProviderCredential,
  sendChat,
  setIntegrationEnabled,
  subscribeToDesktopEvents,
  testIntegration,
  updateSettings,
  type ChatMessage,
  type Conversation,
  type DesktopSettings,
  type DesktopTask,
  type DesktopTaskEvent,
  type IntegrationCatalogItem,
  type IntegrationConnectInput,
  type IntegrationConnection,
  type IntegrationTestResult,
  type ProviderProfileInput,
} from "./desktopApi";
import type { TaskSchedule } from "./taskSchedule";
import {
  chatDeltaDisposition,
  decodeApprovalRequest,
  decodeChatDelta,
  providerReadiness,
  type ApprovalRequestView,
  type DesktopEvent,
  type ProviderStatus,
} from "./desktopProtocol";
import ConversationSidebar, { type WorkspaceView } from "./components/ConversationSidebar";
import MessageTimeline from "./components/MessageTimeline";
import {
  ActivityWorkspace,
  IntegrationsWorkspace,
  SettingsWorkspace,
  TaskWorkspace,
  type ActivityEntry,
} from "./components/WorkspacePanels";
import "./App.css";

type EngineStatus = "checking" | "ready" | "offline";
type ActiveExecution = {
  id: string;
  cancelRequested: boolean;
  lastSequence: number;
  conversationId?: string;
  streamInterrupted: boolean;
};

function errorText(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  return "The request could not be completed.";
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function App() {
  const [activeView, setActiveView] = createSignal<WorkspaceView>("chat");
  const [engineStatus, setEngineStatus] = createSignal<EngineStatus>("checking");
  const [taskEngineActive, setTaskEngineActive] = createSignal(false);
  const [providerStatus, setProviderStatus] = createSignal<ProviderStatus>();
  const [settings, setSettings] = createSignal<DesktopSettings>();
  const [conversations, setConversations] = createSignal<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = createSignal<string>();
  const [messages, setMessages] = createSignal<ChatMessage[]>([]);
  const [streamedReply, setStreamedReply] = createSignal("");
  const [pendingApprovals, setPendingApprovals] = createSignal<ApprovalRequestView[]>([]);
  const [approvalResponding, setApprovalResponding] = createSignal<string>();
  const [draft, setDraft] = createSignal("");
  const [execution, setExecution] = createSignal<ActiveExecution>();
  const [activity, setActivity] = createSignal("");
  const [error, setError] = createSignal("");
  const [conversationBusy, setConversationBusy] = createSignal(false);
  const [editingTitle, setEditingTitle] = createSignal(false);
  const [titleDraft, setTitleDraft] = createSignal("");
  const [tasks, setTasks] = createSignal<DesktopTask[]>([]);
  const [tasksLoading, setTasksLoading] = createSignal(false);
  const [tasksError, setTasksError] = createSignal("");
  const [cancellingTaskId, setCancellingTaskId] = createSignal<string>();
  const [taskActionId, setTaskActionId] = createSignal<string>();
  const [creatingTask, setCreatingTask] = createSignal(false);
  const [taskHistoryTaskId, setTaskHistoryTaskId] = createSignal<string>();
  const [taskHistoryEvents, setTaskHistoryEvents] = createSignal<DesktopTaskEvent[]>([]);
  const [taskHistoryLoadingId, setTaskHistoryLoadingId] = createSignal<string>();
  const [integrationCatalog, setIntegrationCatalog] = createSignal<IntegrationCatalogItem[]>([]);
  const [integrationConnections, setIntegrationConnections] =
    createSignal<IntegrationConnection[]>([]);
  const [integrationsLoading, setIntegrationsLoading] = createSignal(false);
  const [integrationsError, setIntegrationsError] = createSignal("");
  const [settingsSaving, setSettingsSaving] = createSignal(false);
  const [credentialSaving, setCredentialSaving] = createSignal(false);
  const [activityEntries, setActivityEntries] = createSignal<ActivityEntry[]>([]);
  const [mobileHistoryOpen, setMobileHistoryOpen] = createSignal(
    typeof window === "undefined" || window.innerWidth > 700,
  );
  let disposed = false;
  let initializationInProgress = false;
  let unlisten: (() => void) | undefined;
  let conversationLoad = 0;
  let historyRail: HTMLElement | undefined;
  let historyToggle: HTMLButtonElement | undefined;
  let newConversationButton: HTMLButtonElement | undefined;
  let previousHistoryOpen = mobileHistoryOpen();
  let activitySequence = 0;
  let taskRefreshInProgress = false;
  let previousTaskStates = new Map<string, string>();
  let approvalDialog: HTMLDialogElement | undefined;

  const readiness = () => {
    const status = providerStatus();
    return status ? providerReadiness(status) : "configuration-missing";
  };
  const canChat = () => engineStatus() === "ready" && readiness() === "ready";
  const providerCheckFailed = () =>
    !providerStatus() && error().startsWith("Could not read model status:");
  const syncHistoryVisibility = () => setMobileHistoryOpen(window.innerWidth > 700);
  const handleMobileEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && window.innerWidth <= 700 && mobileHistoryOpen()) {
      setMobileHistoryOpen(false);
    }
  };
  const closeMobileHistory = () => {
    if (window.innerWidth <= 700) setMobileHistoryOpen(false);
  };
  const currentConversation = () =>
    conversations().find((item) => item.id === activeConversationId());
  const viewTitle = () =>
    ({
      chat: "Chat",
      tasks: "Tasks",
      integrations: "Integrations",
      activity: "Activity",
      settings: "Settings",
    })[activeView()];

  function recordActivity(label: string): void {
    setActivityEntries((entries) =>
      [
        {
          id: ++activitySequence,
          timestamp: new Date().toISOString(),
          label,
        },
        ...entries,
      ].slice(0, 100),
    );
  }

  function clearExecutionApprovals(executionId: string): void {
    const clearedIds = new Set(
      pendingApprovals()
        .filter((request) => request.executionId === executionId)
        .map((request) => request.requestId),
    );
    setPendingApprovals((current) =>
      current.filter((request) => request.executionId !== executionId),
    );
    setApprovalResponding((current) =>
      current && clearedIds.has(current) ? undefined : current,
    );
  }

  createEffect(() => {
    const isOpen = mobileHistoryOpen();
    if (window.innerWidth <= 700 && isOpen !== previousHistoryOpen) {
      queueMicrotask(() => {
        const target = isOpen
          ? newConversationButton?.disabled
            ? historyRail
            : newConversationButton
          : historyToggle;
        target?.focus();
      });
    }
    previousHistoryOpen = isOpen;
  });

  createEffect(() => {
    const view = activeView();
    if (view === "tasks") {
      void refreshTasks();
      const interval = window.setInterval(() => void refreshTasks(), 5_000);
      onCleanup(() => window.clearInterval(interval));
    }
    if (view === "integrations") void refreshIntegrations();
  });

  createEffect(() => {
    const hasApprovals = pendingApprovals().length > 0;
    if (!approvalDialog) return;
    if (hasApprovals && !approvalDialog.open) {
      approvalDialog.showModal();
      queueMicrotask(() =>
        approvalDialog?.querySelector<HTMLButtonElement>("[data-approval-deny]")?.focus(),
      );
    } else if (!hasApprovals && approvalDialog.open) {
      approvalDialog.close();
    }
  });

  async function refreshTasks(): Promise<void> {
    if (taskRefreshInProgress) return;
    taskRefreshInProgress = true;
    setTasksLoading(true);
    setTasksError("");
    try {
      const currentTasks = await listTasks();
      if (!disposed) {
        for (const task of currentTasks) {
          const previousState = previousTaskStates.get(task.id);
          if (previousState !== undefined && previousState !== task.state) {
            if (task.state === "completed") recordActivity("Scheduled task completed");
            else if (task.state === "failed") recordActivity("Scheduled task failed");
            else if (task.state === "waiting_approval") {
              recordActivity("Scheduled task needs approval");
            }
          }
        }
        previousTaskStates = new Map(currentTasks.map((task) => [task.id, task.state]));
        setTasks(currentTasks);
      }
    } catch (failure) {
      if (!disposed) setTasksError(`Could not load tasks: ${errorText(failure)}`);
    } finally {
      taskRefreshInProgress = false;
      if (!disposed) setTasksLoading(false);
    }
  }

  async function refreshIntegrations(): Promise<void> {
    setIntegrationsLoading(true);
    setIntegrationsError("");
    const [catalogResult, connectionsResult] = await Promise.allSettled([
      loadIntegrationCatalog(),
      loadIntegrationConnections(),
    ]);
    if (disposed) return;
    if (catalogResult.status === "fulfilled") {
      setIntegrationCatalog(catalogResult.value);
    } else {
      setIntegrationsError(`Could not load the integration catalog: ${errorText(catalogResult.reason)}`);
    }
    if (connectionsResult.status === "fulfilled") {
      setIntegrationConnections(connectionsResult.value);
    } else {
      setIntegrationsError((current) =>
        current
          ? `${current} Saved connection records are also unavailable.`
          : `Could not load saved connection records: ${errorText(connectionsResult.reason)}`,
      );
    }
    setIntegrationsLoading(false);
  }

  async function connectSavedIntegration(input: IntegrationConnectInput): Promise<void> {
    const connection = await connectIntegration(input);
    recordActivity(`Saved ${connection.display_name} disabled`);
    await refreshIntegrations();
  }

  async function testSavedIntegration(connectionId: string): Promise<IntegrationTestResult> {
    const result = await testIntegration(connectionId);
    recordActivity(result.healthy ? "Integration test passed" : "Integration test failed");
    await refreshIntegrations();
    return result;
  }

  async function setSavedIntegrationEnabled(
    connectionId: string,
    enabled: boolean,
  ): Promise<void> {
    const updated = await setIntegrationEnabled(connectionId, enabled);
    if (!updated) throw new Error("That connection no longer exists.");
    await refreshIntegrations();
    recordActivity(enabled ? "Integration enabled" : "Integration disabled");
  }

  async function disconnectSavedIntegration(connectionId: string): Promise<void> {
    const disconnected = await disconnectIntegration(connectionId);
    if (!disconnected) throw new Error("That connection no longer exists.");
    await refreshIntegrations();
    recordActivity("Integration disconnected");
  }

  async function initialize(): Promise<void> {
    if (initializationInProgress || disposed) return;
    initializationInProgress = true;
    setEngineStatus("checking");
    setProviderStatus(undefined);
    setError("");

    try {
      let lastFailure: unknown;
      let backendReady = false;
      let taskWorkerReady = false;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const capabilities = await checkBackend();
          taskWorkerReady = capabilities.taskEngineActive;
          backendReady = true;
          break;
        } catch (failure) {
          lastFailure = failure;
          if (attempt < 4) await wait(250 * (attempt + 1));
        }
      }
      if (!backendReady) throw lastFailure ?? new Error("Backend readiness could not be confirmed.");
      if (disposed) return;

      setEngineStatus("ready");
      setTaskEngineActive(taskWorkerReady);
      const [providerResult, settingsResult, conversationsResult] = await Promise.allSettled([
        getProviderStatus(),
        getSettings(),
        listConversations(),
      ]);
      if (disposed) return;

      if (providerResult.status === "fulfilled") {
        setProviderStatus(providerResult.value);
      } else {
        setError(`Could not read model status: ${errorText(providerResult.reason)}`);
      }
      if (settingsResult.status === "fulfilled") {
        setSettings(settingsResult.value);
      } else if (!error()) {
        setError(`Could not read ReActor settings: ${errorText(settingsResult.reason)}`);
      }
      if (conversationsResult.status === "fulfilled") {
        const items = conversationsResult.value;
        setConversations(items);
        const mostRecent = items[0];
        if (mostRecent) {
          const currentLoad = ++conversationLoad;
          setActiveConversationId(mostRecent.id);
          try {
            const loaded = await loadMessages(mostRecent.id);
            if (currentLoad === conversationLoad && !disposed) setMessages(loaded);
          } catch (failure) {
            if (currentLoad === conversationLoad && !disposed) {
              setError(`Could not open this conversation: ${errorText(failure)}`);
            }
          }
        }
      } else if (!error()) {
        setError(`Could not load conversation history: ${errorText(conversationsResult.reason)}`);
      }
    } catch (failure) {
      if (!disposed) {
        setEngineStatus("offline");
        setError(`ReActor could not connect to its backend: ${errorText(failure)}`);
      }
    } finally {
      initializationInProgress = false;
    }
  }

  function handleBackendEvent(event: DesktopEvent): void {
    if (event.event === "system.error") {
      const message = event.payload.message;
      setEngineStatus("offline");
      recordActivity("Backend reported an error");
      setError(typeof message === "string" ? message : "The ReActor backend stopped.");
      return;
    }
    if (event.event === "system.ready" && engineStatus() !== "ready") {
      recordActivity("Backend ready");
      void initialize();
      return;
    }
    const approval = decodeApprovalRequest(event);
    if (approval) {
      if (approval.executionId === execution()?.id) {
        setPendingApprovals((current) =>
          current.some((item) => item.requestId === approval.requestId)
            ? current
            : [...current, approval],
        );
        setActivity("A tool call is waiting for your approval");
        recordActivity("A tool call needs approval");
      }
      return;
    }
    if (event.event === "approval.resolved" && typeof event.payload.request_id === "string") {
      const requestId = event.payload.request_id;
      const state = event.payload.state;
      setPendingApprovals((current) => current.filter((item) => item.requestId !== requestId));
      setApprovalResponding((current) => (current === requestId ? undefined : current));
      if (state === "expired") recordActivity("Tool approval expired");
      else if (state === "denied") recordActivity("Tool call denied");
      else if (state === "approved") recordActivity("Tool call approved");
      return;
    }
    if (event.event === "chat.started") recordActivity("Response started");
    if (event.event === "chat.completed") recordActivity("Response completed");
    if (event.event === "chat.cancelled") {
      recordActivity("Response stopped");
      const cancelledExecutionId = event.payload.execution_id;
      if (typeof cancelledExecutionId === "string") clearExecutionApprovals(cancelledExecutionId);
    }
    if (event.event === "chat.failed") recordActivity("Response failed");
    if (
      event.event === "chat.activity" &&
      typeof event.payload.label === "string" &&
      event.payload.label.length <= 120
    ) {
      recordActivity(event.payload.label);
    }
    const startedExecutionId = event.payload.execution_id;
    const startedConversationId = event.payload.conversation_id;
    if (
      event.event === "chat.started" &&
      typeof startedExecutionId === "string" &&
      startedExecutionId === execution()?.id &&
      typeof startedConversationId === "string"
    ) {
      setExecution((active) =>
        active && active.id === startedExecutionId
          ? { ...active, conversationId: startedConversationId }
          : active,
      );
      return;
    }
    const delta = decodeChatDelta(event);
    if (delta) {
      const active = execution();
      if (
        !active ||
        active.id !== delta.executionId ||
        active.streamInterrupted ||
        (active.conversationId !== undefined && active.conversationId !== delta.conversationId)
      ) {
        return;
      }
      const disposition = chatDeltaDisposition(active.lastSequence, delta.sequence);
      if (disposition === "gap") {
        setExecution({ ...active, streamInterrupted: true });
        setActivity("Live text was interrupted; waiting for the saved reply");
        return;
      }
      if (disposition === "duplicate") return;
      setExecution({
        ...active,
        lastSequence: delta.sequence,
        conversationId: delta.conversationId,
      });
      setStreamedReply((current) => current + delta.delta);
      setActivity("Generating your answer");
      return;
    }
    if (
      event.event === "chat.activity" &&
      event.payload.execution_id === execution()?.id &&
      typeof event.payload.label === "string"
    ) {
      setActivity(event.payload.label);
    }
  }

  onMount(() => {
    window.addEventListener("resize", syncHistoryVisibility);
    window.addEventListener("keydown", handleMobileEscape);
    void subscribeToDesktopEvents(handleBackendEvent)
      .then((stopListening) => {
        if (disposed) stopListening();
        else {
          unlisten = stopListening;
          void initialize();
        }
      })
      .catch(() => {
        if (!disposed) {
          setError("Live backend events are unavailable in this window.");
          void initialize();
        }
      });
  });

  onCleanup(() => {
    disposed = true;
    window.removeEventListener("resize", syncHistoryVisibility);
    window.removeEventListener("keydown", handleMobileEscape);
    unlisten?.();
  });

  async function startNewConversation(): Promise<void> {
    if (execution() || conversationBusy()) return;
    setConversationBusy(true);
    setError("");
    conversationLoad += 1;
    try {
      const conversation = await createConversation();
      if (disposed) return;
      setConversations((items) => [
        conversation,
        ...items.filter((item) => item.id !== conversation.id),
      ]);
      setActiveConversationId(conversation.id);
      setMessages([]);
      setDraft("");
      setStreamedReply("");
      setActivity("");
      setEditingTitle(false);
      closeMobileHistory();
    } catch (failure) {
      if (!disposed) setError(`Could not create a conversation: ${errorText(failure)}`);
    } finally {
      if (!disposed) setConversationBusy(false);
    }
  }

  async function openConversation(id: string): Promise<void> {
    if (execution() || conversationBusy()) return;
    const currentLoad = ++conversationLoad;
    setError("");
    setEditingTitle(false);
    setActiveConversationId(id);
    setMessages([]);
    try {
      const loaded = await loadMessages(id);
      if (currentLoad === conversationLoad && !disposed) setMessages(loaded);
    } catch (failure) {
      if (currentLoad === conversationLoad && !disposed) {
        setError(`Could not open this conversation: ${errorText(failure)}`);
      }
    }
  }

  function beginRenameConversation(): void {
    const conversation = currentConversation();
    if (!conversation || conversationBusy() || execution()) return;
    setTitleDraft(conversation.title?.trim() || "New conversation");
    setEditingTitle(true);
  }

  async function saveConversationTitle(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const conversationId = activeConversationId();
    const title = titleDraft().trim();
    if (!conversationId || !title || conversationBusy() || execution()) return;
    setConversationBusy(true);
    setError("");
    try {
      await renameConversation(conversationId, title);
      if (disposed) return;
      setConversations((items) =>
        items.map((item) =>
          item.id === conversationId
            ? { ...item, title, updated_at: new Date().toISOString() }
            : item,
        ),
      );
      setEditingTitle(false);
    } catch (failure) {
      if (!disposed) setError(`Could not rename this conversation: ${errorText(failure)}`);
    } finally {
      if (!disposed) setConversationBusy(false);
    }
  }

  async function saveSettings(historyLimit: number, memoryLimit: number): Promise<void> {
    if (settingsSaving()) return;
    setSettingsSaving(true);
    setError("");
    try {
      const saved = await updateSettings({
        history_limit: historyLimit,
        memory_limit: memoryLimit,
      });
      if (!disposed) {
        setSettings(saved);
        recordActivity("Local preferences saved");
      }
    } catch (failure) {
      if (!disposed) setError(`Could not save preferences: ${errorText(failure)}`);
    } finally {
      if (!disposed) setSettingsSaving(false);
    }
  }

  async function respondToPendingApproval(
    request: ApprovalRequestView,
    approved: boolean,
  ): Promise<void> {
    if (approvalResponding()) return;
    setApprovalResponding(request.requestId);
    try {
      await respondToApproval(request, approved);
      setPendingApprovals((current) =>
        current.filter((item) => item.requestId !== request.requestId),
      );
    } catch (failure) {
      if (!disposed) {
        setPendingApprovals((current) =>
          current.filter((item) => item.requestId !== request.requestId),
        );
        setError(`Could not send this approval response: ${errorText(failure)}`);
      }
    } finally {
      if (!disposed) setApprovalResponding(undefined);
    }
  }

  async function refreshProviderStatus(): Promise<void> {
    setError("");
    try {
      const currentStatus = await getProviderStatus();
      if (!disposed) setProviderStatus(currentStatus);
    } catch (failure) {
      if (!disposed) setError(`Could not read model status: ${errorText(failure)}`);
    }
  }

  async function saveProviderProfile(profile: ProviderProfileInput): Promise<boolean> {
    if (settingsSaving() || credentialSaving()) return false;
    setSettingsSaving(true);
    setError("");
    try {
      const saved = await configureProvider(profile);
      if (!disposed) {
        setProviderStatus(saved);
        recordActivity(`Model settings saved · ${saved.provider ?? profile.provider}`);
      }
      return true;
    } catch (failure) {
      if (!disposed) setError(`Could not save model settings: ${errorText(failure)}`);
      return false;
    } finally {
      if (!disposed) setSettingsSaving(false);
    }
  }

  async function saveProviderSecret(secret: string): Promise<boolean> {
    if (credentialSaving() || settingsSaving()) return false;
    setCredentialSaving(true);
    setError("");
    try {
      await saveProviderCredential(secret);
      if (!disposed) {
        setProviderStatus((status) =>
          status
            ? {
                ...status,
                has_api_key: true,
                credential_store_available: true,
                credential_in_vault: true,
              }
            : status,
        );
        recordActivity("Provider credential stored in the OS vault");
      }
      return true;
    } catch (failure) {
      if (!disposed) setError(`Could not store the provider credential: ${errorText(failure)}`);
      return false;
    } finally {
      if (!disposed) setCredentialSaving(false);
    }
  }

  async function removeProviderSecret(): Promise<boolean> {
    if (credentialSaving() || settingsSaving()) return false;
    setCredentialSaving(true);
    setError("");
    try {
      const deleted = await deleteProviderCredential();
      if (deleted) recordActivity("Provider credential removed from the OS vault");
      try {
        const currentStatus = await getProviderStatus();
        if (!disposed) setProviderStatus(currentStatus);
      } catch (failure) {
        if (!disposed) {
          setError(
            deleted
              ? `Credential removed, but status could not be refreshed: ${errorText(failure)}`
              : `No stored credential was removed, and status could not be refreshed: ${errorText(failure)}`,
          );
        }
      }
      return deleted;
    } catch (failure) {
      if (!disposed) setError(`Could not remove the provider credential: ${errorText(failure)}`);
      return false;
    } finally {
      if (!disposed) setCredentialSaving(false);
    }
  }

  async function createSavedTask(
    prompt: string,
    schedule: TaskSchedule,
    requiresApproval: boolean,
  ): Promise<boolean> {
    if (creatingTask() || !taskEngineActive()) return false;
    setCreatingTask(true);
    setTasksError("");
    try {
      const created = await createTask(prompt, schedule, requiresApproval);
      if (disposed) return false;
      previousTaskStates.set(created.id, created.state);
      recordActivity(
        requiresApproval ? "Scheduled task created for approval" : "Scheduled task created",
      );
      await refreshTasks();
      return true;
    } catch (failure) {
      if (!disposed) setTasksError(`Could not create this task: ${errorText(failure)}`);
      return false;
    } finally {
      if (!disposed) setCreatingTask(false);
    }
  }

  async function reviewSavedTask(
    taskId: string,
    decision: "approve" | "reject",
  ): Promise<void> {
    if (taskActionId()) return;
    setTaskActionId(taskId);
    setTasksError("");
    try {
      const changed =
        decision === "approve" ? await approveTask(taskId) : await rejectTask(taskId);
      if (!changed) throw new Error("The task is no longer waiting for approval.");
      if (!disposed) {
        recordActivity(
          decision === "approve" ? "Scheduled task approved" : "Scheduled task rejected",
        );
      }
      await refreshTasks();
    } catch (failure) {
      if (!disposed) {
        setTasksError(`Could not ${decision} this task: ${errorText(failure)}`);
      }
    } finally {
      if (!disposed) setTaskActionId(undefined);
    }
  }

  async function pauseSavedTask(taskId: string): Promise<void> {
    if (taskActionId()) return;
    setTaskActionId(taskId);
    setTasksError("");
    try {
      if (!(await pauseTask(taskId))) throw new Error("The task is no longer pausable.");
      if (!disposed) recordActivity("Scheduled task paused");
      await refreshTasks();
    } catch (failure) {
      if (!disposed) setTasksError(`Could not pause this task: ${errorText(failure)}`);
    } finally {
      if (!disposed) setTaskActionId(undefined);
    }
  }

  async function resumeSavedTask(task: DesktopTask): Promise<void> {
    if (taskActionId()) return;
    const allowSideEffects =
      task.state === "interrupted" && !task.idempotent
        ? window.confirm(
            "The interrupted run may already have changed something. Resuming could repeat those changes. Continue?",
          )
        : false;
    if (task.state === "interrupted" && !task.idempotent && !allowSideEffects) return;
    setTaskActionId(task.id);
    setTasksError("");
    try {
      if (!(await resumeTask(task.id, allowSideEffects))) {
        throw new Error("The task is no longer resumable.");
      }
      if (!disposed) recordActivity("Scheduled task resumed");
      await refreshTasks();
    } catch (failure) {
      if (!disposed) setTasksError(`Could not resume this task: ${errorText(failure)}`);
    } finally {
      if (!disposed) setTaskActionId(undefined);
    }
  }

  async function retrySavedTask(task: DesktopTask): Promise<void> {
    if (taskActionId()) return;
    const allowSideEffects = !task.idempotent
      ? window.confirm(
          "The failed run may already have changed something. Retrying could repeat those changes. Continue?",
        )
      : false;
    if (!task.idempotent && !allowSideEffects) return;
    setTaskActionId(task.id);
    setTasksError("");
    try {
      if (!(await retryTask(task.id, allowSideEffects))) {
        throw new Error("The task is no longer retryable.");
      }
      if (!disposed) recordActivity("Scheduled task retry started");
      await refreshTasks();
    } catch (failure) {
      if (!disposed) setTasksError(`Could not retry this task: ${errorText(failure)}`);
    } finally {
      if (!disposed) setTaskActionId(undefined);
    }
  }

  async function toggleTaskHistory(taskId: string): Promise<void> {
    if (taskHistoryTaskId() === taskId) {
      setTaskHistoryTaskId(undefined);
      setTaskHistoryEvents([]);
      return;
    }
    setTaskHistoryTaskId(taskId);
    setTaskHistoryEvents([]);
    setTaskHistoryLoadingId(taskId);
    setTasksError("");
    try {
      const events = await getTaskHistory(taskId);
      if (!disposed && taskHistoryTaskId() === taskId) setTaskHistoryEvents(events);
    } catch (failure) {
      if (!disposed && taskHistoryTaskId() === taskId) {
        setTaskHistoryTaskId(undefined);
        setTasksError(`Could not load task history: ${errorText(failure)}`);
      }
    } finally {
      if (!disposed && taskHistoryLoadingId() === taskId) setTaskHistoryLoadingId(undefined);
    }
  }

  async function cancelSavedTask(taskId: string): Promise<void> {
    if (taskActionId()) return;
    setTaskActionId(taskId);
    setCancellingTaskId(taskId);
    setTasksError("");
    try {
      const cancelled = await cancelTask(taskId);
      if (!cancelled) throw new Error("The task is no longer cancellable.");
      if (!disposed) recordActivity("Saved task cancelled");
      await refreshTasks();
    } catch (failure) {
      if (!disposed) setTasksError(`Could not cancel this task: ${errorText(failure)}`);
    } finally {
      if (!disposed) {
        setCancellingTaskId(undefined);
        setTaskActionId(undefined);
      }
    }
  }

  async function removeConversation(): Promise<void> {
    const conversation = currentConversation();
    if (!conversation || conversationBusy() || execution()) return;
    const title = conversation.title?.trim() || "Untitled conversation";
    if (!window.confirm(`Delete “${title}” and its saved messages? This cannot be undone.`)) return;
    setConversationBusy(true);
    setError("");
    try {
      const deleted = await deleteConversation(conversation.id);
      if (!deleted) throw new Error("The conversation was already removed.");
      if (disposed) return;
      conversationLoad += 1;
      const remaining = conversations().filter((item) => item.id !== conversation.id);
      setConversations(remaining);
      setActiveConversationId(undefined);
      setMessages([]);
      setDraft("");
      setStreamedReply("");
      setActivity("");
      setEditingTitle(false);
      if (remaining[0]) {
        const nextConversation = remaining[0];
        const currentLoad = ++conversationLoad;
        setActiveConversationId(nextConversation.id);
        try {
          const loaded = await loadMessages(nextConversation.id);
          if (currentLoad === conversationLoad && !disposed) setMessages(loaded);
        } catch (failure) {
          if (currentLoad === conversationLoad && !disposed) {
            setError(
              `Conversation deleted, but the next conversation could not be opened: ${errorText(failure)}`,
            );
          }
        }
      }
    } catch (failure) {
      if (!disposed) setError(`Could not delete this conversation: ${errorText(failure)}`);
    } finally {
      if (!disposed) setConversationBusy(false);
    }
  }

  async function recoverAfterFailure(
    text: string,
    previousIds: Set<string>,
    previousConversationIds: Set<string>,
  ): Promise<boolean> {
    let saved = false;
    try {
      const freshConversations = await listConversations();
      setConversations(freshConversations);
      let targetId = activeConversationId();
      if (!targetId) {
        targetId = freshConversations.find((item) => !previousConversationIds.has(item.id))?.id;
      }
      if (targetId) {
        const freshMessages = await loadMessages(targetId);
        setActiveConversationId(targetId);
        setMessages(freshMessages);
        saved = freshMessages.some(
          (message) =>
            !previousIds.has(message.id) && message.role === "user" && message.content === text,
        );
      }
    } catch {
      // Keep the original request available for a deliberate user retry.
    }
    if (!saved) setDraft(text);
    return saved;
  }

  async function submitMessage(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const text = draft().trim();
    if (!text || !canChat() || execution()) return;

    const executionId = crypto.randomUUID();
    const previousMessages = messages();
    const previousMessageIds = new Set(messages().map((message) => message.id));
    const previousConversationIds = new Set(conversations().map((item) => item.id));
    setError("");
    setActivity("");
    setStreamedReply("");
    setPendingApprovals([]);
    setMessages([
      ...previousMessages,
      {
        id: `pending:${executionId}`,
        conversation_id: activeConversationId() || "",
        role: "user",
        content: text,
        created_at: new Date().toISOString(),
        status: "in_progress",
      },
    ]);
    setExecution({
      id: executionId,
      cancelRequested: false,
      lastSequence: -1,
      conversationId: activeConversationId(),
      streamInterrupted: false,
    });

    try {
      const result = await sendChat(text, executionId, activeConversationId());
      if (disposed) return;
      setDraft("");
      setActiveConversationId(result.conversation_id);
      const [conversationsResult, messagesResult] = await Promise.allSettled([
        listConversations(),
        loadMessages(result.conversation_id),
      ]);
      if (disposed) return;
      if (conversationsResult.status === "fulfilled") {
        setConversations(conversationsResult.value);
      } else {
        setError(`Reply completed, but history could not be refreshed: ${errorText(conversationsResult.reason)}`);
      }
      if (messagesResult.status === "fulfilled") {
        setMessages(messagesResult.value);
      } else {
        const completedAt = new Date().toISOString();
        setMessages([
          ...previousMessages,
          {
            id: result.user_message_id,
            conversation_id: result.conversation_id,
            role: "user",
            content: text,
            created_at: completedAt,
            status: "completed",
          },
          {
            id: result.assistant_message_id,
            conversation_id: result.conversation_id,
            role: "assistant",
            content: result.reply,
            created_at: completedAt,
            status: "completed",
          },
        ]);
        if (!error()) {
          setError(
            `Reply completed, but messages could not be refreshed: ${errorText(messagesResult.reason)}`,
          );
        }
      }
    } catch (failure) {
      if (disposed) return;
      const promptSaved = await recoverAfterFailure(
        text,
        previousMessageIds,
        previousConversationIds,
      );
      if (!disposed) {
        if (!promptSaved) setMessages(previousMessages);
        if (promptSaved) setDraft("");
        const stopped = execution()?.cancelRequested;
        setError(
          stopped
            ? promptSaved
              ? "The response was stopped. The prompt remains in conversation history."
              : "The response stopped before saving the prompt. It remains in the composer."
            : `The response failed: ${errorText(failure)}`,
        );
      }
    } finally {
      if (!disposed) {
        clearExecutionApprovals(executionId);
        setExecution(undefined);
        setActivity("");
        setStreamedReply("");
      }
    }
  }

  async function stopResponse(): Promise<void> {
    const active = execution();
    if (!active || active.cancelRequested) return;
    setExecution({ ...active, cancelRequested: true });
    setActivity("Stopping the response");
    try {
      const accepted = await cancelChat(active.id);
      if (!accepted && !disposed) {
        setExecution((current) =>
          current?.id === active.id ? { ...current, cancelRequested: false } : current,
        );
        setActivity("");
        setError("This response had already finished and could not be stopped.");
      }
    } catch (failure) {
      if (!disposed) {
        setExecution((current) =>
          current?.id === active.id ? { ...current, cancelRequested: false } : current,
        );
        setActivity("");
        setError(`Could not stop the response: ${errorText(failure)}`);
      }
    }
  }

  const providerName = () => {
    const status = providerStatus();
    if (!status?.configured) return "No model configured";
    return status.model || status.default_model || "Model configured";
  };

  return (
    <div class="app-shell">
      <Show when={mobileHistoryOpen()}>
        <button
          class="history-scrim"
          type="button"
          aria-label="Close conversation history"
          onClick={() => setMobileHistoryOpen(false)}
        />
      </Show>
      <ConversationSidebar
        conversations={conversations()}
        selectedId={activeConversationId()}
        selectedView={activeView()}
        mobileOpen={mobileHistoryOpen()}
        disabled={Boolean(execution()) || conversationBusy()}
        onRailRef={(element) => {
          historyRail = element;
        }}
        onNewButtonRef={(element) => {
          newConversationButton = element;
        }}
        onNew={startNewConversation}
        onSelect={(id) => void openConversation(id)}
        onNavigate={(view) => setActiveView(view)}
        onClose={closeMobileHistory}
      />

      <main class="chat-workspace">
        <header class="workspace-header">
          <button
            ref={(element) => {
              historyToggle = element;
            }}
            class="history-toggle"
            type="button"
            aria-expanded={mobileHistoryOpen()}
            aria-controls="conversation-history"
            aria-label={activeView() === "chat" ? "Open conversation history" : "Open workspace menu"}
            onClick={() => setMobileHistoryOpen(!mobileHistoryOpen())}
          >
            {activeView() === "chat" ? "History" : "Menu"}
          </button>
          <div class="workspace-heading">
            <h1>{viewTitle()}</h1>
            <p>{activeView() === "chat" ? providerName() : "ReActor workspace"}</p>
          </div>
          <span
            class="engine-state"
            classList={{
              "engine-state-ready": engineStatus() === "ready",
              "engine-state-offline": engineStatus() === "offline",
            }}
          >
            <span class="status-pip" aria-hidden="true" />
            {engineStatus() === "checking"
              ? "Connecting"
              : engineStatus() === "ready"
                ? "Connected"
                : "Offline"}
          </span>
        </header>

        <Show when={activeView() === "chat" && currentConversation()}>
          <div class="conversation-actions" aria-label="Conversation actions">
            <Show
              when={!editingTitle()}
              fallback={
                <form class="rename-conversation-form" onSubmit={(event) => void saveConversationTitle(event)}>
                  <input
                    aria-label="Conversation title"
                    maxlength="160"
                    required
                    value={titleDraft()}
                    onInput={(event) => setTitleDraft(event.currentTarget.value)}
                    disabled={conversationBusy() || Boolean(execution())}
                  />
                  <button
                    class="conversation-action-primary"
                    type="submit"
                    disabled={!titleDraft().trim() || conversationBusy() || Boolean(execution())}
                  >
                    {conversationBusy() ? "Saving…" : "Save"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingTitle(false)}
                    disabled={conversationBusy()}
                  >
                    Cancel
                  </button>
                </form>
              }
            >
              <span class="conversation-actions-title">
                {currentConversation()?.title?.trim() || "Untitled conversation"}
              </span>
              <button
                type="button"
                onClick={beginRenameConversation}
                disabled={conversationBusy() || Boolean(execution())}
              >
                Rename
              </button>
              <button
                class="conversation-action-danger"
                type="button"
                onClick={() => void removeConversation()}
                disabled={conversationBusy() || Boolean(execution())}
              >
                Delete
              </button>
            </Show>
          </div>
        </Show>

        <Show when={error()}>
          <div class="error-banner" role="alert">
            <p>{error()}</p>
            <Show when={engineStatus() === "offline" || providerCheckFailed()}>
              <button type="button" onClick={() => void initialize()}>
                Check again
              </button>
            </Show>
          </div>
        </Show>

        <Show
          when={
            activeView() === "chat" &&
            (engineStatus() === "offline" || (engineStatus() === "ready" && !canChat()))
          }
        >
          <section class="setup-notice" aria-labelledby="setup-title">
            <span class="notice-rule" aria-hidden="true" />
            <h2 id="setup-title">
              {engineStatus() === "offline"
                ? "The backend is not available."
                : providerCheckFailed()
                  ? "Model status is unavailable."
                  : readiness() === "runtime-missing"
                    ? "The agent runtime is not installed."
                : readiness() === "credential-missing"
                  ? "The configured model needs a credential."
                  : "Choose a model to begin."}
            </h2>
            <p>
              {engineStatus() === "offline"
                ? "Check the connection and try again. Saved conversations stay on this device."
                : providerCheckFailed()
                  ? "The backend is connected, but provider configuration could not be read. Your saved conversations remain available."
                : readiness() === "runtime-missing"
                  ? "This environment is missing ReActor’s model runtime. Reinstall or repair the desktop backend before starting a request."
                : readiness() === "credential-missing"
                  ? providerStatus()?.credential_store_available
                    ? "This model needs a credential. Store it in the operating-system vault from Settings."
                    : "This model needs a credential, but the operating-system credential store is unavailable. ReActor will not save it to a plain-text file."
                  : "No model profile is configured. Provider setup is not available in this build yet."}
            </p>
            <Show when={settings()?.config_path}>
              <p class="config-location">
                Configuration file <code dir="ltr">{settings()?.config_path}</code>
              </p>
            </Show>
            <Show
              when={
                readiness() === "credential-missing" &&
                providerStatus()?.credential_store_available
              }
            >
              <button
                class="setup-settings-action"
                type="button"
                onClick={() => setActiveView("settings")}
              >
                Open provider settings
              </button>
            </Show>
          </section>
        </Show>

        <Show when={activeView() === "chat"}>
          <MessageTimeline
            messages={messages()}
            pending={Boolean(execution())}
            activity={execution()?.cancelRequested ? "Stopping the response" : activity()}
            streamingText={streamedReply()}
            conversationTitle={currentConversation()?.title || undefined}
          />

          <form class="composer" onSubmit={(event) => void submitMessage(event)}>
            <label for="message-draft">Message ReActor</label>
            <div class="composer-controls">
              <textarea
                id="message-draft"
                dir="auto"
                rows="2"
                maxlength="12000"
                value={draft()}
                onInput={(event) => setDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                aria-keyshortcuts="Enter"
                placeholder={
                  canChat()
                    ? "Ask a question or describe what you need."
                    : "Configure a model before starting a new request."
                }
                disabled={!canChat() || Boolean(execution())}
              />
              <Show
                when={execution()}
                fallback={
                  <button class="send-button" type="submit" disabled={!canChat() || !draft().trim()}>
                    Send
                  </button>
                }
              >
                <button class="stop-button" type="button" onClick={() => void stopResponse()}>
                  {execution()?.cancelRequested ? "Stopping…" : "Stop"}
                </button>
              </Show>
            </div>
            <p class="composer-note">
              {canChat()
                ? "Enter sends. Shift+Enter adds a line. Stop cancels the active request."
                : "Conversation history remains available while model setup is incomplete."}
            </p>
          </form>
        </Show>

        <Show when={activeView() === "tasks"}>
          <TaskWorkspace
            tasks={tasks()}
            taskEngineActive={taskEngineActive()}
            loading={tasksLoading()}
            error={tasksError()}
            cancellingId={cancellingTaskId()}
            actingId={taskActionId()}
            creating={creatingTask()}
            historyTaskId={taskHistoryTaskId()}
            historyEvents={taskHistoryEvents()}
            historyLoadingId={taskHistoryLoadingId()}
            onRefresh={() => void refreshTasks()}
            onCreate={createSavedTask}
            onApprove={(taskId) => void reviewSavedTask(taskId, "approve")}
            onReject={(taskId) => void reviewSavedTask(taskId, "reject")}
            onPause={(taskId) => void pauseSavedTask(taskId)}
            onResume={(task) => void resumeSavedTask(task)}
            onRetry={(task) => void retrySavedTask(task)}
            onHistory={(taskId) => void toggleTaskHistory(taskId)}
            onCancel={(taskId) => void cancelSavedTask(taskId)}
          />
        </Show>
        <Show when={activeView() === "integrations"}>
          <IntegrationsWorkspace
            catalog={integrationCatalog()}
            connections={integrationConnections()}
            loading={integrationsLoading()}
            error={integrationsError()}
            onRefresh={() => void refreshIntegrations()}
            onConnect={connectSavedIntegration}
            onTest={testSavedIntegration}
            onSetEnabled={setSavedIntegrationEnabled}
            onDisconnect={disconnectSavedIntegration}
          />
        </Show>
        <Show when={activeView() === "activity"}>
          <ActivityWorkspace entries={activityEntries()} />
        </Show>
        <Show when={activeView() === "settings"}>
          <SettingsWorkspace
            settings={settings()}
            provider={providerStatus()}
            saving={settingsSaving()}
            credentialSaving={credentialSaving()}
            onSave={(historyLimit, memoryLimit) =>
              void saveSettings(historyLimit, memoryLimit)
            }
            onSaveProvider={saveProviderProfile}
            onSaveCredential={saveProviderSecret}
            onDeleteCredential={removeProviderSecret}
            onRefreshProvider={() => void refreshProviderStatus()}
          />
        </Show>
        <dialog
          ref={(element) => {
            approvalDialog = element;
          }}
          class="approval-dialog"
          aria-labelledby="approval-dialog-title"
          onCancel={(event) => {
            event.preventDefault();
            const first = pendingApprovals()[0];
            if (first) void respondToPendingApproval(first, false);
          }}
        >
          <div class="approval-dialog-heading">
            <p class="approval-eyebrow">Tool approval</p>
            <h2 id="approval-dialog-title">Review before ReActor continues</h2>
            <p>Nothing will run until you choose Allow once.</p>
          </div>
          <div class="approval-list">
            <For each={pendingApprovals()}>
              {(request) => (
                <article class="approval-card" aria-describedby={`approval-reason-${request.requestId}`}>
                  <div class="approval-card-heading">
                    <div>
                      <h3>{request.toolName}</h3>
                      <p class="approval-target">{request.target} · {request.toolId}</p>
                    </div>
                    <span class="approval-risk">
                      {request.riskScore === null
                        ? "Risk unscored"
                        : `Risk ${request.riskScore.toFixed(1)}`}
                    </span>
                  </div>
                  <p id={`approval-reason-${request.requestId}`} class="approval-reason">
                    {request.reason}
                  </p>
                  <Show when={request.description}>
                    <p class="approval-description">{request.description}</p>
                  </Show>
                  <dl class="approval-metadata">
                    <div>
                      <dt>Estimated cost</dt>
                      <dd>
                        {request.costKnown
                          ? `$${request.estimatedCostUsd.toFixed(4)}`
                          : "Unknown"}
                      </dd>
                    </div>
                    <div>
                      <dt>Expires</dt>
                      <dd>{new Date(request.expiresAt).toLocaleTimeString()}</dd>
                    </div>
                  </dl>
                  <details class="approval-preview">
                    <summary>Arguments to be sent</summary>
                    <p class="approval-preview-note">
                      Secret fields and known credentials are hidden here; the tool receives the
                      original values.
                    </p>
                    <pre>{JSON.stringify(request.previewArguments, null, 2)}</pre>
                  </details>
                  <div class="approval-actions">
                    <button
                      data-approval-deny
                      class="approval-deny"
                      type="button"
                      disabled={Boolean(approvalResponding())}
                      onClick={() => void respondToPendingApproval(request, false)}
                    >
                      {approvalResponding() === request.requestId ? "Sending…" : "Deny"}
                    </button>
                    <button
                      class="approval-allow"
                      type="button"
                      disabled={Boolean(approvalResponding())}
                      onClick={() => void respondToPendingApproval(request, true)}
                    >
                      {approvalResponding() === request.requestId ? "Sending…" : "Allow once"}
                    </button>
                  </div>
                </article>
              )}
            </For>
          </div>
        </dialog>
      </main>
    </div>
  );
}

export default App;
