import { Show } from "solid-js";
import type { ApprovalRequestView } from "../desktopProtocol";

interface ApprovalCardProps {
  request: ApprovalRequestView;
  responding: boolean;
  onResolve: (request: ApprovalRequestView, approved: boolean) => void;
}

export default function ApprovalCard(props: ApprovalCardProps) {
  const request = () => props.request;
  const expiresAt = () => new Date(request().expiresAt);

  return (
    <article
      class="approval-card approval-card-inline"
      aria-describedby={`approval-reason-${request().requestId}`}
    >
      <div class="approval-card-heading">
        <div>
          <p class="approval-eyebrow">A quick check-in</p>
          <h3>Mellumi needs your okay</h3>
          <p class="approval-target">{request().toolName} · {request().target}</p>
        </div>
        <span class="approval-risk" aria-label="Permission required">
          Your choice
        </span>
      </div>
      <p id={`approval-reason-${request().requestId}`} class="approval-reason">
        {request().reason}
      </p>
      <Show when={request().description}>
        <p class="approval-description">{request().description}</p>
      </Show>
      <dl class="approval-metadata">
        <div>
          <dt>Estimated cost</dt>
          <dd>
            {request().costKnown
              ? `$${request().estimatedCostUsd.toFixed(4)}`
              : "Not available"}
          </dd>
        </div>
        <div>
          <dt>Request expires</dt>
          <dd>
            <time datetime={request().expiresAt}>
              {Number.isNaN(expiresAt().getTime())
                ? "Soon"
                : expiresAt().toLocaleTimeString()}
            </time>
          </dd>
        </div>
      </dl>
      <details class="approval-preview">
        <summary>See what Mellumi will send</summary>
        <p class="approval-preview-note">
          Secret fields are hidden here. Mellumi will use the original values for this one action.
        </p>
        <pre>{JSON.stringify(request().previewArguments, null, 2)}</pre>
      </details>
      <div class="approval-actions">
        <button
          data-approval-deny
          class="approval-deny"
          type="button"
          disabled={props.responding}
          onClick={() => props.onResolve(request(), false)}
        >
          {props.responding ? "Sending…" : "Deny"}
        </button>
        <button
          class="approval-allow"
          type="button"
          disabled={props.responding}
          onClick={() => props.onResolve(request(), true)}
        >
          {props.responding ? "Sending…" : "Allow once"}
        </button>
      </div>
    </article>
  );
}
