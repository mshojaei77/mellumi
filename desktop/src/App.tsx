import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import {
  cancelChat,
  cancelTask,
  checkBackend,
  connectIntegration,
  configureProvider,
  createArtifact,
  createGoal,
  createConversation,
  deleteArtifact,
  deleteGoal,
  deleteProviderCredential,
  deleteConversation,
  disconnectIntegration,
  getArtifact,
  getGoal,
  linkGoal,
  listGoals,
  listArtifacts,
  getMainConversation,
  getProviderStatus,
  getSettings,
  listConversations,
  listTasks,
  loadIntegrationCatalog,
  loadIntegrationConnections,
  loadMessages,
  pauseTask,
  renameConversation,
  resumeTask,
  retryTask,
  respondToApproval,
  saveProviderCredential,
  sendChat,
  setIntegrationEnabled,
  subscribeToDesktopEvents,
  testIntegration,
  updateSettings,
  updateArtifact,
  updateGoal,
  type ChatMessage,
  type Conversation,
  type DesktopArtifact,
  type DesktopArtifactSummary,
  type DesktopSettings,
  type DesktopTask,
  type DesktopGoal,
  type GoalLink,
  type GoalStatus,
  type IntegrationCatalogItem,
  type IntegrationConnectInput,
  type IntegrationConnection,
  type IntegrationTestResult,
  type ProviderProfileInput,
} from "./desktopApi";
import {
  applyAppearance,
  readAppearance,
  storeAppearance,
  type AppearancePreference,
} from "./appearance";
import {
  deriveAssistantPresence,
  resolveAvatarState,
  type AvatarState,
} from "./assistantPresence";
import { readSidebarCollapsed, storeSidebarCollapsed } from "./sidebarPreference";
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
import ApprovalCard from "./components/ApprovalCard";
import Mascot from "./components/Mascot";
import MessageTimeline from "./components/MessageTimeline";
import ProviderSettingsCard from "./components/ProviderSettingsCard";
import {
  FeedSurface,
  GoalsSurface,
  IdeasSurface,
  LibrarySurface,
} from "./components/WorkspaceSurfaces";
import {
  SettingsWorkspace,
  type ActivityEntry,
} from "./components/WorkspacePanels";
import "./App.css";
import "./design.css";
import "./mochi.css";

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
  const [sidebarCollapsed, setSidebarCollapsed] = createSignal(readSidebarCollapsed());
  const [viewportWidth, setViewportWidth] = createSignal(window.innerWidth);
  const [mobileSidebarOpen, setMobileSidebarOpen] = createSignal(false);
  const [onboardingStep, setOnboardingStep] = createSignal<"welcome" | "connect">("welcome");
  const [onboardingProvider, setOnboardingProvider] =
    createSignal<ProviderProfileInput["provider"]>("openrouter");
  const [appearance, setAppearance] = createSignal<AppearancePreference>(readAppearance());
  const [engineStatus, setEngineStatus] = createSignal<EngineStatus>("checking");
  const [taskEngineActive, setTaskEngineActive] = createSignal(false);
  const [providerStatus, setProviderStatus] = createSignal<ProviderStatus>();
  const [settings, setSettings] = createSignal<DesktopSettings>();
  const [conversations, setConversations] = createSignal<Conversation[]>([]);
  const [mainConversationId, setMainConversationId] = createSignal<string>();
  const [activeConversationId, setActiveConversationId] = createSignal<string>();
  const [messages, setMessages] = createSignal<ChatMessage[]>([]);
  const [streamedReply, setStreamedReply] = createSignal("");
  const [pendingApprovals, setPendingApprovals] = createSignal<ApprovalRequestView[]>([]);
  const [approvalResponding, setApprovalResponding] = createSignal<string>();
  const [draft, setDraft] = createSignal("");
  const [execution, setExecution] = createSignal<ActiveExecution>();
  const [activity, setActivity] = createSignal("");
  const [assistantFailure, setAssistantFailure] = createSignal(false);
  const [lastResponseCompleted, setLastResponseCompleted] = createSignal(false);
  const [error, setError] = createSignal("");
  const [conversationBusy, setConversationBusy] = createSignal(false);
  const [editingTitle, setEditingTitle] = createSignal(false);
  const [titleDraft, setTitleDraft] = createSignal("");
  const [tasks, setTasks] = createSignal<DesktopTask[]>([]);
  const [tasksLoading, setTasksLoading] = createSignal(false);
  const [tasksError, setTasksError] = createSignal("");
  const [taskActionId, setTaskActionId] = createSignal<string>();
  const [integrationCatalog, setIntegrationCatalog] = createSignal<IntegrationCatalogItem[]>([]);
  const [integrationConnections, setIntegrationConnections] =
    createSignal<IntegrationConnection[]>([]);
  const [integrationsLoading, setIntegrationsLoading] = createSignal(false);
  const [integrationsError, setIntegrationsError] = createSignal("");
  const [settingsSaving, setSettingsSaving] = createSignal(false);
  const [credentialSaving, setCredentialSaving] = createSignal(false);
  const [activityEntries, setActivityEntries] = createSignal<ActivityEntry[]>([]);
  const [goals, setGoals] = createSignal<DesktopGoal[]>([]);
  const [goalsLoading, setGoalsLoading] = createSignal(false);
  const [goalsSaving, setGoalsSaving] = createSignal(false);
  const [goalsError, setGoalsError] = createSignal("");
  const [artifacts, setArtifacts] = createSignal<DesktopArtifactSummary[]>([]);
  const [selectedArtifact, setSelectedArtifact] = createSignal<DesktopArtifact>();
  const [libraryLoading, setLibraryLoading] = createSignal(false);
  const [librarySaving, setLibrarySaving] = createSignal(false);
  const [libraryError, setLibraryError] = createSignal("");
  const [assistantOpen, setAssistantOpen] = createSignal(false);
  const [avatarMoment, setAvatarMoment] = createSignal<{
    eventId: string;
    state: "acknowledged" | "success";
  }>();
  const [assistantSection, setAssistantSection] = createSignal<"activity" | "upcoming" | "approvals">(
    "activity",
  );
  let disposed = false;
  let initializationInProgress = false;
  let unlisten: (() => void) | undefined;
  let conversationLoad = 0;
  let activitySequence = 0;
  let avatarMomentTimer: number | undefined;
  const seenAvatarMoments = new Set<string>();
  let taskRefreshInProgress = false;
  let artifactRefreshInProgress = false;
  let artifactSelectionSequence = 0;
  let previousTaskStates = new Map<string, string>();

  const readiness = () => {
    const status = providerStatus();
    return status ? providerReadiness(status) : "configuration-missing";
  };
  const assistantName = () => settings()?.assistant_name?.trim() || "Mellumi";
  const canChat = () => engineStatus() === "ready" && readiness() === "ready";
  const onboardingVisible = () =>
    engineStatus() === "ready" && Boolean(settings()) && !settings()?.onboarding_complete;
  const compactSidebar = () =>
    sidebarCollapsed() || (viewportWidth() > 600 && viewportWidth() <= 900);
  const mobileNavigation = () => viewportWidth() <= 600;
  const assistantPresence = () => {
    const active = execution();
    const label = activity();
    const activeTaskIds = tasks()
      .filter((task) => task.state === "running")
      .map((task) => task.id);

    return deriveAssistantPresence({
      engineReady: engineStatus() === "ready",
      aiConfigured: readiness() === "ready",
      aiReachability: "unknown",
      pendingApprovalCount: pendingApprovals().length,
      activeModelRequests: active ? 1 : 0,
      activeToolCalls: 0,
      activeSourceReads: 0,
      activeExecutionIds: active ? [active.id] : [],
      activeBackgroundTaskIds: activeTaskIds,
      currentActionLabel: label || (activeTaskIds.length ? "Working on scheduled work" : undefined),
      latestFailure: assistantFailure() ? "The last response failed" : undefined,
    });
  };
  const mascotState = (): AvatarState =>
    resolveAvatarState(assistantPresence().state, avatarMoment()?.state, lastResponseCompleted());

  function showAvatarMoment(
    state: "acknowledged" | "success",
    eventId: string,
  ): void {
    if (seenAvatarMoments.has(eventId)) return;
    seenAvatarMoments.add(eventId);
    if (seenAvatarMoments.size > 128) seenAvatarMoments.clear();
    setAvatarMoment({ eventId, state });
    if (state === "success") setLastResponseCompleted(true);
    if (avatarMomentTimer !== undefined) window.clearTimeout(avatarMomentTimer);
    avatarMomentTimer = window.setTimeout(() => {
      setAvatarMoment((current) => (current?.eventId === eventId ? undefined : current));
      if (state === "success") setLastResponseCompleted(false);
      avatarMomentTimer = undefined;
    }, state === "success" ? 1_700 : 800);
  }
  const providerCheckFailed = () =>
    !providerStatus() && error().startsWith("Could not read model status:");
  const currentConversation = () =>
    conversations().find((item) => item.id === activeConversationId());
  const isMainConversation = () => activeConversationId() === mainConversationId();
  const viewTitle = () =>
    ({
      chat: "Chat",
      feed: "Feed",
      ideas: "Ideas",
      goals: "Goals",
      library: "Library",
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
    const preference = appearance();
    applyAppearance(preference);
    storeAppearance(preference);
    if (preference !== "system") return;

    const devicePreference = window.matchMedia("(prefers-color-scheme: dark)");
    const syncWithDevice = () => applyAppearance("system");
    devicePreference.addEventListener("change", syncWithDevice);
    onCleanup(() => devicePreference.removeEventListener("change", syncWithDevice));
  });

  createEffect(() => {
    storeSidebarCollapsed(sidebarCollapsed());
  });

  onMount(() => {
    const updateViewport = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", updateViewport, { passive: true });
    onCleanup(() => window.removeEventListener("resize", updateViewport));
  });

  createEffect(() => {
    const view = activeView();
    if (view === "feed" || view === "goals" || assistantOpen()) {
      void refreshTasks();
    }
    if (view === "goals") void refreshGoals();
    if (view === "library") void refreshArtifacts();
    if (view === "settings") void refreshIntegrations();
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

  async function refreshGoals(): Promise<void> {
    setGoalsLoading(true);
    setGoalsError("");
    try {
      const currentGoals = await listGoals();
      if (!disposed) setGoals(currentGoals);
    } catch (failure) {
      if (!disposed) setGoalsError(`Could not load goals: ${errorText(failure)}`);
    } finally {
      if (!disposed) setGoalsLoading(false);
    }
  }

  async function refreshArtifacts(): Promise<void> {
    if (artifactRefreshInProgress) return;
    artifactRefreshInProgress = true;
    setLibraryLoading(true);
    setLibraryError("");
    const selectedId = selectedArtifact()?.id;
    const selectionSequence = artifactSelectionSequence;
    try {
      const currentArtifacts = await listArtifacts();
      if (disposed) return;
      setArtifacts(currentArtifacts);
      if (
        selectedId &&
        selectionSequence === artifactSelectionSequence &&
        selectedArtifact()?.id === selectedId &&
        currentArtifacts.some((artifact) => artifact.id === selectedId)
      ) {
        try {
          setSelectedArtifact(await getArtifact(selectedId));
        } catch (failure) {
          if (!disposed) setLibraryError(`Could not open this note: ${errorText(failure)}`);
        }
      } else if (
        selectedId &&
        selectionSequence === artifactSelectionSequence &&
        selectedArtifact()?.id === selectedId
      ) {
        setSelectedArtifact(undefined);
      }
    } catch (failure) {
      if (!disposed) setLibraryError(`Could not load saved notes: ${errorText(failure)}`);
    } finally {
      artifactRefreshInProgress = false;
      if (!disposed) setLibraryLoading(false);
    }
  }

  async function openArtifact(artifactId: string): Promise<void> {
    const sequence = ++artifactSelectionSequence;
    setLibraryError("");
    try {
      const artifact = await getArtifact(artifactId);
      if (!disposed && sequence === artifactSelectionSequence) setSelectedArtifact(artifact);
    } catch (failure) {
      if (!disposed && sequence === artifactSelectionSequence) {
        setLibraryError(`Could not open this note: ${errorText(failure)}`);
      }
    }
  }

  async function saveNewArtifact(title: string, content: string): Promise<DesktopArtifact | null> {
    if (librarySaving()) return null;
    setLibrarySaving(true);
    setLibraryError("");
    try {
      const artifact = await createArtifact(title, content);
      if (!disposed) {
        setSelectedArtifact(artifact);
        setArtifacts((current) => [
          {
            id: artifact.id,
            title: artifact.title,
            format: artifact.format,
            created_at: artifact.created_at,
            updated_at: artifact.updated_at,
            content_bytes: new TextEncoder().encode(artifact.content).length,
          },
          ...current.filter((item) => item.id !== artifact.id),
        ]);
      }
      return artifact;
    } catch (failure) {
      if (!disposed) setLibraryError(`Could not save this note: ${errorText(failure)}`);
      return null;
    } finally {
      if (!disposed) setLibrarySaving(false);
    }
  }

  async function saveArtifactChanges(
    artifactId: string,
    title: string,
    content: string,
  ): Promise<DesktopArtifact | null> {
    if (librarySaving()) return null;
    setLibrarySaving(true);
    setLibraryError("");
    try {
      const artifact = await updateArtifact(artifactId, { title, content });
      if (!disposed) {
        setSelectedArtifact(artifact);
        setArtifacts((current) =>
          current
            .map((item) =>
              item.id === artifact.id
                ? {
                    id: artifact.id,
                    title: artifact.title,
                    format: artifact.format,
                    created_at: artifact.created_at,
                    updated_at: artifact.updated_at,
                    content_bytes: new TextEncoder().encode(artifact.content).length,
                  }
                : item,
            )
            .sort((left, right) => right.updated_at.localeCompare(left.updated_at)),
        );
      }
      return artifact;
    } catch (failure) {
      if (!disposed) setLibraryError(`Could not update this note: ${errorText(failure)}`);
      return null;
    } finally {
      if (!disposed) setLibrarySaving(false);
    }
  }

  async function removeArtifact(artifactId: string): Promise<boolean> {
    if (librarySaving()) return false;
    setLibrarySaving(true);
    setLibraryError("");
    try {
      if (!(await deleteArtifact(artifactId))) {
        throw new Error("The note no longer exists.");
      }
      if (!disposed) {
        setArtifacts((current) => current.filter((item) => item.id !== artifactId));
        setSelectedArtifact((current) => (current?.id === artifactId ? undefined : current));
      }
      return true;
    } catch (failure) {
      if (!disposed) setLibraryError(`Could not delete this note: ${errorText(failure)}`);
      return false;
    } finally {
      if (!disposed) setLibrarySaving(false);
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
      const [providerResult, settingsResult, mainResult] = await Promise.allSettled([
        getProviderStatus(),
        getSettings(),
        getMainConversation(),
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
        setError(`Could not read Mellumi settings: ${errorText(settingsResult.reason)}`);
      }
      if (mainResult.status === "fulfilled") {
        const mainConversation = mainResult.value;
        setMainConversationId(mainConversation.id);
        const conversationsResult = await Promise.allSettled([listConversations()]);
        if (disposed) return;
        const listResult = conversationsResult[0];
        if (listResult.status === "fulfilled") {
          const items = listResult.value;
          setConversations(
            items.some((item) => item.id === mainConversation.id)
              ? items
              : [mainConversation, ...items],
          );
          const selected =
            items.find((item) => item.id === mainConversation.id) ?? mainConversation;
          const currentLoad = ++conversationLoad;
          setActiveConversationId(selected.id);
          try {
            const loaded = await loadMessages(selected.id);
            if (currentLoad === conversationLoad && !disposed) setMessages(loaded);
          } catch (failure) {
            if (currentLoad === conversationLoad && !disposed) {
              setError(`Could not open this conversation: ${errorText(failure)}`);
            }
          }
        } else if (!error()) {
          setError(`Could not load conversation history: ${errorText(listResult.reason)}`);
        }
      } else if (!error()) {
        setError(`Could not restore the main conversation: ${errorText(mainResult.reason)}`);
      }
    } catch (failure) {
      if (!disposed) {
        setEngineStatus("offline");
        setError(`Mellumi could not connect to its backend: ${errorText(failure)}`);
      }
    } finally {
      initializationInProgress = false;
    }
  }

  function handleBackendEvent(event: DesktopEvent): void {
    if (
      event.event === "artifact.created" ||
      event.event === "artifact.updated" ||
      event.event === "artifact.deleted"
    ) {
      if (
        event.event === "artifact.deleted" &&
        typeof event.payload.artifact_id === "string" &&
        selectedArtifact()?.id === event.payload.artifact_id
      ) {
        setSelectedArtifact(undefined);
      }
      if (activeView() === "library") void refreshArtifacts();
      return;
    }
    if (event.event === "system.error") {
      const message = event.payload.message;
      setEngineStatus("offline");
      recordActivity("Backend reported an error");
      setError(typeof message === "string" ? message : "The Mellumi backend stopped.");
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
    if (event.event === "chat.failed") {
      recordActivity("Response failed");
      if (event.payload.execution_id === execution()?.id) setAssistantFailure(true);
    }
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
      const userMessageId = event.payload.user_message_id;
      if (typeof userMessageId === "string" && userMessageId.length > 0) {
        setMessages((current) =>
          current.map((message) =>
            message.id === `pending:${startedExecutionId}`
              ? {
                  ...message,
                  id: userMessageId,
                  conversation_id: startedConversationId,
                  status: "accepted",
                }
              : message,
          ),
        );
        showAvatarMoment("acknowledged", `${startedExecutionId}:accepted`);
      }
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
    unlisten?.();
    if (avatarMomentTimer !== undefined) window.clearTimeout(avatarMomentTimer);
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
      setLastResponseCompleted(false);
      setAvatarMoment(undefined);
      setActiveView("chat");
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
    setLastResponseCompleted(false);
    setAvatarMoment(undefined);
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
    if (
      !conversationId ||
      isMainConversation() ||
      !title ||
      conversationBusy() ||
      execution()
    ) return;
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

  async function saveSettings(
    historyLimit: number,
    memoryLimit: number,
    includeMemory: boolean,
  ): Promise<void> {
    if (settingsSaving()) return;
    setSettingsSaving(true);
    setError("");
    try {
      const saved = await updateSettings({
        history_limit: historyLimit,
        memory_limit: memoryLimit,
        include_memory: includeMemory,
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

  async function finishOnboarding(): Promise<void> {
    if (!canChat() || settingsSaving()) return;
    setSettingsSaving(true);
    setError("");
    try {
      const saved = await updateSettings({ onboarding_complete: true });
      if (!disposed) {
        setSettings(saved);
        setOnboardingStep("welcome");
        setActiveView("chat");
      }
    } catch (failure) {
      if (!disposed) setError(`Could not finish setup: ${errorText(failure)}`);
    } finally {
      if (!disposed) setSettingsSaving(false);
    }
  }

  async function saveGoal(title: string, description: string): Promise<boolean> {
    if (goalsSaving()) return false;
    setGoalsSaving(true);
    setGoalsError("");
    try {
      const created = await createGoal(title, description);
      if (!disposed) setGoals((current) => [created, ...current]);
      return true;
    } catch (failure) {
      if (!disposed) setGoalsError(`Could not save this goal: ${errorText(failure)}`);
      return false;
    } finally {
      if (!disposed) setGoalsSaving(false);
    }
  }

  async function changeGoalStatus(goalId: string, status: GoalStatus): Promise<void> {
    if (goalsSaving()) return;
    setGoalsSaving(true);
    setGoalsError("");
    try {
      const updated = await updateGoal(goalId, { status });
      if (!disposed) {
        setGoals((current) => current.map((goal) => (goal.id === goalId ? updated : goal)));
      }
    } catch (failure) {
      if (!disposed) setGoalsError(`Could not update this goal: ${errorText(failure)}`);
    } finally {
      if (!disposed) setGoalsSaving(false);
    }
  }

  async function addGoalLink(
    goalId: string,
    entityType: GoalLink["entity_type"],
    entityId: string,
  ): Promise<void> {
    if (goalsSaving()) return;
    setGoalsSaving(true);
    setGoalsError("");
    try {
      await linkGoal(goalId, entityType, entityId);
      const updated = await getGoal(goalId);
      if (!disposed) {
        setGoals((current) => current.map((goal) => (goal.id === goalId ? updated : goal)));
      }
    } catch (failure) {
      if (!disposed) setGoalsError(`Could not link this work: ${errorText(failure)}`);
    } finally {
      if (!disposed) setGoalsSaving(false);
    }
  }

  async function removeGoal(goalId: string): Promise<void> {
    if (goalsSaving()) return;
    setGoalsSaving(true);
    setGoalsError("");
    try {
      if (!(await deleteGoal(goalId))) throw new Error("The goal is no longer available.");
      if (!disposed) setGoals((current) => current.filter((goal) => goal.id !== goalId));
    } catch (failure) {
      if (!disposed) setGoalsError(`Could not delete this goal: ${errorText(failure)}`);
    } finally {
      if (!disposed) setGoalsSaving(false);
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

  async function cancelSavedTask(taskId: string): Promise<void> {
    if (taskActionId()) return;
    setTaskActionId(taskId);
    setTasksError("");
    try {
      const cancelled = await cancelTask(taskId);
      if (!cancelled) throw new Error("The task is no longer cancellable.");
      if (!disposed) recordActivity("Saved task cancelled");
      await refreshTasks();
    } catch (failure) {
      if (!disposed) setTasksError(`Could not cancel this task: ${errorText(failure)}`);
    } finally {
      if (!disposed) setTaskActionId(undefined);
    }
  }

  async function removeConversation(): Promise<void> {
    const conversation = currentConversation();
    if (!conversation || isMainConversation() || conversationBusy() || execution()) return;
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
      setDraft("");
      setStreamedReply("");
      setActivity("");
      setEditingTitle(false);
      const mainId = mainConversationId();
      const nextConversation = mainId
        ? remaining.find((item) => item.id === mainId)
        : remaining[0];
      if (nextConversation) {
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
    setAssistantFailure(false);
    setLastResponseCompleted(false);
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
      showAvatarMoment("success", `${executionId}:completed`);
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
        setAssistantFailure(!stopped);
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

  function navigateToView(view: WorkspaceView): void {
    setAssistantOpen(false);
    setActiveView(view);
    if (view === "chat") {
      const mainId = mainConversationId();
      if (mainId) void openConversation(mainId);
    }
  }

  function startSuggestedPrompt(prompt: string): void {
    if (execution() || conversationBusy()) {
      setError("Finish the current conversation action before opening this suggestion.");
      return;
    }
    const mainId = mainConversationId();
    if (!mainId) {
      setError("The main conversation is not available yet. Try again after startup finishes.");
      return;
    }
    setActiveView("chat");
    setAssistantOpen(false);
    setDraft(prompt);
    void openConversation(mainId);
  }

  const assistantSummary = () => {
    const state = mascotState();
    if (state === "success") return "Your result is ready";
    return assistantPresence().label;
  };

  const upcomingTasks = () =>
    tasks()
      .filter((task) =>
        ["pending", "running", "waiting_approval", "paused", "interrupted", "failed"].includes(
          task.state,
        ),
      )
      .sort((left, right) => {
        const leftTime = left.next_run_at ?? left.updated_at;
        const rightTime = right.next_run_at ?? right.updated_at;
        return leftTime.localeCompare(rightTime);
      });

  const researchAvailable = () =>
    integrationConnections().some((connection) => {
      if (!connection.enabled) return false;
      const identity = `${connection.integration_id} ${connection.display_name} ${connection.server_name}`
        .toLocaleLowerCase();
      return /exa|firecrawl|jina|research|search/.test(identity);
    });

  return (
    <Show
      when={engineStatus() === "ready" && Boolean(settings())}
      fallback={
        <main class="boot-screen" aria-live="polite">
          <h1>{engineStatus() === "offline" ? "Mellumi couldn’t open." : "Opening Mellumi…"}</h1>
          <p>
            {error() || "Getting your conversations and local settings ready."}
          </p>
          <Show when={engineStatus() === "offline"}>
            <button type="button" class="surface-primary-action" onClick={() => void initialize()}>
              Try again
            </button>
          </Show>
        </main>
      }
    >
      <Show
        when={!onboardingVisible()}
        fallback={
          <main class="onboarding-screen onboarding-standalone" aria-live="polite">
            <Show when={onboardingStep() === "welcome"}>
              <section class="onboarding-card onboarding-welcome">
                <h1>Hey, I’m {assistantName()}.</h1>
                <p>Your own little assistant.</p>
                <button
                  type="button"
                  class="surface-primary-action"
                  onClick={() => setOnboardingStep("connect")}
                >
                  Let’s get started
                </button>
              </section>
            </Show>
            <Show when={onboardingStep() === "connect"}>
              <section class="onboarding-card onboarding-connect">
                <div class="onboarding-card-heading">
                  <button
                    class="onboarding-back"
                    type="button"
                    onClick={() => setOnboardingStep("welcome")}
                  >
                    Back
                  </button>
                  <p class="consumer-eyebrow">Meet your companion</p>
                  <h1>How would you like me to work?</h1>
                  <p>Choose online AI or a model that stays on this computer.</p>
                </div>
                <div class="onboarding-options">
                  <button
                    type="button"
                    classList={{ "onboarding-option-selected": onboardingProvider() === "openrouter" }}
                    onClick={() => setOnboardingProvider("openrouter")}
                  >
                    <strong>Online AI</strong>
                    <span>Connect a supported online provider.</span>
                  </button>
                  <button
                    type="button"
                    classList={{ "onboarding-option-selected": onboardingProvider() === "ollama" }}
                    onClick={() => setOnboardingProvider("ollama")}
                  >
                    <strong>On this computer</strong>
                    <span>Use an installed local Ollama model. Mellumi won’t switch to hosted AI.</span>
                  </button>
                </div>
                <ProviderSettingsCard
                  settings={settings()}
                  provider={providerStatus()}
                  initialProvider={onboardingProvider()}
                  saving={settingsSaving()}
                  credentialSaving={credentialSaving()}
                  onSaveProvider={saveProviderProfile}
                  onSaveCredential={saveProviderSecret}
                  onDeleteCredential={removeProviderSecret}
                  onRefreshProvider={() => void refreshProviderStatus()}
                />
                <p class="onboarding-caveat">
                  Your choice stays on this device. Mellumi won’t make a provider request until you
                  send a message.
                </p>
                <Show when={canChat()}>
                  <button
                    class="surface-primary-action onboarding-continue"
                    type="button"
                    disabled={settingsSaving()}
                    onClick={() => void finishOnboarding()}
                  >
                    {settingsSaving() ? "Saving…" : "Continue to chat"}
                  </button>
                </Show>
              </section>
            </Show>
          </main>
        }
    >
    <div
      class="app-shell"
      classList={{
        "app-shell-sidebar-collapsed": compactSidebar(),
        "app-shell-narrow": mobileNavigation(),
      }}
    >
      <Show when={mobileNavigation() && mobileSidebarOpen()}>
        <button
          class="sidebar-scrim"
          type="button"
          aria-label="Close navigation"
          onClick={() => setMobileSidebarOpen(false)}
        />
      </Show>
      <Show when={!mobileNavigation() || mobileSidebarOpen()}>
      <ConversationSidebar
        conversations={conversations()}
        mainConversationId={mainConversationId()}
        selectedId={activeConversationId()}
        selectedView={activeView()}
        collapsed={mobileNavigation() ? false : compactSidebar()}
        disabled={Boolean(execution()) || conversationBusy()}
        onToggleCollapsed={() => {
          if (mobileNavigation()) setMobileSidebarOpen(false);
          else setSidebarCollapsed((collapsed) => !collapsed);
        }}
        onNavigate={(view) => {
          setMobileSidebarOpen(false);
          navigateToView(view);
        }}
        onNewSideChat={() => {
          setMobileSidebarOpen(false);
          void startNewConversation();
        }}
        onSelectSideChat={(id) => {
          setMobileSidebarOpen(false);
          setActiveView("chat");
          void openConversation(id);
        }}
      />
      </Show>

      <main class="chat-workspace">
        <header class="workspace-header">
          <Show when={mobileNavigation()}>
            <button
              class="mobile-navigation-trigger"
              type="button"
              aria-label="Open navigation"
              aria-expanded={mobileSidebarOpen()}
              onClick={() => setMobileSidebarOpen(true)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          </Show>
          <div class="workspace-heading">
            <div class="workspace-heading-copy">
              <h1>
                {activeView() === "chat"
                  ? isMainConversation()
                    ? "Chat"
                    : currentConversation()?.title || "Side chat"
                  : viewTitle()}
              </h1>
            </div>
          </div>
          <div class="assistant-control">
            <button
              class="assistant-avatar-trigger"
              type="button"
              aria-label={`${assistantName()} status: ${assistantSummary()}`}
              aria-haspopup="dialog"
              aria-expanded={assistantOpen()}
              onClick={() => {
                setAssistantOpen((open) => !open);
                if (!assistantOpen()) {
                  setAssistantSection(pendingApprovals().length ? "approvals" : "activity");
                }
              }}
            >
              <Mascot
                state={mascotState()}
                name={assistantName()}
                size="small"
                variant="velvet"
              />
              <span>{assistantSummary()}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m7 10 5 5 5-5" />
              </svg>
            </button>
            <Show when={assistantOpen()}>
              <section class="assistant-popover" role="dialog" aria-label="Assistant activity">
                <header class="assistant-popover-heading">
                  <div>
                    <p class="consumer-eyebrow">Assistant status</p>
                    <h2>{assistantSummary()}</h2>
                  </div>
                  <button
                    class="icon-button"
                    type="button"
                    aria-label="Close assistant activity"
                    onClick={() => setAssistantOpen(false)}
                  >
                    ×
                  </button>
                </header>
                <div class="assistant-tabs" role="tablist" aria-label="Assistant details">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={assistantSection() === "activity"}
                    onClick={() => setAssistantSection("activity")}
                  >
                    Activity
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={assistantSection() === "upcoming"}
                    onClick={() => {
                      setAssistantSection("upcoming");
                      void refreshTasks();
                    }}
                  >
                    Upcoming
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={assistantSection() === "approvals"}
                    onClick={() => setAssistantSection("approvals")}
                  >
                    Approvals
                    <Show when={pendingApprovals().length > 0}>
                      <span class="assistant-tab-count">{pendingApprovals().length}</span>
                    </Show>
                  </button>
                </div>
                <Show when={assistantSection() === "activity"}>
                  <div class="assistant-popover-content" role="tabpanel">
                    <Show
                      when={activityEntries().length > 0}
                      fallback={<p class="assistant-empty">No recent activity in this session.</p>}
                    >
                      <ol class="assistant-activity-list">
                        <For each={activityEntries().slice(0, 12)}>
                          {(entry) => (
                            <li>
                              <span class="activity-dot" aria-hidden="true" />
                              <div>
                                <span>{entry.label}</span>
                                <time datetime={entry.timestamp}>
                                  {new Date(entry.timestamp).toLocaleTimeString()}
                                </time>
                              </div>
                            </li>
                          )}
                        </For>
                      </ol>
                    </Show>
                  </div>
                </Show>
                <Show when={assistantSection() === "upcoming"}>
                  <div class="assistant-popover-content" role="tabpanel">
                    <Show
                      when={upcomingTasks().length > 0}
                      fallback={
                        <p class="assistant-empty">
                          {taskEngineActive()
                            ? "Nothing is scheduled or waiting."
                            : "The task engine is not available in this runtime."}
                        </p>
                      }
                    >
                      <ul class="assistant-task-list">
                        <For each={upcomingTasks().slice(0, 10)}>
                          {(task) => (
                            <li>
                              <div class="assistant-task-copy">
                                <strong>{task.prompt}</strong>
                                <span>
                                  {task.state.replace(/_/g, " ")}
                                  {task.next_run_at
                                    ? ` · ${new Date(task.next_run_at).toLocaleString()}`
                                    : ""}
                                </span>
                              </div>
                              <div class="assistant-task-actions">
                                <Show when={task.state === "pending"}>
                                  <button
                                    type="button"
                                    disabled={Boolean(taskActionId())}
                                    onClick={() => void pauseSavedTask(task.id)}
                                  >
                                    Pause
                                  </button>
                                </Show>
                                <Show when={task.state === "paused" || task.state === "interrupted"}>
                                  <button
                                    type="button"
                                    disabled={Boolean(taskActionId())}
                                    onClick={() => void resumeSavedTask(task)}
                                  >
                                    Resume
                                  </button>
                                </Show>
                                <Show when={task.state === "failed"}>
                                  <button
                                    type="button"
                                    disabled={Boolean(taskActionId())}
                                    onClick={() => void retrySavedTask(task)}
                                  >
                                    Retry
                                  </button>
                                </Show>
                                <Show when={["pending", "running", "waiting_approval"].includes(task.state)}>
                                  <button
                                    type="button"
                                    disabled={Boolean(taskActionId())}
                                    onClick={() => void cancelSavedTask(task.id)}
                                  >
                                    Cancel
                                  </button>
                                </Show>
                              </div>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                    <Show when={tasksError()}>
                      <p class="surface-error" role="alert">{tasksError()}</p>
                    </Show>
                  </div>
                </Show>
                <Show when={assistantSection() === "approvals"}>
                  <div class="assistant-popover-content" role="tabpanel">
                    <Show
                      when={pendingApprovals().length > 0}
                      fallback={<p class="assistant-empty">No operations are waiting for approval.</p>}
                    >
                      <div class="assistant-approval-list">
                        <For each={pendingApprovals()}>
                          {(request) => (
                            <ApprovalCard
                              request={request}
                              responding={approvalResponding() === request.requestId}
                              onResolve={(approvalRequest, approved) =>
                                void respondToPendingApproval(approvalRequest, approved)
                              }
                            />
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>
              </section>
            </Show>
          </div>
        </header>

        <Show when={activeView() === "chat"}>
          <section class="chat-presence" aria-label="Assistant presence">
            <div class="chat-presence-copy">
              <h2>{assistantName()}</h2>
              <p>{assistantSummary()}</p>
            </div>
          </section>
        </Show>

        <Show when={activeView() === "chat" && currentConversation() && !isMainConversation()}>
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
              <details class="conversation-overflow">
                <summary aria-label="Conversation options" title="Conversation options">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="5" cy="12" r="1.5" />
                    <circle cx="12" cy="12" r="1.5" />
                    <circle cx="19" cy="12" r="1.5" />
                  </svg>
                </summary>
                <div class="conversation-overflow-menu" aria-label="Conversation options">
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
                </div>
              </details>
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
                  ? "This environment is missing Mellumi’s model runtime. Reinstall or repair the desktop backend before starting a request."
                  : readiness() === "credential-missing"
                    ? providerStatus()?.credential_store_available
                      ? "This model needs a credential. Store it in the operating-system vault from Settings."
                      : "This model needs a credential, but the operating-system credential store is unavailable. Mellumi will not save it to a plain-text file."
                  : "Add a provider and model in Settings, then return to chat."}
            </p>
            <Show when={readiness() === "configuration-missing" || readiness() === "credential-missing"}>
              <button
                class="setup-settings-action"
                type="button"
                onClick={() => setActiveView("settings")}
              >
                Set up an AI model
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
            assistantName={assistantName()}
            conversationTitle={
              isMainConversation() ? undefined : currentConversation()?.title || undefined
            }
            pendingApprovals={pendingApprovals()}
            approvalResponding={approvalResponding()}
            onApprovalResponse={(request, approved) =>
              void respondToPendingApproval(request, approved)
            }
          />

          <form class="composer" onSubmit={(event) => void submitMessage(event)}>
            <label for="message-draft">Message {assistantName()}</label>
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

        <Show when={activeView() === "feed"}>
          <FeedSurface
            tasks={tasks()}
            loading={tasksLoading()}
            error={tasksError()}
            onOpenChat={() => navigateToView("chat")}
          />
        </Show>
        <Show when={activeView() === "ideas"}>
          <IdeasSurface
            providerReady={canChat()}
            researchAvailable={researchAvailable()}
            taskEngineActive={taskEngineActive()}
            onStartChat={startSuggestedPrompt}
            onOpenSettings={navigateToView}
          />
        </Show>
        <Show when={activeView() === "goals"}>
          <GoalsSurface
            goals={goals()}
            tasks={tasks()}
            conversationId={activeConversationId()}
            loading={goalsLoading()}
            saving={goalsSaving()}
            error={goalsError()}
            onCreate={saveGoal}
            onUpdate={changeGoalStatus}
            onLink={addGoalLink}
            onDelete={removeGoal}
          />
        </Show>
        <Show when={activeView() === "library"}>
          <LibrarySurface
            artifacts={artifacts()}
            selectedArtifact={selectedArtifact()}
            loading={libraryLoading()}
            saving={librarySaving()}
            error={libraryError()}
            onRefresh={() => void refreshArtifacts()}
            onSelect={(artifactId) => void openArtifact(artifactId)}
            onCreate={saveNewArtifact}
            onUpdate={saveArtifactChanges}
            onDelete={removeArtifact}
          />
        </Show>
        <Show when={activeView() === "settings"}>
          <SettingsWorkspace
            settings={settings()}
            provider={providerStatus()}
            integrationCatalog={integrationCatalog()}
            integrationConnections={integrationConnections()}
            integrationsLoading={integrationsLoading()}
            integrationsError={integrationsError()}
            appearance={appearance()}
            saving={settingsSaving()}
            credentialSaving={credentialSaving()}
            onSave={(historyLimit, memoryLimit, includeMemory) =>
              void saveSettings(historyLimit, memoryLimit, includeMemory)
            }
            onSaveProvider={saveProviderProfile}
            onSaveCredential={saveProviderSecret}
            onDeleteCredential={removeProviderSecret}
            onRefreshProvider={() => void refreshProviderStatus()}
            onRefreshIntegrations={() => void refreshIntegrations()}
            onConnectIntegration={connectSavedIntegration}
            onTestIntegration={testSavedIntegration}
            onSetIntegrationEnabled={setSavedIntegrationEnabled}
            onDisconnectIntegration={disconnectSavedIntegration}
            onAppearanceChange={setAppearance}
          />
        </Show>
      </main>
    </div>
      </Show>
    </Show>
  );
}

export default App;
