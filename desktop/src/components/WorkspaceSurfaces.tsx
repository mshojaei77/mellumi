import { createEffect, createSignal, For, Show } from "solid-js";
import type {
  DesktopArtifact,
  DesktopArtifactSummary,
  DesktopGoal,
  DesktopTask,
  GoalLink,
  GoalStatus,
} from "../desktopApi";
import type { WorkspaceView } from "./ConversationSidebar";

interface FeedSurfaceProps {
  tasks: DesktopTask[];
  loading: boolean;
  error: string;
  onOpenChat: () => void;
}

function humanTaskState(state: string): string {
  const labels: Record<string, string> = {
    pending: "Scheduled",
    running: "In progress",
    waiting_approval: "Needs your approval",
    completed: "Completed",
    failed: "Could not finish",
    interrupted: "Interrupted",
    paused: "Paused",
    cancelled: "Cancelled",
    rejected: "Not approved",
  };
  return labels[state] ?? "Updated";
}

function dateLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

export function FeedSurface(props: FeedSurfaceProps) {
  const feedTasks = () =>
    [...props.tasks]
      .filter((task) =>
        ["completed", "failed", "waiting_approval", "running", "pending"].includes(task.state),
      )
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at));

  return (
    <section class="consumer-surface" aria-labelledby="feed-title">
      <header class="consumer-surface-heading">
        <div>
          <p class="consumer-eyebrow">From Mellumi’s saved work</p>
          <h2 id="feed-title">Feed</h2>
          <p>Recent results and responsibilities, based on actual activity.</p>
        </div>
        <button type="button" class="surface-secondary-action" onClick={props.onOpenChat}>
          Open chat
        </button>
      </header>
      <Show when={props.error}>
        <p class="surface-error" role="alert">{props.error}</p>
      </Show>
      <Show when={props.loading}>
        <p class="surface-empty" role="status">Loading saved work…</p>
      </Show>
      <Show
        when={!props.loading && feedTasks().length > 0}
        fallback={
          <Show when={!props.loading}>
            <div class="surface-empty">
              <h3>You’re all caught up.</h3>
              <p>Completed work and scheduled responsibilities will show up here.</p>
            </div>
          </Show>
        }
      >
        <ol class="feed-list">
          <For each={feedTasks()}>
            {(task) => (
              <li class="feed-item">
                <span class={`feed-state-mark feed-state-${task.state}`} aria-hidden="true" />
                <div class="feed-item-copy">
                  <p class="feed-item-title">{task.prompt}</p>
                  <p class="feed-item-summary">
                    {humanTaskState(task.state)}
                    <Show when={task.last_result}>
                      {` · ${task.last_result?.slice(0, 280)}`}
                    </Show>
                    <Show when={task.last_error && task.state === "failed"}>
                      {` · ${task.last_error?.slice(0, 180)}`}
                    </Show>
                  </p>
                  <time datetime={task.updated_at}>{dateLabel(task.updated_at)}</time>
                </div>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </section>
  );
}

interface IdeasSurfaceProps {
  providerReady: boolean;
  researchAvailable: boolean;
  taskEngineActive: boolean;
  onStartChat: (prompt: string) => void;
  onOpenSettings: (view: WorkspaceView) => void;
}

export function IdeasSurface(props: IdeasSurfaceProps) {
  return (
    <section class="consumer-surface" aria-labelledby="ideas-title">
      <header class="consumer-surface-heading">
        <div>
          <p class="consumer-eyebrow">Ways Mellumi can help</p>
          <h2 id="ideas-title">Ideas</h2>
          <p>Suggestions stay within the capabilities configured on this device.</p>
        </div>
      </header>
      <div class="idea-list">
        <Show when={props.providerReady}>
          <article class="idea-item">
            <div>
              <h3>Turn a question into a plan</h3>
              <p>Talk through a goal, compare options, or break a complicated task into steps.</p>
            </div>
            <button
              type="button"
              class="surface-secondary-action"
              onClick={() => props.onStartChat("Help me think through a goal and make a practical plan.")}
            >
              Explore
            </button>
          </article>
        </Show>
        <Show when={props.researchAvailable}>
          <article class="idea-item">
            <div>
              <h3>Research a topic you care about</h3>
              <p>Use your enabled research connector, then review the sources in the conversation.</p>
            </div>
            <button
              type="button"
              class="surface-secondary-action"
              onClick={() => props.onStartChat("Research a topic I care about. Ask me which topic first, then use available research tools and cite the sources you actually inspect.")}
            >
              Explore
            </button>
          </article>
        </Show>
        <Show when={props.providerReady && props.taskEngineActive}>
          <article class="idea-item">
            <div>
              <h3>Make a responsibility recurring</h3>
              <p>Describe what you want done and when. Review the schedule before it is saved.</p>
            </div>
            <button
              type="button"
              class="surface-secondary-action"
              onClick={() => props.onStartChat("Help me set up a recurring responsibility. Ask me what to do and when before scheduling anything.")}
            >
              Explore
            </button>
          </article>
        </Show>
        <Show when={!props.providerReady}>
          <article class="idea-item">
            <div>
              <h3>Connect an AI model</h3>
              <p>Set up an online provider or a local model before asking Mellumi to help.</p>
            </div>
            <button
              type="button"
              class="surface-secondary-action"
              onClick={() => props.onOpenSettings("settings")}
            >
              Open settings
            </button>
          </article>
        </Show>
        <Show when={!props.researchAvailable && props.providerReady}>
          <article class="idea-item idea-item-quiet">
            <div>
              <h3>Research connectors aren’t enabled</h3>
              <p>Ideas won’t imply web research is available until a supported connector is configured.</p>
            </div>
            <button
              type="button"
              class="surface-secondary-action"
              onClick={() => props.onOpenSettings("settings")}
            >
              Connectors
            </button>
          </article>
        </Show>
      </div>
    </section>
  );
}

interface GoalsSurfaceProps {
  goals: DesktopGoal[];
  tasks: DesktopTask[];
  conversationId?: string;
  loading: boolean;
  saving: boolean;
  error: string;
  onCreate: (title: string, description: string) => Promise<boolean>;
  onUpdate: (goalId: string, status: GoalStatus) => Promise<void>;
  onLink: (
    goalId: string,
    entityType: GoalLink["entity_type"],
    entityId: string,
  ) => Promise<void>;
  onDelete: (goalId: string) => Promise<void>;
}

function goalStatusLabel(status: GoalStatus): string {
  return {
    active: "Active",
    paused: "Paused",
    completed: "Completed",
    archived: "Archived",
  }[status];
}

export function GoalsSurface(props: GoalsSurfaceProps) {
  const [title, setTitle] = createSignal("");
  const [description, setDescription] = createSignal("");

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const cleanTitle = title().trim();
    if (!cleanTitle || props.saving) return;
    if (await props.onCreate(cleanTitle, description().trim())) {
      setTitle("");
      setDescription("");
    }
  }

  function taskFor(link: GoalLink): DesktopTask | undefined {
    return link.entity_type === "task"
      ? props.tasks.find((task) => task.id === link.entity_id)
      : undefined;
  }

  return (
    <section class="consumer-surface" aria-labelledby="goals-title">
      <header class="consumer-surface-heading">
        <div>
          <p class="consumer-eyebrow">Ongoing responsibilities</p>
          <h2 id="goals-title">Goals</h2>
          <p>Keep related conversations and scheduled work together. Progress comes from actual outcomes.</p>
        </div>
      </header>
      <Show when={props.error}>
        <p class="surface-error" role="alert">{props.error}</p>
      </Show>
      <form class="goal-create-form" onSubmit={(event) => void submit(event)}>
        <label>
          <span>What would you like to work toward?</span>
          <input
            type="text"
            maxlength="160"
            required
            value={title()}
            onInput={(event) => setTitle(event.currentTarget.value)}
            placeholder="For example, learn German"
            disabled={props.saving}
          />
        </label>
        <label>
          <span>Notes <small>Optional</small></span>
          <textarea
            rows="2"
            maxlength="4000"
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
            placeholder="Add a little context"
            disabled={props.saving}
          />
        </label>
        <button type="submit" class="surface-primary-action" disabled={!title().trim() || props.saving}>
          {props.saving ? "Saving…" : "Add goal"}
        </button>
      </form>
      <Show when={props.loading}>
        <p class="surface-empty" role="status">Loading saved goals…</p>
      </Show>
      <Show
        when={!props.loading && props.goals.length > 0}
        fallback={
          <Show when={!props.loading}>
            <div class="surface-empty">
              <h3>No goals yet.</h3>
              <p>Add an ongoing responsibility, then link it to real conversations or scheduled work.</p>
            </div>
          </Show>
        }
      >
        <div class="goal-list">
          <For each={props.goals}>
            {(goal) => (
              <article class="goal-item">
                <header class="goal-item-heading">
                  <div>
                    <span class={`goal-status goal-status-${goal.status}`}>
                      {goalStatusLabel(goal.status)}
                    </span>
                    <h3>{goal.title}</h3>
                    <Show when={goal.description}>
                      <p>{goal.description}</p>
                    </Show>
                  </div>
                  <div class="goal-actions">
                    <Show when={goal.status === "active"}>
                      <button
                        type="button"
                        disabled={props.saving}
                        onClick={() => void props.onUpdate(goal.id, "paused")}
                      >
                        Pause
                      </button>
                    </Show>
                    <Show when={goal.status === "paused"}>
                      <button
                        type="button"
                        disabled={props.saving}
                        onClick={() => void props.onUpdate(goal.id, "active")}
                      >
                        Resume
                      </button>
                    </Show>
                    <Show when={goal.status === "active" || goal.status === "paused"}>
                      <button
                        type="button"
                        disabled={props.saving}
                        onClick={() => void props.onUpdate(goal.id, "completed")}
                      >
                        Complete
                      </button>
                    </Show>
                    <Show when={goal.status !== "archived"}>
                      <button
                        type="button"
                        disabled={props.saving}
                        onClick={() => void props.onUpdate(goal.id, "archived")}
                      >
                        Archive
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="goal-delete-action"
                      disabled={props.saving}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Delete “${goal.title}”? This removes the goal and its links, but does not delete conversations or tasks.`,
                          )
                        ) {
                          void props.onDelete(goal.id);
                        }
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </header>
                <div class="goal-links">
                  <Show
                    when={goal.links.length > 0}
                    fallback={<p>No related work linked yet.</p>}
                  >
                    <ul>
                      <For each={goal.links}>
                        {(link) => (
                          <li>
                            <span>{link.entity_type === "task" ? "Task" : "Conversation"}</span>
                            <strong>
                              {taskFor(link)?.prompt ??
                                (link.entity_type === "conversation"
                                  ? `Conversation ${link.entity_id.slice(0, 8)}`
                                  : `Task ${link.entity_id.slice(0, 8)}`)}
                            </strong>
                            <Show when={taskFor(link)?.state}>
                              <span>{taskFor(link)?.state.replace(/_/g, " ")}</span>
                            </Show>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                  <div class="goal-link-actions">
                    <Show
                      when={
                        props.conversationId &&
                        !goal.links.some(
                          (link) =>
                            link.entity_type === "conversation" &&
                            link.entity_id === props.conversationId,
                        )
                      }
                    >
                      <button
                        type="button"
                        class="surface-secondary-action"
                        disabled={props.saving}
                        onClick={() => {
                          const conversationId = props.conversationId;
                          if (conversationId) {
                            void props.onLink(goal.id, "conversation", conversationId);
                          }
                        }}
                      >
                        Link current chat
                      </button>
                    </Show>
                    <Show when={props.tasks.length > 0}>
                      <label class="goal-task-link">
                        <span class="sr-only">Link a task to {goal.title}</span>
                        <select
                          aria-label={`Link a task to ${goal.title}`}
                          value=""
                          disabled={props.saving}
                          onChange={(event) => {
                            const taskId = event.currentTarget.value;
                            if (taskId) void props.onLink(goal.id, "task", taskId);
                          }}
                        >
                          <option value="">Link a task…</option>
                          <For each={props.tasks.filter((task) => !goal.links.some(
                            (link) => link.entity_type === "task" && link.entity_id === task.id,
                          ))}>
                            {(task) => <option value={task.id}>{task.prompt.slice(0, 80)}</option>}
                          </For>
                        </select>
                      </label>
                    </Show>
                  </div>
                </div>
              </article>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}

interface LibrarySurfaceProps {
  artifacts: DesktopArtifactSummary[];
  selectedArtifact?: DesktopArtifact;
  loading: boolean;
  saving: boolean;
  error: string;
  onRefresh: () => void;
  onSelect: (artifactId: string) => void;
  onCreate: (title: string, content: string) => Promise<DesktopArtifact | null>;
  onUpdate: (
    artifactId: string,
    title: string,
    content: string,
  ) => Promise<DesktopArtifact | null>;
  onDelete: (artifactId: string) => Promise<boolean>;
}

function artifactDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

export function LibrarySurface(props: LibrarySurfaceProps) {
  const [creating, setCreating] = createSignal(false);
  const [title, setTitle] = createSignal("");
  const [content, setContent] = createSignal("");

  createEffect(() => {
    const artifact = props.selectedArtifact;
    if (artifact && !creating()) {
      setTitle(artifact.title);
      setContent(artifact.content);
    }
  });

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (props.saving || !title().trim() || !content().trim()) return;
    if (creating()) {
      const created = await props.onCreate(title().trim(), content());
      if (created) setCreating(false);
      return;
    }
    const artifact = props.selectedArtifact;
    if (!artifact) return;
    await props.onUpdate(artifact.id, title().trim(), content());
  }

  async function removeSelected(): Promise<void> {
    const artifact = props.selectedArtifact;
    if (
      !artifact ||
      props.saving ||
      !window.confirm(`Delete “${artifact.title}” from this device?`)
    ) {
      return;
    }
    if (await props.onDelete(artifact.id)) {
      setCreating(false);
      setTitle("");
      setContent("");
    }
  }

  return (
    <section class="consumer-surface" aria-labelledby="library-title">
      <header class="consumer-surface-heading">
        <div>
          <p class="consumer-eyebrow">Private notes saved on this device</p>
          <h2 id="library-title">Library</h2>
          <p>Keep useful notes and results here. They are stored in Mellumi’s local database.</p>
        </div>
        <div class="library-header-actions">
          <button type="button" class="surface-secondary-action" onClick={props.onRefresh}>
            Refresh
          </button>
          <button
            type="button"
            class="surface-primary-action"
            disabled={props.saving}
            onClick={() => {
              setCreating(true);
              setTitle("");
              setContent("");
            }}
          >
            New note
          </button>
        </div>
      </header>
      <Show when={props.error}>
        <p class="surface-error" role="alert">{props.error}</p>
      </Show>
      <Show when={props.loading}>
        <p class="surface-empty" role="status">Loading your saved notes…</p>
      </Show>
      <Show when={!props.loading}>
        <div class="library-layout">
          <aside class="library-index" aria-label="Saved notes">
            <Show
              when={props.artifacts.length > 0}
              fallback={
                <p class="library-index-empty">Your saved notes will appear here.</p>
              }
            >
              <ul>
                <For each={props.artifacts}>
                  {(artifact) => (
                    <li>
                      <button
                        type="button"
                        class="library-index-item"
                        classList={{
                          "library-index-item-active":
                            !creating() && props.selectedArtifact?.id === artifact.id,
                        }}
                        aria-current={
                          !creating() && props.selectedArtifact?.id === artifact.id
                            ? "page"
                            : undefined
                        }
                        onClick={() => {
                          setCreating(false);
                          props.onSelect(artifact.id);
                        }}
                      >
                        <strong>{artifact.title}</strong>
                        <span>{artifactDate(artifact.updated_at)}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </aside>
          <div class="library-editor-wrap">
            <Show
              when={creating() || props.selectedArtifact}
              fallback={
                <div class="library-detail-empty">
                  <h3>{props.artifacts.length ? "Choose a note" : "Your Library is ready."}</h3>
                  <p>
                    {props.artifacts.length
                      ? "Select a saved note to read or edit it."
                      : "Create a local Markdown note to save a useful result or reminder."}
                  </p>
                </div>
              }
            >
              <form class="library-editor" onSubmit={(event) => void save(event)}>
                <label>
                  <span>Title</span>
                  <input
                    type="text"
                    maxlength="160"
                    required
                    value={title()}
                    onInput={(event) => setTitle(event.currentTarget.value)}
                    disabled={props.saving}
                  />
                </label>
                <label>
                  <span>Markdown</span>
                  <textarea
                    rows="16"
                    maxlength="512000"
                    required
                    value={content()}
                    onInput={(event) => setContent(event.currentTarget.value)}
                    placeholder="# A useful note"
                    disabled={props.saving}
                  />
                </label>
                <div class="library-editor-actions">
                  <Show when={creating()}>
                    <button
                      type="button"
                      class="surface-secondary-action"
                      disabled={props.saving}
                      onClick={() => setCreating(false)}
                    >
                      Cancel
                    </button>
                  </Show>
                  <Show when={!creating() && props.selectedArtifact}>
                    <span class="library-saved-date">
                      Saved {artifactDate(props.selectedArtifact!.updated_at)}
                    </span>
                    <button
                      type="button"
                      class="library-delete-action"
                      disabled={props.saving}
                      onClick={() => void removeSelected()}
                    >
                      Delete
                    </button>
                  </Show>
                  <button
                    type="submit"
                    class="surface-primary-action"
                    disabled={
                      props.saving ||
                      !title().trim() ||
                      !content().trim() ||
                      (!creating() &&
                        title().trim() === props.selectedArtifact?.title &&
                        content() === props.selectedArtifact?.content)
                    }
                  >
                    {props.saving
                      ? "Saving…"
                      : creating()
                        ? "Save note"
                        : "Save changes"}
                  </button>
                </div>
              </form>
            </Show>
          </div>
        </div>
      </Show>
      <Show when={props.error && !props.artifacts.length}>
        <div class="surface-empty">
          <h3>Couldn’t load the Library.</h3>
          <p>Retry to read your saved notes from the local database.</p>
          <button type="button" class="surface-secondary-action" onClick={props.onRefresh}>
            Try again
          </button>
        </div>
      </Show>
      <Show when={props.artifacts.some((artifact) => artifact.content_bytes > 0)}>
        <p class="library-local-note">Notes remain on this device. File export is not enabled.</p>
      </Show>
    </section>
  );
}
