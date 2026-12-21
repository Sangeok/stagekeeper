import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { roleBridge, rolePermissions } from "./codex-thread.mjs";
import { McpDomainError } from "./mcp-client.mjs";
import { createRoleFiles } from "./role-files.mjs";
import { pipelineDiagnostics } from "../../scripts/rehearsals/rehearse-codex-macos.mjs";

const ITEM = "PRIVATE_ITEM_CANARY";
const PROJECT = "PRIVATE_PROJECT_CANARY";
const CONTENT = "PRIVATE_FILE_BODY_CANARY";
const DEV = "app-dev";
const QA = "qa-verifier";
const IMPL = "impl-verifier";
const SCOUT = "feature-scout";
const REPORT_ROLES = [[DEV, "implement"], [IMPL, "impl-verify"], [QA, "qa"]];
const SCOUT_LOG = "docs/agents/feature-scout/scouting-log.md";
const roleRunId = "PRIVATE_ROLE_RUN_CANARY";
const entryFor = slotId => ({ runId: "PRIVATE_PIPELINE_CANARY", entryId: "PRIVATE_ENTRY_CANARY", slotId });
const reportPath = (agent, key = ITEM) => `docs/agents/${agent}/${key}.md`;
const fileReads = events => events.filter(event => event.event === "file-read-diagnostic");
const toolFailures = events => events.filter(event => event.event === "role-tool-failed");
function value(response) {
  assert.equal(response.error, undefined);
  return JSON.parse(response.result.content[0].text);
}

async function fixture(t, { agent = QA, slot = "qa", step = "report", keyed = true, dispatch: override, configure, permission } = {}) {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "PRIVATE_ROLE_FILE_CANARY-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "--quiet", root], { windowsHide: true });
  const scratch = path.join(root, "scratch"), absolute = relative => path.join(root, relative);
  const target = absolute(agent === SCOUT ? SCOUT_LOG : reportPath(agent));
  const config = { project: { slug: PROJECT }, qa: { scenariosPath: "docs/qa/PRIVATE_SCENARIO_CANARY.md" }, workspaces: [{ agent: DEV, path: "src" }] };
  const dispatch = { agent, key: slot === "head" ? undefined : ITEM, agentKey: keyed ? ITEM : undefined, project: PROJECT,
    entry: entryFor(slot === "head" ? SCOUT : slot), ...override };
  configure?.(config, dispatch);
  const input = { config, binding: { root }, client: dispatch.roleClient ?? "codex" };
  const policy = rolePermissions(input, agent, dispatch.key, scratch);
  if (permission) policy[target] = permission;
  const native = createRoleFiles(policy, agent);
  const events = [], remote = [];
  const state = { step, revision: 0, lifecycle: "active", result: {}, assertOwned: () => {}, afterFile: () => {} };
  const bridge = await roleBridge(input, {}, "PRIVATE_SESSION_CANARY", dispatch, {
    listTools: async () => (ROLE_TOOLS[agent] ?? ROLE_TOOLS.dev).map(name => ({ name })),
    callTool: async (_input, name, args) => {
      remote.push([name, args]);
      if (state.refuse) throw new McpDomainError({ error: "Current stage moved" });
      if (args.outcome) state.revision++;
      return { done: false, step: state.step, receipt: { runId: roleRunId, revision: state.revision, stepId: state.step },
        entry: dispatch.entry, execution: dispatch.execution, agentRunId: roleRunId, ...state.result };
    },
    checkSession: async () => {
      state.assertOwned();
      return { event: "owned", lifecycle: state.lifecycle, client: "codex" };
    },
    roleFilePermission: native.permission,
    scratch,
    record: event => events.push(event),
  }, {
    tools: native.tools,
    call: (name, args) => {
      try { return native.call(name, args); }
      finally { state.afterFile(name); }
    },
    close: native.close,
  });
  t.after(() => bridge.close());
  const call = (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: "PRIVATE_REQUEST_CANARY",
    method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
  return { absolute, target, events, remote, state, bridge, call,
    read: (file = target, page) => call("role_file_read", { path: file, ...page }),
    write: (expectedHash, content = CONTENT) => call("role_file_write", { path: target, content, expectedHash }) };
}

const absence = file => ({ path: file, exists: false, hash: null, text: "", startLine: 1, totalLines: 0, nextLine: null });

it("reports absence for each role's new report, links first creation, and preserves guarded updates", async t => {
  for (const [agent, slot] of REPORT_ROLES) await t.test(agent, async t => {
    const f = await fixture(t, { agent, slot });
    assert.equal(value(await f.call("agent_next", {})).step, "report");
    assert.deepEqual(f.remote[0][1], { agent, key: ITEM, entry: entryFor(slot), client: "codex" });
    assert.deepEqual(value(await f.read()), absence(f.target));
    assert.deepEqual(value(await f.read(f.target, { startLine: 1, maxLines: 1 })), absence(f.target));
    assert.equal(existsSync(path.dirname(f.target)), false);

    const written = value(await f.write(null));
    const read = value(await f.read());
    assert.equal(read.hash, written.hash);
    assert.equal(read.text, CONTENT);
    assert.deepEqual(fileReads(f.events).map(({ outcome, rpcCode }) => [outcome, rpcCode]), [
      ["expected-absence", null], ["expected-absence", null], ["created-after-missing", null],
    ]);
    assert.equal(toolFailures(f.events).length, 0);
    const diagnostics = () => pipelineDiagnostics(f.events.map(event => JSON.stringify(event)).join("\n"), [{ agent, refused: 0 }]);
    assert.equal(diagnostics().reviewRequired, false);
    assert.match(f.bridge.absenceInstructions, /exists:false.*expectedHash:null.*handoff/);
    assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_|[a-f0-9]{64}/);

    assert.equal((await f.write(null, "unguarded")).error.code, -32005);
    assert.equal(readFileSync(f.target, "utf8"), CONTENT);
    assert.equal(value(await f.write(read.hash, "guarded update")).path, f.target);
    assert.equal(readFileSync(f.target, "utf8"), "guarded update");
    unlinkSync(f.target);
    assert.equal((await f.read()).error.code, -32004);
    assert.equal(diagnostics().roleToolFailures, 2);
    assert.equal(diagnostics().reviewRequired, true);
    assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_|[a-f0-9]{64}/);
  });
});

