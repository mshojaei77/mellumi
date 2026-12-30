import { createEffect, For, Show } from "solid-js";
import type { ChatMessage } from "../desktopApi";
import type { ApprovalRequestView } from "../desktopProtocol";
import { isNearScrollEnd } from "../scrollFollow";
import ApprovalCard from "./ApprovalCard";

interface MessageTimelineProps {
  messages: ChatMessage[];
  pending: boolean;
  activity: string;
  streamingText: string;
  assistantName: string;
  conversationTitle?: string;
  pendingApprovals: ApprovalRequestView[];
  approvalResponding?: string;
  onApprovalResponse: (request: ApprovalRequestView, approved: boolean) => void;
}

function timeLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

function messageState(message: ChatMessage): string | undefined {
  if (!message.status || message.status === "completed") return undefined;
  if (message.status === "in_progress") return "Sending";
  if (message.status === "accepted") return "Sent";
  if (message.role === "user") {
    return message.status === "interrupted" ? "Interrupted before reply" : "Request failed";
  }
  return message.status === "interrupted" ? "Interrupted · partial" : "Incomplete";
}

function referencedLinks(content: string): URL[] {
  const matches = content.match(/https?:\/\/[^\s<>"'`]+/gi) ?? [];
  const links: URL[] = [];
  const seen = new Set<string>();
  for (const match of matches) {
    const candidate = match.replace(/[),.;!?]+$/, "");
    try {
      const url = new URL(candidate);
      if (
        (url.protocol === "https:" || url.protocol === "http:") &&
        !url.username &&
        !url.password &&
        !seen.has(url.href)
      ) {
        seen.add(url.href);
        links.push(url);
      }
    } catch {
      // Ignore text that only resembles a URL.
    }
  }
  return links;
}

function codeArtifacts(content: string): { language: string; code: string }[] {
  const artifacts: { language: string; code: string }[] = [];
  const pattern = /```([a-z0-9_-]{0,20})[ \t]*\r?\n([\s\S]*?)```/gi;
  for (const match of content.matchAll(pattern)) {
    const code = match[2]?.trimEnd();
    if (code) artifacts.push({ language: match[1] || "Text", code });
  }
  return artifacts;
}

function MessageResources(props: { content: string; role: ChatMessage["role"] }) {
  const sources = () => (props.role === "assistant" ? referencedLinks(props.content) : []);
  const artifacts = () => (props.role === "assistant" ? codeArtifacts(props.content) : []);

  return (
    <Show when={sources().length > 0 || artifacts().length > 0}>
      <div class="message-resources" aria-label="Reply resources">
        <For each={sources()}>
          {(source, index) => (
            <details class="message-resource-card source-card">
              <summary>
                <span class="resource-icon resource-icon-source" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1M14 11a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1" />
                  </svg>
                </span>
                <span class="resource-summary-copy">
                  <strong>{source.hostname}</strong>
                  <span>{index() === 0 ? "Link in this reply" : `Link ${index() + 1}`}</span>
                </span>
                <span class="resource-chevron" aria-hidden="true" />
              </summary>
              <p class="resource-url" dir="ltr">{source.href}</p>
            </details>
          )}
        </For>
        <For each={artifacts()}>
          {(artifact) => (
            <details class="message-resource-card artifact-card">
              <summary>
                <span class="resource-icon resource-icon-artifact" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d="M8 5H5v14h14V5h-3M9 3h6v4H9zM8 11h8m-8 4h8" />
                  </svg>
                </span>
                <span class="resource-summary-copy">
                  <strong>{artifact.language} example</strong>
                  <span>{artifact.code.split("\n").length} lines</span>
                </span>
                <span class="resource-chevron" aria-hidden="true" />
              </summary>
              <pre dir="ltr">{artifact.code}</pre>
            </details>
          )}
        </For>
      </div>
    </Show>
  );
}

export default function MessageTimeline(props: MessageTimelineProps) {
  let body: HTMLElement | undefined;
  let followOutput = true;

  createEffect(() => {
    void props.messages.length;
    void props.streamingText;
    if (body && followOutput) body.scrollTop = body.scrollHeight;
  });

  return (
    <section
      ref={body}
      class="conversation-body"
      aria-label="Conversation"
      onScroll={(event) => {
        const element = event.currentTarget;
        followOutput = isNearScrollEnd(
          element.scrollHeight,
          element.scrollTop,
          element.clientHeight,
        );
      }}
    >
      <Show
        when={props.messages.length > 0}
        fallback={
          <div class="conversation-empty">
            <h2>{props.conversationTitle || "Start with the question in front of you."}</h2>
            <p>Ask a question, make a plan, or work through something together.</p>
          </div>
        }
      >
        <ol class="message-list" aria-label="Messages">
          <For each={props.messages}>
            {(message) => (
              <li class="message-row" classList={{ "message-row-user": message.role === "user" }}>
                <article class="message-block">
                  <header class="message-heading">
                    <h2>{message.role === "user" ? "You" : props.assistantName}</h2>
                    <Show when={messageState(message)}>
                      {(state) => <span class="message-state">{state()}</span>}
                    </Show>
                    <time datetime={message.created_at}>{timeLabel(message.created_at)}</time>
                  </header>
                  <p dir="auto">{message.content}</p>
                  <MessageResources content={message.content} role={message.role} />
                </article>
              </li>
            )}
          </For>
        </ol>
      </Show>

      <Show when={props.streamingText}>
        <div class="streaming-message">
          <article class="message-block">
            <header class="message-heading">
              <h2>{props.assistantName}</h2>
              <span class="message-state">Streaming</span>
            </header>
            <p dir="auto">{props.streamingText}</p>
            <MessageResources content={props.streamingText} role="assistant" />
          </article>
        </div>
      </Show>

      <Show when={props.pending}>
        <details class="inline-activity-card">
          <summary>
            <span class="activity-card-pip" aria-hidden="true" />
            <span>{props.activity || `${props.assistantName} is getting started`}</span>
            <span class="activity-expand-label">What’s happening</span>
          </summary>
          <p>
            Latest update: {props.activity || `${props.assistantName} is preparing your response.`}
          </p>
        </details>
      </Show>

      <Show when={props.pendingApprovals.length > 0}>
        <section class="inline-approvals" aria-label="Approval requests">
          <For each={props.pendingApprovals}>
            {(request) => (
              <ApprovalCard
                request={request}
                responding={props.approvalResponding === request.requestId}
                onResolve={props.onApprovalResponse}
              />
            )}
          </For>
        </section>
      </Show>
    </section>
  );
}
