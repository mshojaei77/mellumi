import { For, Show } from "solid-js";
import type { Conversation } from "../desktopApi";

export type WorkspaceView = "chat" | "tasks" | "integrations" | "activity" | "settings";

interface ConversationSidebarProps {
  conversations: Conversation[];
  selectedId?: string;
  selectedView: WorkspaceView;
  mobileOpen: boolean;
  disabled: boolean;
  onRailRef: (element: HTMLElement) => void;
  onNewButtonRef: (element: HTMLButtonElement) => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onNavigate: (view: WorkspaceView) => void;
  onClose: () => void;
}

const workspaceViews: { id: WorkspaceView; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "tasks", label: "Tasks" },
  { id: "integrations", label: "Integrations" },
  { id: "activity", label: "Activity" },
  { id: "settings", label: "Settings" },
];

function dateLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

export default function ConversationSidebar(props: ConversationSidebarProps) {
  return (
    <aside
      ref={props.onRailRef}
      id="conversation-history"
      tabIndex={-1}
      class="history-rail"
      classList={{ "history-rail-open": props.mobileOpen }}
      aria-hidden={props.mobileOpen ? undefined : "true"}
      inert={!props.mobileOpen}
      aria-label="Conversation history"
    >
      <div class="brand-lockup">
        <span class="brand-mark" aria-hidden="true">
          R
        </span>
        <span>ReActor</span>
      </div>

      <nav class="workspace-nav" aria-label="Workspace">
        <For each={workspaceViews}>
          {(view) => (
            <button
              type="button"
              class="workspace-nav-link"
              classList={{ "workspace-nav-link-active": props.selectedView === view.id }}
              aria-current={props.selectedView === view.id ? "page" : undefined}
              onClick={() => {
                props.onNavigate(view.id);
                props.onClose();
              }}
            >
              {view.label}
            </button>
          )}
        </For>
      </nav>

      <Show when={props.selectedView === "chat"}>
        <button
          ref={props.onNewButtonRef}
          class="new-conversation"
          type="button"
          disabled={props.disabled}
          onClick={props.onNew}
        >
          <span aria-hidden="true">+</span>
          New conversation
        </button>

        <div class="history-heading">
          <h2>Recent conversations</h2>
          <span>{props.conversations.length}</span>
        </div>

        <nav class="conversation-nav" aria-label="Recent conversations">
          <Show
            when={props.conversations.length > 0}
            fallback={<p class="history-empty">Your saved conversations will appear here.</p>}
          >
            <ul>
              <For each={props.conversations}>
                {(conversation) => (
                  <li>
                    <button
                      type="button"
                      class="conversation-link"
                      classList={{ "conversation-link-active": props.selectedId === conversation.id }}
                      aria-current={props.selectedId === conversation.id ? "page" : undefined}
                      disabled={props.disabled}
                      onClick={() => {
                        props.onSelect(conversation.id);
                        props.onClose();
                      }}
                    >
                      <span class="conversation-title">
                        {conversation.title?.trim() || "Untitled conversation"}
                      </span>
                      <span class="conversation-detail">
                        <time datetime={conversation.updated_at}>
                          {dateLabel(conversation.updated_at)}
                        </time>
                        <span>{conversation.message_count} messages</span>
                      </span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </nav>
      </Show>
    </aside>
  );
}
