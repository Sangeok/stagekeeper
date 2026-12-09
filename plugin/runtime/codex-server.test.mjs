import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { APPROVAL_SERVER, RolePolicyMismatch, assertRolePolicy, childEnvironment, inheritedPolicyOverrides, neutralHeadersHelper, roleCommandPath, storedConnectionHeadersHelper } from "./codex-server.mjs";
import { storeConnection } from "./device-store.mjs";

const url = "http://127.0.0.1:1/capability", filesystem = { ":root": "deny", [process.cwd()]: "read" }, tools = ROLE_TOOLS.dev;
const registered = { mcp_servers: {
  harness: { url: "https://stagekeeper.test/api/mcp", http_headers_helper: storedConnectionHeadersHelper("https://stagekeeper.test") },
  [APPROVAL_SERVER]: { url: "https://stagekeeper.test/api/mcp/owner", http_headers_helper: storedConnectionHeadersHelper("https://stagekeeper.test"), default_tools_approval_mode: "prompt" },
} };
const TOKEN = "hu_" + "b".repeat(43);
const roleEffective = () => ({
  agents: { enabled: false }, approval_policy: "never", default_permissions: "harness-role", web_search: "disabled", project_doc_max_bytes: 0,
  features: { multi_agent: false, apps: false, hooks: false, memories: false, goals: false, view_image: false, request_permissions_tool: false, code_mode: { enabled: false }, shell_tool: true, unified_exec: false },
  mcp_servers: {
    [APPROVAL_SERVER]: { ...registered.mcp_servers[APPROVAL_SERVER], enabled: false },
    harness: { enabled: true, url, enabled_tools: tools, default_tools_approval_mode: "prompt", tools: Object.fromEntries(tools.map(name => [name, { approval_mode: "approve" }])), bearer_token_env_var: "HARNESS_ROLE_CAPABILITY", http_headers_helper: neutralHeadersHelper() },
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
  assert.equal(childEnvironment({ PATH: "/bin", HARNESS_TOKEN: "hu_secret" }).HARNESS_TOKEN, undefined) ;
  assert.doesNotThrow(() => assertRolePolicy(roleEffective(), filesystem, url, "dev"));
  const enabled = roleEffective();
  enabled.mcp_servers[APPROVAL_SERVER].enabled = true;
  assert.deepEqual(refusal(enabled).settings, [`mcp_servers.${APPROVAL_SERVER}.enabled`]);
});

it("replaces the owner's stored-connection helper with one that sends no header in every managed Codex process", () => {
  const servers = inheritedPolicyOverrides(registered, url, tools).find(value => value.startsWith("mcp_servers="));

  assert.ok(servers.includes(`,http_headers_helper=${JSON.stringify(neutralHeadersHelper())}`), servers);
  assert.doesNotMatch(servers, /stagekeeper\/env|HARNESS_TOKEN|HARNESS_SERVER/);
  const merged = roleEffective();
  merged.mcp_servers.harness.http_headers_helper = registered.mcp_servers.harness.http_headers_helper;
  assert.deepEqual(refusal(merged).settings, ["mcp_servers.harness.http_headers_helper"]);
  const missing = roleEffective();
  delete missing.mcp_servers.harness.http_headers_helper;
  assert.deepEqual(refusal(missing).settings, ["mcp_servers.harness.http_headers_helper"]);
});

it("sends the device-stored token only to the server it was stored for", { skip: process.platform === "win32" }, async t => {
  const home = mkdtempSync(path.join(realpathSync(tmpdir()), "codex-helper-test-"));
  t.after(() => rm(home, { recursive: true }));
  const run = (helper, environment = {}) => JSON.parse(execFileSync("sh", ["-c", helper], { env: { HOME: home, PATH: process.env.PATH, ...environment }, encoding: "utf8" }));
  const stored = storedConnectionHeadersHelper("https://stagekeeper.test", "darwin");

  assert.deepEqual(run(stored, { HARNESS_TOKEN: TOKEN, HARNESS_SERVER: "https://stagekeeper.test" }), {});
  storeConnection({ token: TOKEN, server: "https://stagekeeper.test" }, { platform: "darwin", home, shell: "/bin/zsh" });

  assert.deepEqual(run(stored), { Authorization: `Bearer ${TOKEN}` });
  assert.deepEqual(run(storedConnectionHeadersHelper("https://other.test", "darwin")), {});
  assert.deepEqual(run(neutralHeadersHelper("darwin")), {});
});

it("reads the Windows user environment only for the stored server", { skip: process.platform !== "win32" }, () => {
  const [launcher, encoded] = storedConnectionHeadersHelper("https://stagekeeper.test", "win32").split(" -EncodedCommand ");
  const script = Buffer.from(encoded, "base64").toString("utf16le");
  assert.equal(script.match(/'User'/g)?.length, 2) ;
  const processScope = `${launcher} -EncodedCommand ${Buffer.from(script.replaceAll("'User'", "'Process'"), "utf16le").toString("base64")}`;
  const run = (helper, environment = {}) => JSON.parse(execFileSync(process.env.ComSpec, ["/Q", "/D", "/C", `"${helper}"`],
    { windowsVerbatimArguments: true, env: { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, ...environment }, encoding: "utf8" }));

  assert.deepEqual(run(processScope, { HARNESS_TOKEN: TOKEN, HARNESS_SERVER: "https://stagekeeper.test" }), { Authorization: `Bearer ${TOKEN}` });
  assert.deepEqual(run(processScope, { HARNESS_TOKEN: TOKEN, HARNESS_SERVER: "https://other.test" }), {});
  assert.deepEqual(run(processScope), {});
  assert.deepEqual(run(neutralHeadersHelper("win32")), {});
});

it("refuses to build a helper for a server address that would break its quoting", () => {
  for (const platform of ["darwin", "win32"]) for (const server of ["https://stagekeeper.test'; touch x", "https://stagekeeper.test\"", "stagekeeper.test"]) {
    assert.throws(() => storedConnectionHeadersHelper(server, platform), /Invalid Stagekeeper server/);
  }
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