it("keeps an existing report required if it disappears after a successful read", async t => {
  const f = await fixture(t);
  mkdirSync(path.dirname(f.target), { recursive: true });
  writeFileSync(f.target, CONTENT);
  await f.call("agent_next", {});
  assert.equal(value(await f.read()).text, CONTENT);

  unlinkSync(f.target);
  assert.equal((await f.read()).error.code, -32004);
  assert.equal(toolFailures(f.events).length, 1);
  assert.equal(existsSync(f.target), false);
});

it("keeps the previous scouting log optional at start in head and item-tail entries", async t => {
  for (const slot of ["head", "scout", "feature-scout#2"]) await t.test(slot, async t => {
    const f = await fixture(t, { agent: SCOUT, slot, step: "start", keyed: false });
    assert.equal(value(await f.call("agent_next", {})).step, "start");
    assert.equal(f.remote[0][1].key, undefined);
    assert.deepEqual(value(await f.read()), absence(f.target));
    assert.deepEqual(fileReads(f.events).map(({ outcome, rpcCode }) => [outcome, rpcCode]), [["expected-absence", null]]);
    assert.equal(toolFailures(f.events).length, 0);
    assert.match(f.bridge.absenceInstructions, /exists:false.*skip.*no permission to write/);
    assert.equal((await f.write(null)).error.code, -32000);
    assert.equal((await f.read(f.absolute("docs/agents/doc-auditor/audit-log.md"))).error.code, -32004);
    assert.equal(existsSync(path.dirname(f.target)), false);
    assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_|[a-f0-9]{64}/);
  });
});

