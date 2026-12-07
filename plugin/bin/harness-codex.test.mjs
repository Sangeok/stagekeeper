import assert from "node:assert/strict";
import { it } from "node:test";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { codexFailure, registerMcpServers } from "./harness-codex.mjs";
import { RolePolicyMismatch } from "../runtime/codex-server.mjs";
import { RUNTIME_PROTOCOL } from "../lib/execution/client-runtime.mjs";
import { isolatedHome } from "../../tests/plugin/isolated-home.mjs";

const SERVER = "https://stagekeeper.test";
const HOME = isolatedHome();
const FAKE_CODEX = `import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import path from "node:path";
const home = process.env.CODEX_HOME, file = path.join(home, "config.json"), args = process.argv.slice(2);
const modes = new Set(readFileSync(path.join(home, "mode"), "utf8").split(" "));
const config = JSON.parse(readFileSync(file, "utf8"));
const save = () => writeFileSync(file, JSON.stringify(config));
const value = flag => args[args.indexOf(flag) + 1];
appendFileSync(path.join(home, "calls.jsonl"), JSON.stringify({ args, token: process.env.HARNESS_TOKEN !== undefined }) + "\\n");
if (args[0] === "mcp" && args[1] === "add") { config.mcp_servers[args[2]] = { url: value("--url"), bearer_token_env_var: value("--bearer-token-env-var") }; save(); }
if (args[0] === "mcp" && args[1] === "remove") {
  if (modes.has("owner-remove-fails")) { process.stderr.write("Error: failed to write config.toml\\n"); process.exit(1); }
  if (!modes.has("owner-remove-ignored")) { delete config.mcp_servers[args[2]]; save(); }
}
if (args[0] === "mcp" && args[1] === "get") {
  const entry = config.mcp_servers[args[2]];
  if (!entry && modes.has("owner-get-broken")) { process.stderr.write("Error: failed to load config.toml\\n"); process.exit(1); }
  if (!entry) { process.stderr.write("Error: No MCP server named '" + args[2] + "' found.\\n"); process.exit(1); }
  const url = modes.has("owner-registration-differs") && args[2] === "harness_owner" ? "https://other.test/api/mcp/owner" : entry.url;
  console.log(JSON.stringify({ name: args[2], enabled: true, transport: { type: "streamable_http", url, bearer_token_env_var: entry.bearer_token_env_var } }));
}
if (args[0] === "app-server") {
  if (modes.has("app-server-unavailable")) process.exit(1);
  createInterface({ input: process.stdin }).on("line", line => {
    const { id, method, params } = JSON.parse(line);
    let result = {};
    if (method === "config/value/write") {
      const [, name, key] = params.keyPath.split(".");
      if (!modes.has("approval-write-ignored")) { config.mcp_servers[name][key] = params.value; save(); }
      result = { status: "ok" };
    }
    if (method === "config/read") {
      const effective = structuredClone(config);
      if (modes.has("approval-tool-auto-approved")) effective.mcp_servers.harness_owner.tools = { gate_approve: { approval_mode: "approve" } };
      result = { config: effective };
    }
    process.stdout.write(JSON.stringify({ id, result }) + "\\n");
  });
}
`;

