import { createMemo, createSignal, For, Show } from "solid-js";
import Mascot from "./Mascot";
import type { Conversation } from "../desktopApi";

export type WorkspaceView = "chat" | "feed" | "ideas" | "goals" | "library" | "settings";

interface ConversationSidebarProps {
  conversations: Conversation[];
  mainConversationId?: string;
  selectedId?: string;
  selectedView: WorkspaceView;
  collapsed: boolean;
  disabled: boolean;
  onToggleCollapsed: () => void;
  onNavigate: (view: WorkspaceView) => void;
  onNewSideChat: () => void;
  onSelectSideChat: (id: string) => void;
}

const navigation: {
  id: Exclude<WorkspaceView, "settings">;
  label: string;
  path: string;
}[] = [
  { id: "chat", label: "Chat", path: "M20 11.5a7.5 7.5 0 0 1-7.5 7.5H7l-4 2v-5.5A7.5 7.5 0 1 1 20 11.5Z" },
  { id: "feed", label: "Feed", path: "M5 5h14M5 12h14M5 19h8" },
  { id: "ideas", label: "Ideas", path: "m12 3 2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6Zm7 12 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L17 15Z" },
  { id: "goals", label: "Goals", path: "M5 21V4m1 1h12l-2 4 2 4H6" },
  { id: "library", label: "Library", path: "M5 4.5A2.5 2.5 0 0 1 7.5 2H20v18H7.5A2.5 2.5 0 0 1 5 17.5v-13ZM5 6H3v13h4.5M9 7h7m-7 4h7" },
];

export default function ConversationSidebar(props: ConversationSidebarProps) {
  const [query, setQuery] = createSignal("");
  const sideChats = createMemo(() =>
    props.conversations
      .filter((conversation) => conversation.id !== props.mainConversationId)
      .filter((conversation) => {
        const search = query().trim().toLocaleLowerCase();
        return (
          !search ||
          `${conversation.title ?? ""} ${conversation.last_message ?? ""}`
            .toLocaleLowerCase()
            .includes(search)
        );
      }),
  );

  return (
    <aside
      class="navigation-sidebar"
      classList={{ "navigation-sidebar-collapsed": props.collapsed }}
      aria-label="Mellumi navigation"
    >
      <header class="sidebar-brand">
        <button
          class="sidebar-brand-button"
          type="button"
          aria-label="Open main chat"
          title="Mellumi"
          onClick={() => props.onNavigate("chat")}
        >
          <Mascot state="idle" size="small" variant="velvet" decorative />
          <Show when={!props.collapsed}>
            <span class="brand-name">Mellumi</span>
          </Show>
        </button>
        <button
          class="sidebar-collapse-button"
          type="button"
          aria-label={props.collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={props.collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={props.onToggleCollapsed}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={props.collapsed ? "m9 5 7 7-7 7" : "m15 5-7 7 7 7"} />
          </svg>
        </button>
      </header>

      <nav class="sidebar-primary-nav" aria-label="Main navigation">
        <For each={navigation}>
          {(item) => (
            <button
              class="sidebar-nav-item"
              classList={{ "sidebar-nav-item-active": props.selectedView === item.id }}
              type="button"
              aria-current={props.selectedView === item.id ? "page" : undefined}
              aria-label={item.label}
              title={props.collapsed ? item.label : undefined}
              onClick={() => props.onNavigate(item.id)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={item.path} />
              </svg>
              <Show when={!props.collapsed}>
                <span>{item.label}</span>
              </Show>
            </button>
          )}
        </For>
      </nav>

      <section class="sidebar-side-chats" aria-labelledby="side-chat-heading">
        <div class="sidebar-section-heading">
          <Show when={!props.collapsed}>
            <h2 id="side-chat-heading">Side chats</h2>
          </Show>
          <button
            class="sidebar-new-chat"
            type="button"
            aria-label="Create side chat"
            title="New side chat"
            disabled={props.disabled}
            onClick={props.onNewSideChat}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <Show when={!props.collapsed}><span>New</span></Show>
          </button>
        </div>
        <Show when={!props.collapsed}>
          <label class="sidebar-search">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10.8" cy="10.8" r="6.8" />
              <path d="m16 16 4.5 4.5" />
            </svg>
            <input
              type="search"
              aria-label="Search side chats"
              placeholder="Search chats"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
        </Show>
        <nav class="sidebar-chat-list" aria-label="Side chats">
          <Show
            when={sideChats().length > 0}
            fallback={
              <Show when={!props.collapsed}>
                <p class="sidebar-chat-empty">
                  {query() ? "No matching chats." : "Your focused conversations will appear here."}
                </p>
              </Show>
            }
          >
            <ul>
              <For each={sideChats()}>
                {(conversation) => (
                  <li>
                    <button
                      type="button"
                      class="sidebar-chat-item"
                      classList={{ "sidebar-chat-item-active": props.selectedId === conversation.id }}
                      aria-current={props.selectedId === conversation.id ? "page" : undefined}
                      aria-label={conversation.title?.trim() || "Untitled side chat"}
                      title={conversation.title?.trim() || "Untitled side chat"}
                      disabled={props.disabled}
                      onClick={() => props.onSelectSideChat(conversation.id)}
                    >
                      <span class="sidebar-chat-dot" aria-hidden="true" />
                      <Show when={!props.collapsed}>
                        <span class="sidebar-chat-title">
                          {conversation.title?.trim() || "Untitled side chat"}
                        </span>
                      </Show>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </nav>
      </section>

      <div class="sidebar-bottom">
        <button
          class="sidebar-nav-item"
          classList={{ "sidebar-nav-item-active": props.selectedView === "settings" }}
          type="button"
          aria-current={props.selectedView === "settings" ? "page" : undefined}
          aria-label="Settings"
          title={props.collapsed ? "Settings" : undefined}
          onClick={() => props.onNavigate("settings")}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="3.3" />
            <path d="M12 2.5v2m0 15v2M21.5 12h-2m-15 0h-2m16.2-6.2-1.4 1.4M6.7 17.3l-1.4 1.4m13.4 0-1.4-1.4M6.7 6.7 5.3 5.3" />
          </svg>
          <Show when={!props.collapsed}><span>Settings</span></Show>
        </button>
        <Show when={!props.collapsed}>
          <p class="sidebar-tagline">Think. Act. Done.</p>
        </Show>
      </div>
    </aside>
  );
}
