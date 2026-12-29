import type { IntegrationCatalogItem, IntegrationConnectInput } from "./desktopApi";

export interface IntegrationFormDraft {
  displayName: string;
  serverName: string;
  transport: "stdio" | "streamable_http";
  command: string;
  argsText: string;
  url: string;
  credentialEnv: string;
  headerName: string;
  trusted: boolean;
}

export function suggestedStdioCommand(
  suggestedCommand: string | null,
): { command: string; argsText: string } {
  const [command = "", ...args] = suggestedCommand?.trim().split(/\s+/).filter(Boolean) ?? [];
  return { command, argsText: args.join("\n") };
}

export function buildIntegrationConnectInput(
  integration: IntegrationCatalogItem,
  draft: IntegrationFormDraft,
): IntegrationConnectInput {
  const displayName = draft.displayName.trim();
  const serverName = draft.serverName.trim();
  const credentialEnv = draft.credentialEnv.trim();
  if (!draft.trusted) {
    throw new Error("Review the server and confirm that you trust it before connecting.");
  }
  if (!displayName || !serverName) {
    throw new Error("Add a display name and server name.");
  }

  const common = {
    integration_id: integration.id,
    server_name: serverName,
    display_name: displayName,
    transport: draft.transport,
    args: [],
    headers_env: {} as Record<string, string>,
    credential_env: "",
    trusted: true,
  };
  if (draft.transport === "stdio") {
    const command = draft.command.trim();
    if (!command) throw new Error("Add the executable command for this server.");
    return {
      ...common,
      command,
      args: draft.argsText
        .split(/\r?\n/)
        .filter((argument) => argument.trim().length > 0),
      credential_env: credentialEnv,
    };
  }

  const url = draft.url.trim();
  if (!url) throw new Error("Add the server’s HTTP URL.");
  const headerName = draft.headerName.trim();
  if (Boolean(headerName) !== Boolean(credentialEnv)) {
    throw new Error("Add both a header name and an environment variable, or leave both blank.");
  }
  return {
    ...common,
    url,
    headers_env: headerName ? { [headerName]: credentialEnv } : {},
  };
}