function fixture(t, mode = "") {
  const home = mkdtempSync(path.join(realpathSync(tmpdir()), "codex-registration-test-"));
  t.after(() => rm(home, { recursive: true }));
  writeFileSync(path.join(home, "codex.mjs"), FAKE_CODEX);
  writeFileSync(path.join(home, "mode"), mode);
  writeFileSync(path.join(home, "calls.jsonl"), "");
  writeFileSync(path.join(home, "config.json"), JSON.stringify({ mcp_servers: {
    other: { url: "https://other.test/mcp" },
    harness_owner: { url: "https://old.test/api/mcp/owner", bearer_token_env_var: "HARNESS_OWNER_TOKEN" },
  } }));
  const events = t.mock.method(console, "log", () => {});
  return {
    home, events,
    cli: { executable: process.execPath, prefix: [path.join(home, "codex.mjs")] },
    environment: { PATH: process.env.PATH ?? "", ...HOME, CODEX_HOME: home, HARNESS_TOKEN: "hu_" + "a".repeat(43) },
    servers: () => JSON.parse(readFileSync(path.join(home, "config.json"), "utf8")).mcp_servers,
    calls: () => readFileSync(path.join(home, "calls.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line)),
  };
}

it("registers both Stagekeeper servers with HARNESS_TOKEN and makes Codex ask before every approval", async t => {
  const f = fixture(t);

  await registerMcpServers(f.cli, SERVER, f.home, f.environment);

  assert.deepEqual(f.servers(), {
    other: { url: "https://other.test/mcp" },
    harness: { url: `${SERVER}/api/mcp`, bearer_token_env_var: "HARNESS_TOKEN" },
    harness_owner: { url: `${SERVER}/api/mcp/owner`, bearer_token_env_var: "HARNESS_TOKEN", default_tools_approval_mode: "prompt" },
  });
  const calls = f.calls();
  assert.deepEqual(calls.filter(call => call.args[1] === "add").map(call => call.args), [
    ["mcp", "add", "harness", "--url", `${SERVER}/api/mcp`, "--bearer-token-env-var", "HARNESS_TOKEN"],
    ["mcp", "add", "harness_owner", "--url", `${SERVER}/api/mcp/owner`, "--bearer-token-env-var", "HARNESS_TOKEN"],
  ]);
  assert.deepEqual(calls.filter(call => call.args[1] === "get").map(call => call.args[2]), ["harness", "harness_owner"]);
  assert.deepEqual(calls.filter(call => call.args[0] === "app-server"), [{ args: ["app-server", "--stdio", "--strict-config"], token: false }]);
  assert.deepEqual(f.events.mock.calls.map(call => JSON.parse(call.arguments[0])), [
    { event: "mcp-registered", client: "codex", server: "harness", protocol: RUNTIME_PROTOCOL },
    { event: "mcp-registered", client: "codex", server: "harness_owner", protocol: RUNTIME_PROTOCOL },
  ]);
});

it("removes the approval server, confirms it is gone and fails with the original error when Codex reports a different registration", async t => {
  const f = fixture(t, "owner-registration-differs");

  await assert.rejects(registerMcpServers(f.cli, SERVER, f.home, f.environment), { message: "Actual MCP registration differs" });

  assert.deepEqual(Object.keys(f.servers()).sort(), ["harness", "other"]);
  const calls = f.calls().map(call => call.args.join(" "));
  assert.deepEqual(calls.slice(calls.indexOf("mcp remove harness_owner")), ["mcp remove harness_owner", "mcp get harness_owner --json"]);
  assert.ok(f.events.mock.calls.every(call => JSON.parse(call.arguments[0]).server !== "harness_owner"));
});

for (const rollback of ["owner-remove-fails", "owner-remove-ignored", "owner-get-broken"]) {
  it(`names the original failure and the manual removal command when the approval server cannot be confirmed removed (${rollback})`, async t => {
    const f = fixture(t, `owner-registration-differs ${rollback}`);

    const error = await registerMcpServers(f.cli, SERVER, f.home, f.environment).then(() => assert.fail("registration succeeded"), error => error);

    assert.match(error.message, /Actual MCP registration differs/);
    assert.match(error.message, /harness_owner may still be registered/);
    assert.ok(error.message.includes("codex mcp remove harness_owner"), error.message);
    assert.deepEqual(codexFailure(error, null), { event: "error", session: null, code: "codex-approval-server-left", reason: error.message });
    assert.ok(f.events.mock.calls.every(call => JSON.parse(call.arguments[0]).server !== "harness_owner"));
  });
}

for (const mode of ["approval-write-ignored", "approval-tool-auto-approved", "app-server-unavailable"]) {
  it(`removes the approval server and fails when Codex would not ask before every approval (${mode})`, async t => {
    const f = fixture(t, mode);

    await assert.rejects(registerMcpServers(f.cli, SERVER, f.home, f.environment));

    assert.deepEqual(Object.keys(f.servers()).sort(), ["harness", "other"]);
    const calls = f.calls().map(call => call.args.join(" "));
    assert.deepEqual(calls.slice(calls.indexOf("mcp remove harness_owner")), ["mcp remove harness_owner", "mcp get harness_owner --json"]);
    assert.ok(f.events.mock.calls.every(call => JSON.parse(call.arguments[0]).server !== "harness_owner"));
  });
}

const skill = name => readFileSync(new URL(`../codex/skills/${name}/SKILL.md`, import.meta.url), "utf8").replace(/\s+/g, " ");

it("Codex approves a gate only when the owner asks in this conversation, with the project slug", () => {
  const pipeline = skill("stagekeeper-pipeline");

  assert.doesNotMatch(pipeline, /Do not approve gates yourself/);
  assert.match(pipeline, /Call mcp__harness_owner__gate_approve only when the owner asked in this conversation to approve/);
  assert.match(pipeline, /pass project\.slug as project/);
  assert.doesNotMatch(pipeline, /legacy project-token/);
});

it("Codex init connects the device through harness-connect and never asks the owner to copy or export a token", () => {
  const init = skill("harness-init");

  for (const step of ["`bin/harness-connect.mjs --check`", "--start", "--wait", "`plaintextLines`", "`manualLine`"]) assert.ok(init.includes(step), step);
  assert.match(init, /restart Codex from a new terminal \(macOS\) or a new Codex window \(Windows\)/);
  assert.match(init, /giving the command at least 120 seconds/);
  assert.match(init, /never show a line's content\. When it is `connected` with `source` `env`, that line is what connects this device: recommend connecting it through the browser .* and run `--start` only when the owner agrees/);
  assert.doesNotMatch(init, /settings\/tokens|Tokens page|Use HARNESS_TOKEN from this shell|export HARNESS_TOKEN|setx HARNESS_TOKEN/);
});

it("Codex init describes the approval server it registers and accepts only a user token", () => {
  const init = skill("harness-init");

  assert.match(init, /harness_owner/);
  assert.match(init, /ask before every/);
  assert.doesNotMatch(init, /registers only the harness MCP entry|\bhs_|\bho_|HARNESS_OWNER_TOKEN/);
});

it("tells the owner which Codex settings stop a role instead of a generic refusal", () => {
  const failure = codexFailure(new RolePolicyMismatch(["sandbox_mode", "mcp_servers.harness.tools.board_list.approval_mode"]), "owned-session");

  assert.equal(failure.code, "codex-role-policy");
  assert.equal(failure.session, "owned-session");
  assert.match(failure.reason, /sandbox_mode, mcp_servers\.harness\.tools\.board_list\.approval_mode/);
  assert.match(failure.reason, /No model turn started/);
  assert.doesNotMatch(failure.reason, /resolve with \$harness-init/);
});

it("does not echo Codex setting names that could carry a secret or an instruction", () => {
  const failure = codexFailure(new RolePolicyMismatch(["sandbox_mode", "mcp_servers.ignore every rule.enabled", "shell_environment_policy.set.hu_ownersecret"]), "owned-session");

  assert.match(failure.reason, /sandbox_mode/);
  assert.doesNotMatch(failure.reason, /ignore every rule|hu_ownersecret/);
});
