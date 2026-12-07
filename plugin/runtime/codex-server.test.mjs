import assert from "node:assert/strict";
import { it } from "node:test";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { APPROVAL_SERVER, RolePolicyMismatch, assertRolePolicy, childEnvironment, inheritedPolicyOverrides, roleCommandPath } from "./codex-server.mjs";

const url = "http://127.0.0.1:1/capability", filesystem = { ":root": "deny", [process.cwd()]: "read" }, tools = ROLE_TOOLS.dev;
const registered = { mcp_servers: {
  harness: { url: "https://stagekeeper.test/api/mcp", bearer_token_env_var: "HARNESS_TOKEN" },
  [APPROVAL_SERVER]: { url: "https://stagekeeper.test/api/mcp/owner", bearer_token_env_var: "HARNESS_TOKEN", default_tools_approval_mode: "prompt" },
} };
const roleEffective = () => ({
  agents: { enabled: false }, approval_policy: "never", default_permissions: "harness-role", web_search: "disabled", project_doc_max_bytes: 0,
  features: { multi_agent: false, apps: false, hooks: false, memories: false, goals: false, view_image: false, request_permissions_tool: false, code_mode: { enabled: false }, shell_tool: true, unified_exec: false },
  mcp_servers: {
    [APPROVAL_SERVER]: { ...registered.mcp_servers[APPROVAL_SERVER], enabled: false },
    harness: { enabled: true, url, enabled_tools: tools, default_tools_approval_mode: "prompt", tools: Object.fromEntries(tools.map(name => [name, { approval_mode: "approve" }])), bearer_token_env_var: "HARNESS_ROLE_CAPABILITY" },
  },
  permissions: { "harness-role": { extends: ":read-only", filesystem, network: { enabled: false } } },
  shell_environment_policy: { inherit: "none", set: { PATH: roleCommandPath() } },
});
const refusal = config => {
  try { assertRolePolicy(config, filesystem, url, "dev"); } catch (error) { return error; }
  assert.fail("The role policy accepted a differing configuration");
};

it("keeps the approval server that init registers off in every managed Codex process", () => {
  const overrides = inheritedPolicyOverrides(registered, url, tools);

  const servers = overrides.find(value => value.startsWith("mcp_servers="));
  assert.ok(servers.startsWith(`mcp_servers={"${APPROVAL_SERVER}"={enabled=false},harness={`), servers);
  assert.doesNotMatch(overrides.join("\n"), /stagekeeper\.test|HARNESS_TOKEN/);
  assert.equal(childEnvironment({ PATH: "/bin", HARNESS_TOKEN: "hu_secret" }).HARNESS_TOKEN, undefined);
  assert.doesNotThrow(() => assertRolePolicy(roleEffective(), filesystem, url, "dev"));
  const enabled = roleEffective();
  enabled.mcp_servers[APPROVAL_SERVER].enabled = true;
  assert.deepEqual(refusal(enabled).settings, [`mcp_servers.${APPROVAL_SERVER}.enabled`]);
});

it("asks before harness tools outside the role even when the owner always allowed them", () => {
  const owner = structuredClone(registered);
  owner.mcp_servers.harness.tools = { board_list: { approval_mode: "approve" }, agent_next: { approval_mode: "prompt" } };

  const servers = inheritedPolicyOverrides(owner, url, ["agent_next", "agent_submit"]).find(value => value.startsWith("mcp_servers="));

  assert.ok(servers.includes('tools={"agent_next"={approval_mode="approve"},"agent_submit"={approval_mode="approve"},"board_list"={approval_mode="prompt"}}'), servers);
});

it("names the effective settings that keep a role from starting, without their values", () => {
  const changed = roleEffective();
  changed.sandbox_mode = "workspace-write";
  changed.mcp_servers.harness.http_headers = { "X-Owner": "owner-secret" };
  changed.mcp_servers.harness.tools.board_list = { approval_mode: "approve" };

  const error = refusal(changed);

  assert.ok(error instanceof RolePolicyMismatch);
  assert.equal(error.message, "Effective role policy differs; no model turn started");
  assert.deepEqual([...error.settings].sort(), ["mcp_servers.harness.http_headers", "mcp_servers.harness.tools.board_list.approval_mode", "sandbox_mode"]);
  assert.doesNotMatch(JSON.stringify({ ...error, message: error.message }), /owner-secret|workspace-write/);
});
