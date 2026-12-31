import assert from "node:assert/strict";
import test from "node:test";
import {
  buildIntegrationConnectInput,
  suggestedStdioCommand,
} from "../src/integrationForm.ts";

const integration = {
  id: "filesystem",
  name: "Local Filesystem",
  description: "Approved local files",
  capabilities: ["read:files"],
  required_permissions: ["files:read"],
  auth: "none",
  install: "mcp",
  setup: "Review and connect a server.",
  status: "needs_configuration",
  suggested_command: "npx -y @modelcontextprotocol/server-filesystem",
};

const baseDraft = {
  displayName: "Local Files",
  serverName: "local_files",
  transport: "stdio",
  command: "npx",
  argsText: "-y\n@modelcontextprotocol/server-filesystem\nC:\\approved",
  url: "",
  credentialEnv: "",
  headerName: "",
  trusted: true,
};

test("suggests a direct executable and separate MCP arguments", () => {
  assert.deepEqual(suggestedStdioCommand(integration.suggested_command), {
    command: "npx",
    argsText: "-y\n@modelcontextprotocol/server-filesystem",
  });
  assert.deepEqual(suggestedStdioCommand(null), { command: "", argsText: "" });
});

test("builds a trusted stdio connection without flattening arguments", () => {
  assert.deepEqual(buildIntegrationConnectInput(integration, baseDraft), {
    integration_id: "filesystem",
    server_name: "local_files",
    display_name: "Local Files",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "C:\\approved"],
    headers_env: {},
    credential_env: "",
    trusted: true,
  });
});

test("uses only environment-variable references for HTTP authorization", () => {
  const input = buildIntegrationConnectInput(integration, {
    ...baseDraft,
    transport: "streamable_http",
    url: "https://mcp.example.test",
    credentialEnv: "FILES_API_TOKEN",
    headerName: "Authorization",
  });
  assert.deepEqual(input.headers_env, { Authorization: "FILES_API_TOKEN" });
  assert.equal("secret" in input, false);
  assert.equal("token" in input, false);
});

test("allows an HTTP connection without an authorization header", () => {
  const input = buildIntegrationConnectInput(integration, {
    ...baseDraft,
    transport: "streamable_http",
    url: "https://mcp.example.test",
  });
  assert.deepEqual(input.headers_env, {});
});

test("requires HTTP header and environment-variable references as a pair", () => {
  assert.throws(
    () =>
      buildIntegrationConnectInput(integration, {
        ...baseDraft,
        transport: "streamable_http",
        url: "https://mcp.example.test",
        credentialEnv: "FILES_API_TOKEN",
      }),
    /both a header name and an environment variable/,
  );
});

test("requires explicit trust before constructing a connect request", () => {
  assert.throws(
    () => buildIntegrationConnectInput(integration, { ...baseDraft, trusted: false }),
    /trust it before connecting/,
  );
});