it("retains ordinary failures for required inputs, other artifacts, aliases and pagination", async t => {
  const f = await fixture(t);
  await f.call("agent_next", {});
  for (const file of [`docs/plans/${ITEM}.md`, reportPath(DEV), reportPath(QA, "OTHER"), reportPath(QA) + ".bak", "docs/qa/PRIVATE_SCENARIO_CANARY.md"]) {
    assert.equal((await f.read(f.absolute(file))).error.code, -32004, file);
  }
  assert.equal((await f.read(f.target, { startLine: 2 })).error.code, -32004);
  assert.equal((await f.read(f.target, { startLine: null })).error.code, -32004);
  assert.equal((await f.read(f.target, { maxLines: null })).error.code, -32004);
  assert.equal((await f.read(f.target, { maxLines: 0 })).error.code, -32602);
  assert.equal((await f.read(reportPath(QA))).error.code, -32000);
  const alias = [path.dirname(f.target), ".", path.basename(f.target)].join(path.sep);
  assert.equal((await f.read(alias)).error.code, process.platform === "win32" ? -32000 : -32004);
  assert.equal(toolFailures(f.events).length, 11);
  assert.equal(existsSync(path.dirname(f.target)), false);

  const directory = path.dirname(f.target), aliasTarget = f.absolute("elsewhere");
  mkdirSync(path.dirname(directory), { recursive: true });
  mkdirSync(aliasTarget);
  symlinkSync(aliasTarget, directory, "junction");
  assert.equal((await f.read()).error.code, -32000);
  assert.equal(existsSync(path.join(aliasTarget, path.basename(f.target))), false);
});

it("leaves a report or scouting log required when the configured scenarios or approved plan use that path", async t => {
  const cases = [
    ["QA scenario is the report", { configure: config => { config.qa.scenariosPath = reportPath(QA); } }],
    ["scenario is the scout log", { agent: SCOUT, slot: "scout", step: "start", keyed: false, configure: config => { config.qa.scenariosPath = SCOUT_LOG; } }],
    ["plan is the report", { configure: (_config, dispatch) => { dispatch.planPath = reportPath(QA); } }],
    ["workspace knowledge is the report", { agent: DEV, slot: "implement", configure: config => { config.workspaces[0].knowledge = reportPath(DEV); } }],
  ];
  for (const [label, options] of cases) await t.test(label, async t => {
    const f = await fixture(t, options);
    await f.call("agent_next", {});
    assert.equal((await f.read()).error.code, -32004);
    assert.equal(existsSync(f.target), false);
  });
});

it("preserves a configured scenario whose path differs only by case", async t => {
  const f = await fixture(t, { configure: config => { config.qa.scenariosPath = reportPath(QA).toLowerCase(); } });
  await f.call("agent_next", {});
  assert.equal((await f.read()).error.code, -32004);
});

