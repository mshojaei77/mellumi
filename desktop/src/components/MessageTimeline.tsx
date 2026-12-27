import { createEffect, For, Show } from "solid-js";
import type { ChatMessage } from "../desktopApi";

interface MessageTimelineProps {
  messages: ChatMessage[];
  pending: boolean;
  activity: string;
  streamingText: string;
  conversationTitle?: string;
}

function timeLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

function messageState(message: ChatMessage): string | undefined {
  if (!message.status || message.status === "completed") return undefined;
  if (message.status === "in_progress") return "Sending";
  if (message.role === "user") {
    return message.status === "interrupted" ? "Interrupted before reply" : "Request failed";
  }
  return message.status === "interrupted" ? "Interrupted · partial" : "Incomplete";
}

export default function MessageTimeline(props: MessageTimelineProps) {
  let body: HTMLElement | undefined;

  createEffect(() => {
    void props.messages.length;
    void props.streamingText;
    if (body) body.scrollTop = body.scrollHeight;
  });

  return (
    <section ref={body} class="conversation-body" aria-label="Conversation">
      <Show
        when={props.messages.length > 0}
        fallback={
          <div class="conversation-empty">
            <span class="empty-rule" aria-hidden="true" />
            <h2>{props.conversationTitle || "Start with the question in front of you."}</h2>
            <p>Research a subject, make a plan, or work through a document.</p>
          </div>
        }
      >
        <ol class="message-list" aria-label="Messages">
          <For each={props.messages}>
            {(message) => (
              <li class="message-row" classList={{ "message-row-user": message.role === "user" }}>
                <article class="message-block">
                  <header class="message-heading">
                    <h2>{message.role === "user" ? "You" : "ReActor"}</h2>
                    <Show when={messageState(message)}>
                      {(state) => <span class="message-state">{state()}</span>}
                    </Show>
                    <time datetime={message.created_at}>{timeLabel(message.created_at)}</time>
                  </header>
                  <p dir="auto">{message.content}</p>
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
              <h2>ReActor</h2>
              <span class="message-state">Streaming</span>
            </header>
            <p dir="auto">{props.streamingText}</p>
          </article>
        </div>
      </Show>

      <Show when={props.pending}>
        <div class="request-status" role="status" aria-live="polite">
          <span class="status-pip" aria-hidden="true" />
          <span>{props.activity || "Waiting for a reply"}</span>
        </div>
      </Show>
    </section>
  );
}
