import { createEffect, createSignal, Show } from "solid-js";
import type { DesktopSettings, ProviderProfileInput } from "../desktopApi";
import type { ProviderStatus } from "../desktopProtocol";

interface ProviderSettingsCardProps {
  settings?: DesktopSettings;
  provider?: ProviderStatus;
  saving: boolean;
  credentialSaving: boolean;
  onSaveProvider: (profile: ProviderProfileInput) => Promise<boolean>;
  onSaveCredential: (secret: string) => Promise<boolean>;
  onDeleteCredential: () => Promise<boolean>;
  onRefreshProvider: () => void;
}

export default function ProviderSettingsCard(props: ProviderSettingsCardProps) {
  const [providerName, setProviderName] =
    createSignal<ProviderProfileInput["provider"]>("openrouter");
  const [providerModel, setProviderModel] = createSignal("deepseek/deepseek-v4.1-flash-1214");
  const [providerBaseUrl, setProviderBaseUrl] = createSignal("");
  const [providerBudget, setProviderBudget] = createSignal("0.25");
  const [providerProfileDirty, setProviderProfileDirty] = createSignal(false);
  const [providerProfileSaving, setProviderProfileSaving] = createSignal(false);
  const [providerProfileFeedback, setProviderProfileFeedback] = createSignal("");
  const [credentialDraft, setCredentialDraft] = createSignal("");
  const [credentialFeedback, setCredentialFeedback] = createSignal("");

  createEffect(() => {
    const provider = props.provider;
    if (!provider || providerProfileDirty()) return;
    const configuredProvider =
      provider.provider === "custom" ? "compatible" : provider.provider;
    if (
      configuredProvider === "compatible" ||
      configuredProvider === "openai" ||
      configuredProvider === "openrouter" ||
      configuredProvider === "ollama" ||
      configuredProvider === "vllm"
    ) {
      setProviderName(configuredProvider);
    }
    if (provider.model) setProviderModel(provider.model);
    setProviderBaseUrl(provider.base_url ?? "");
    setProviderBudget(String(provider.max_usd ?? 0.25));
  });

  async function submitProviderProfile(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (props.saving || props.credentialSaving || providerProfileSaving()) return;
    const model = providerModel().trim();
    const maxUsd = Number(providerBudget());
    if (
      !model ||
      model.length > 256 ||
      !Number.isFinite(maxUsd) ||
      maxUsd <= 0 ||
      maxUsd > 0.25
    ) {
      setProviderProfileFeedback("Enter a model and a per-run limit above $0 and at most $0.25.");
      return;
    }
    const baseUrl = providerBaseUrl().trim();
    if (providerName() === "compatible" && !baseUrl) {
      setProviderProfileFeedback("A compatible provider needs an endpoint URL.");
      return;
    }
    setProviderProfileSaving(true);
    setProviderProfileFeedback("");
    const saved = await props.onSaveProvider({
      provider: providerName(),
      model,
      base_url: baseUrl || null,
      max_usd: maxUsd,
    });
    setProviderProfileFeedback(
      saved
        ? "Model profile and per-run limit saved."
        : "Model settings were not saved. Check the error message above.",
    );
    if (saved) setProviderProfileDirty(false);
    setProviderProfileSaving(false);
  }

  async function submitCredential(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const secret = credentialDraft();
    if (!secret.trim() || props.saving || props.credentialSaving) return;
    setCredentialDraft("");
    setCredentialFeedback("");
    const saved = await props.onSaveCredential(secret);
    setCredentialFeedback(saved ? "Credential stored in the operating-system vault." : "");
  }

  async function removeCredential(): Promise<void> {
    setCredentialFeedback("");
    const removed = await props.onDeleteCredential();
    setCredentialFeedback(
      removed
        ? "Credential removed from the operating-system vault."
        : "No credential was removed. It may be supplied by the process environment.",
    );
  }

  const providerSummary = () => {
    const status = props.provider;
    if (!status) return "Provider status has not been loaded.";
    if (!status.configured) return "No provider configuration was found.";
    if (status.agent_runtime_available === false) return "The agent runtime is unavailable.";
    if (status.api_key_env && !status.has_api_key) {
      return status.credential_store_available
        ? `Credential missing (${status.api_key_env}).`
        : `Credential missing (${status.api_key_env}); OS credential store unavailable.`;
    }
    return `Ready · ${status.provider ?? "provider"} · ${status.model ?? status.default_model ?? "configured model"}`;
  };

  return (
    <section class="settings-card" aria-labelledby="provider-settings-title">
      <div class="settings-card-heading">
        <div>
          <h3 id="provider-settings-title">Model provider</h3>
          <p>{providerSummary()}</p>
        </div>
        <button type="button" onClick={props.onRefreshProvider}>
          Check status
        </button>
      </div>
      <Show when={props.settings?.config_path}>
        <p class="settings-path">
          Configuration file <code dir="ltr">{props.settings?.config_path}</code>
        </p>
      </Show>
      <form
        class="settings-form provider-profile-form"
        onSubmit={(event) => void submitProviderProfile(event)}
      >
        <label>
          <span>Provider</span>
          <select
            value={providerName()}
            onChange={(event) => {
              setProviderName(event.currentTarget.value as ProviderProfileInput["provider"]);
              setProviderProfileDirty(true);
            }}
            disabled={!props.settings || props.saving || props.credentialSaving || providerProfileSaving()}
          >
            <option value="openrouter">OpenRouter</option>
            <option value="openai">OpenAI</option>
            <option value="compatible">Compatible endpoint</option>
            <option value="ollama">Ollama</option>
            <option value="vllm">vLLM</option>
          </select>
        </label>
        <label>
          <span>Model</span>
          <input
            type="text"
            maxlength="256"
            required
            value={providerModel()}
            onInput={(event) => {
              setProviderModel(event.currentTarget.value);
              setProviderProfileDirty(true);
            }}
            disabled={!props.settings || props.saving || props.credentialSaving || providerProfileSaving()}
          />
        </label>
        <label class="provider-endpoint-field">
          <span>Endpoint URL (optional)</span>
          <input
            type="url"
            maxlength="2048"
            value={providerBaseUrl()}
            onInput={(event) => {
              setProviderBaseUrl(event.currentTarget.value);
              setProviderProfileDirty(true);
            }}
            placeholder="https://…/v1"
            disabled={!props.settings || props.saving || props.credentialSaving || providerProfileSaving()}
          />
        </label>
        <label>
          <span>Per-run limit (USD)</span>
          <input
            type="number"
            min="0"
            max="0.25"
            step="any"
            required
            value={providerBudget()}
            onInput={(event) => {
              setProviderBudget(event.currentTarget.value);
              setProviderProfileDirty(true);
            }}
            disabled={!props.settings || props.saving || props.credentialSaving || providerProfileSaving()}
          />
        </label>
        <button
          type="submit"
          disabled={
            !props.settings || props.saving || props.credentialSaving || providerProfileSaving()
          }
        >
          {providerProfileSaving() ? "Saving…" : "Save model settings"}
        </button>
      </form>
      <p class="settings-hint">
        ReActor applies these settings to new turns. Remote endpoints must use HTTPS. Local
        Ollama and vLLM endpoints may use localhost HTTP.
      </p>
      <Show when={providerProfileFeedback()}>
        <p class="credential-feedback" role="status">
          {providerProfileFeedback()}
        </p>
      </Show>
      <Show
        when={
          props.provider?.configured &&
          props.provider.api_key_env &&
          props.provider.credential_store_available
        }
        fallback={
          <p class="settings-hint">
            {props.provider?.configured && !props.provider.api_key_env
              ? "This model does not require an API credential."
              : props.provider?.configured
                ? "Secure credential storage is unavailable. ReActor will not fall back to a plain-text settings file."
                : "Save a model profile before storing a provider credential."}
          </p>
        }
      >
        <form class="credential-form" onSubmit={(event) => void submitCredential(event)}>
          <label for="provider-credential">
            Provider credential <span>({props.provider?.api_key_env})</span>
          </label>
          <div class="credential-controls">
            <input
              id="provider-credential"
              type="password"
              autocomplete="new-password"
              maxlength="16384"
              value={credentialDraft()}
              onInput={(event) => setCredentialDraft(event.currentTarget.value)}
              disabled={props.saving || props.credentialSaving}
              aria-describedby="credential-storage-note"
            />
            <button
              class="conversation-action-primary"
              type="submit"
              disabled={!credentialDraft().trim() || props.saving || props.credentialSaving}
            >
              {props.credentialSaving ? "Saving…" : "Store credential"}
            </button>
          </div>
          <p id="credential-storage-note" class="settings-hint">
            Stored in the operating-system credential vault. The value is not returned to the UI
            or written to ReActor’s config or database.
          </p>
        </form>
        <Show when={props.provider?.credential_in_vault}>
          <button
            class="credential-remove"
            type="button"
            onClick={() => void removeCredential()}
            disabled={props.saving || props.credentialSaving}
          >
            Remove stored credential
          </button>
        </Show>
        <Show when={credentialFeedback()}>
          <p class="credential-feedback" role="status">
            {credentialFeedback()}
          </p>
        </Show>
      </Show>
    </section>
  );
}