it("requires the assigned role, its writing step and effective write permission", async t => {
  const cases = [
    ["unconfigured developer", { agent: "dev", slot: "implement", permission: "write" }],
    ["developer at planning slot", { agent: DEV, slot: "plan" }],
    ["developer at planning step", { agent: DEV, slot: "implement", step: "plan" }],
    ["implementation verifier at verification step", { agent: IMPL, slot: "impl-verify", step: "verify" }],
    ["implementation verifier at QA slot", { agent: IMPL, slot: "qa" }],
    ["QA at start", { step: "start" }],
    ["QA at verification", { step: "verify" }],
    ["QA at failure report", { step: "failed-report" }],
    ["QA at blocked report", { step: "blocked-report" }],
    ["QA read-only report", { permission: "read" }],
    ["QA mismatched key", { dispatch: { agentKey: "OTHER" } }],
    ["unbound legacy item run", { dispatch: { entry: undefined } }],
    ["handoff continuation", { dispatch: { commitHandoff: { path: reportPath(QA) }, agentRunId: roleRunId } }],
    ["Claude role", { dispatch: { roleClient: "claude" } }],
    ["scout after start", { agent: SCOUT, slot: "scout", step: "report", keyed: false }],
    ["unbound scout", { agent: SCOUT, slot: "head", step: "start", keyed: false, dispatch: { entry: undefined } }],
    ["scout at unrelated slot", { agent: SCOUT, slot: "doc-audit", step: "start", keyed: false }],
    ["work discoverer", { agent: "work-discoverer", slot: "discover-work", step: "start", keyed: false }],
    ["document auditor", { agent: "doc-auditor", slot: "doc-audit", step: "start", keyed: false, configure: (_config, dispatch) => { dispatch.key = undefined; } }],
  ];
  for (const [label, options] of cases) await t.test(label, async t => {
    const f = await fixture(t, options);
    assert.equal((await f.call("agent_next", {})).error, undefined);
    const target = options.agent === "doc-auditor" ? f.absolute("docs/agents/doc-auditor/audit-log.md")
      : options.agent === "work-discoverer" ? f.absolute(SCOUT_LOG) : f.target;
    assert.equal((await f.read(target)).error.code, -32004);
    assert.equal(existsSync(target), false);
    assert.equal(toolFailures(f.events).length, 1);
    if (label === "handoff continuation" || label === "Claude role") assert.equal(f.bridge.absenceInstructions, "");
  });
  const denied = await fixture(t, { permission: "deny" });
  await denied.call("agent_next", {});
  assert.equal((await denied.read()).error.code, -32000);
  assert.equal((await denied.write(null)).error.code, -32000);
  assert.equal(existsSync(denied.target), false);
});

it("accepts a legacy report only with the exact explicit server execution binding", async t => {
  const execution = { kind: "legacy", runId: "PRIVATE_PIPELINE_CANARY", node: "implement" };
  const f = await fixture(t, { agent: DEV, slot: "implement", dispatch: { entry: undefined, execution } });
  await f.call("agent_next", {});
  assert.deepEqual(f.remote[0][1].execution, execution);
  assert.deepEqual(value(await f.read()), absence(f.target));
  f.state.result = { execution: { ...execution, runId: "OTHER" } };
  assert.equal((await f.call("agent_next", {})).error.code, -32000);
  assert.equal((await f.read()).error.code, -32004);
});

it("requires an approved current response and excludes a report after its handoff", async t => {
  const f = await fixture(t);
  assert.equal((await f.read()).error.code, -32000);
  f.state.result = { entry: entryFor("impl-verify") };
  assert.equal((await f.call("agent_next", {})).error.code, -32000);
  assert.equal((await f.read()).error.code, -32000);

  f.state.result = {};
  const approved = value(await f.call("agent_next", {}));
  assert.deepEqual(value(await f.read()), absence(f.target));
  f.state.refuse = true;
  assert.equal((await f.call("agent_next", {})).result.isError, true);
  assert.equal((await f.read()).error.code, -32004);
  f.state.refuse = false;
  assert.equal(value(await f.call("agent_next", { outcome: "handoff", receipt: approved.receipt, note: reportPath(QA) })).receipt.revision, 1);
  assert.equal((await f.read()).error.code, -32004);
  await f.call("agent_next", {});
  assert.equal((await f.read()).error.code, -32004);
  assert.equal(existsSync(f.target), false);
});

it("checks for abort and ownership loss after the file operation before returning absence", async t => {
  for (const reason of ["ownership ended", "bridge stopped", "bridge stopped during ownership recheck"]) await t.test(reason, async t => {
    const f = await fixture(t);
    await f.call("agent_next", {});
    f.state.afterFile = () => {
      if (reason === "ownership ended") f.state.lifecycle = "stopping";
      else if (reason === "bridge stopped") f.bridge.abort();
      else f.state.assertOwned = () => f.bridge.abort();
    };
    assert.equal((await f.read()).error.code, -32000);
    assert.deepEqual(fileReads(f.events).map(({ outcome, rpcCode }) => [outcome, rpcCode]), [["failed", -32000]]);
    assert.equal(existsSync(f.target), false);
  });
});
