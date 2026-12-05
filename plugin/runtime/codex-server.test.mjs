import assert from "node:assert/strict";
import { it } from "node:test";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { APPROVAL_SERVER, assertRolePolicy, childEnvironment, inheritedPolicyOverrides, roleCommandPath } from "./codex-server.mjs";

it("keeps the approval server that init registers off in every managed Codex process", () => {
  const url = "http://127.0.0.1:1/capability", filesystem = { ":root": "deny", [process.cwd()]: "read" }, tools = ROLE_TOOLS.dev;
  const registered = { mcp_servers: {
    harness: { url: "https://stagekeeper.test/api/mcp", bearer_token_env_var: "HARNESS_TOKEN" },
    [APPROVAL_SERVER]: { url: "https://stagekeeper.test/api/mcp/owner", bearer_token_env_var: "HARNESS_TOKEN", default_tools_approval_mode: "prompt" },
  } };

  const overrides = inheritedPolicyOverrides(registered, url, tools);

  const servers = overrides.find(value => value.startsWith("mcp_servers="));
  assert.ok(servers.startsWith(`mcp_servers={"${APPROVAL_SERVER}"={enabled=false},harness={`), servers);
  assert.doesNotMatch(overrides.join("\n"), /stagekeeper\.test|HARNESS_TOKEN/);
  assert.equal(childEnvironment({ PATH: "/bin", HARNESS_TOKEN: "hu_secret" }).HARNESS_TOKEN, undefined);
  const effective = {
    agents: { enabled: false }, approval_policy: "never", default_permissions: "harness-role", web_search: "disabled", project_doc_max_bytes: 0,
    features: { multi_agent: false, apps: false, hooks: false, memories: false, goals: false, view_image: false, request_permissions_tool: false, code_mode: { enabled: false }, shell_tool: true, unified_exec: false },
    mcp_servers: {
      [APPROVAL_SERVER]: { ...registered.mcp_servers[APPROVAL_SERVER], enabled: false },
      harness: { enabled: true, url, enabled_tools: tools, default_tools_approval_mode: "prompt", tools: Object.fromEntries(tools.map(name => [name, { approval_mode: "approve" }])), bearer_token_env_var: "HARNESS_ROLE_CAPABILITY" },
    },
    permissions: { "harness-role": { extends: ":read-only", filesystem, network: { enabled: false } } },
    shell_environment_policy: { inherit: "none", set: { PATH: roleCommandPath() } },
  };
  assert.doesNotThrow(() => assertRolePolicy(effective, filesystem, url, "dev"));
  const enabled = structuredClone(effective);
  enabled.mcp_servers[APPROVAL_SERVER].enabled = true;
  assert.throws(() => assertRolePolicy(enabled, filesystem, url, "dev"), /Effective role policy differs/);
});
