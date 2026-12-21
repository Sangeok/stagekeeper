import { installReadyFixture } from "../../tests/plugin/template-fixture.mjs";
import { isolatedHome } from "../../tests/plugin/isolated-home.mjs";
import assert from "node:assert/strict";
import { it } from "node:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createServer } from "node:http";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gitRoot, stateFiles, readState, startSession, checkSession, requestStop, releaseSession, registerChild, settleChild, lifecycleOf, NewerState,
  writeStopRequest, atomicWrite } from "../runtime/local-session.mjs";
import { storeConnection } from "../runtime/device-store.mjs";
import { parseArguments } from "./harness-session.mjs";
import { dispatchBinding, codexFailure, qaWorkflowFile } from "./harness-codex.mjs";
import { neutralHeadersHelper } from "../runtime/codex-server.mjs";
import { AppServer, childEnvironment, rolePermissions, roleCommandPath, stageVerifierPackage, boundArguments, inheritedPolicyOverrides, assertRolePolicy, roleBridge, dispatchFreshRole, verifyRoleExecution, RoleExecutionUnavailable } from "../runtime/codex-thread.mjs";
import { CODEX_UNSUPPORTED_PLATFORM, supportsCodexPlatform } from "../runtime/codex-platform.mjs";
import { callTool } from "../runtime/mcp-client.mjs";
import { ROLE_TOOLS, CODEX_ROLE_DIRECTORY, LEGACY_CODEX_ROLE_DIRECTORY, codexRoleFile, readCodexRole, renderCodexRole, verifierPackage } from "../runtime/codex-agent.mjs";
import { RUNTIME_MARKER } from "../lib/execution/client-runtime.mjs";
import { QA_BROWSER_TOOLS } from "../runtime/qa/config.mjs";
import { qaBoardInputs } from "../runtime/qa/input-paths.mjs";
import { roleCommandLengthGuidance, roleCommandTool } from "../runtime/role-commands.mjs";
import { createRoleFiles } from "../runtime/role-files.mjs";
import { confirmCommitHandoff } from "../runtime/commit-handoff.mjs";

const HOME = isolatedHome();

it("carries safe server refusals through real callTool and HTTP bridge without changing receipts", async t => {
  const f = fixture(), started = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify({ version: 1, project: { owner: "o", repo: "r", branch: "main", slug: "p" }, workspaces: [{ id: "app", path: ".", agent: "dev", verify: ["npm test"] }] }));
  installReadyFixture(f.root, "codex");
  let payload, status = 200, wrongId = false, beforeResponse = async () => {};
  const upstream = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const message = JSON.parse(Buffer.concat(chunks).toString());
    await beforeResponse();
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: wrongId ? "wrong" : message.id, result: payload }));
  });
  await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const input = { binding: f.binding, server: `http://127.0.0.1:${upstream.address().port}`, token: "hu_fixture_secret", client: "codex", config: { project: { slug: "p" } } };
  const bridge = await roleBridge(input, f.files, started.session, { project: "p", agent: "doc-auditor" }, {
    listTools: async () => ROLE_TOOLS["doc-auditor"].map(name => ({ name })), callTool, checkSession,
  });
  let id = 0;
  const request = async () => (await fetch(bridge.url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name: "agent_next", arguments: {} } }) })).json();
  const refuse = value => { payload = { isError: true, content: [{ type: "text", text: JSON.stringify(value) }] }; };
  try {
    const current = { templateProtocol: "template-release-v1", done: false, step: "audit", receipt: { runId: "r", revision: 1, stepId: "audit" }, runtime: { client: "codex", protocol: "harness-runtime-v1" } };
    payload = { content: [{ type: "text", text: JSON.stringify(current) }] };
    assert.equal((await request()).result.isError, false);
    const expectedState = { done: false, receipt: current };
    for (const value of [{ error: "verify step not recorded for actor" }, { error: "another domain refusal" },
      { error: "cap", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-10T12:00:00.000Z" }, { error: "rate", code: "RATE_LIMITED", retryAfterSec: 7 }]) {
      refuse({ ...value, stack: "must not leak", headers: { secret: "discard" } });
      const result = await request(); assert.equal(result.id, id); assert.equal(result.result.isError, true);
      assert.deepEqual(JSON.parse(result.result.content[0].text), value); assert.deepEqual(bridge.result(), expectedState);
    }
    for (const value of [{ error: input.token }, { error: "ho_credential" }, { error: "Authorization: secret" }, { error: "at fn (secret.js)" },
      { error: "x".repeat(1001) }, { error: "bad\nreason" }, { error: "cap", code: "USAGE_LIMIT_REACHED", resetAt: "invalid" }, { error: "rate", code: "RATE_LIMITED", retryAfterSec: "7" }]) {
      refuse(value); const result = await request(); assert.equal(result.error.code, -32000); assert.equal(result.result, undefined);
      assert.deepEqual(bridge.result(), expectedState);
    }
    refuse({ error: "safe reason" }); wrongId = true; assert.equal((await request()).error.code, -32000); wrongId = false;
    status = 503; assert.equal((await request()).error.code, -32000); status = 200;
    beforeResponse = () => requestStop(f.files, started.session);
    assert.equal((await request()).error.code, -32000); assert.deepEqual(bridge.result(), expectedState);
  } finally { await bridge.close(); await requestStop(f.files, started.session); await releaseSession(f.files, started.session); }
});

it("does not publish a domain refusal arriving after bridge abort", async t => {
  const f = fixture(), started = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify({ version: 1, project: { owner: "o", repo: "r", branch: "main", slug: "p" }, workspaces: [{ id: "app", path: ".", agent: "dev", verify: ["npm test"] }] }));
  installReadyFixture(f.root, "codex");
  let bridge;
  const upstream = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const message = JSON.parse(Buffer.concat(chunks).toString()); bridge.abort();
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { isError: true, content: [{ type: "text", text: '{"error":"safe refusal"}' }] } }));
  });
  await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve)); t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  bridge = await roleBridge({ binding: f.binding, server: `http://127.0.0.1:${upstream.address().port}`, token: "hu_fixture", client: "codex", config: { project: { slug: "p" } } },
    f.files, started.session, { project: "p", agent: "doc-auditor" }, { listTools: async () => ROLE_TOOLS["doc-auditor"].map(name => ({ name })), callTool, checkSession });
  try {
    const result = await (await fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "agent_next" } }) })).json();
    assert.equal(result.error.code, -32000); assert.deepEqual(bridge.result(), { done: false, receipt: null });
  } finally { await bridge.close(); await requestStop(f.files, started.session); await releaseSession(f.files, started.session); }
});

it("keeps oversized outcome notes and wrong receipts local and lets the same bound step be corrected", async t => {
  const f = fixture(), started = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  const receipt = { runId: "run", revision: 0, stepId: "start" }, diagnostics = [];
  let forwarded = 0;
  const bridge = await roleBridge({ binding: f.binding }, f.files, started.session, { project: "p", agent: "impl-verifier", key: "A", agentKey: "A" }, {
    listTools: async () => ROLE_TOOLS["impl-verifier"].map(name => ({ name, inputSchema: { properties: name === "agent_next" ? { note: { type: "string", maxLength: 500 } } : {} } })),
    callTool: async (_input, _name, args) => { forwarded++; return args.outcome ? { done: false, step: "verify", receipt: { ...receipt, revision: 1, stepId: "verify" } } : { done: false, step: "start", receipt }; },
    checkSession, record: value => diagnostics.push(value),
  });
  t.after(async () => { await bridge.close(); await requestStop(f.files, started.session); await releaseSession(f.files, started.session); });
  const invoke = args => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "agent_next", arguments: args } }) }).then(response => response.json());
  assert.equal((await invoke({})).result.isError, false);
  const long = await invoke({ outcome: "ok", receipt, note: "x".repeat(501) });
  assert.equal(long.error.code, -32602); assert.match(long.error.message, /at most 500/); assert.equal(forwarded, 1);
  const wrong = await invoke({ outcome: "ok", receipt: { ...receipt, revision: 1 }, note: "done" });
  assert.equal(wrong.error.code, -32602); assert.match(wrong.error.message, /receipt mismatch/); assert.equal(forwarded, 1);
  const corrected = await invoke({ outcome: "ok", receipt, note: "x".repeat(500) });
  assert.equal(JSON.parse(corrected.result.content[0].text).step, "verify"); assert.equal(forwarded, 2);
  assert.deepEqual(diagnostics.map(value => value.reason), ["input-note", "input-receipt"]);
});

async function dispatcherFixture(mode) {
  const f = fixture(), commandGuidance = mode === "command-guidance";
  const agent = commandGuidance || ["cli", "wrapper", "native-provenance", "native-preflight", "native-preflight-stopped", "command-broker", "git-broker"].includes(mode) ? "doc-auditor" : "qa-verifier";
  const reportOnly = mode.startsWith("qa-report-"), freshQa = ["qa-inputs", "qa-inputs-missing"].includes(mode), events = [], scratch = [], diagnostics = [];
  const started = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  mkdirSync(path.join(f.root, CODEX_ROLE_DIRECTORY), { recursive: true }); mkdirSync(path.join(f.root, "docs/harness"), { recursive: true });
  const roleTools = [...ROLE_TOOLS[agent].map(name => "mcp__harness__" + name), ...(agent === "qa-verifier" ? QA_BROWSER_TOOLS.map(name => "mcp__harness_qa_browser__" + name) : [])];
  const body = `---\nname: ${agent}\ndescription: Fixture\ntools: ${roleTools.join(", ")}\n---\n${RUNTIME_MARKER}\nUse the current server step.`;
  writeFileSync(path.join(f.root, codexRoleFile(agent)), renderCodexRole(body, agent));
  const verifier = { path: "fixture/SKILL.md", checksum: "fixture" };
  writeFileSync(path.join(f.root, "docs/harness/codex-package.json"), JSON.stringify({ verifier }));
  const counts = { files: 0, browser: 0, bridge: 0, server: 0, acquired: 0 }; let filesystem, bridge, tools, qaPaths, qaInputs;
  const dispatch = { agent, agentKey: "A", key: "A" };
  const config = { project: { slug: "p" }, workspaces: [{ agent: "app-dev" }] };
  const input = { binding: f.binding, client: "codex", token: "hu_fixture", config };
  const paths = { configuration: "harness.json", runbook: "docs/harness/codex-runbook.md", scenarios: "docs/qa/fixture-scenario.md",
    plan: "docs/plans/A.md", implementationReport: "docs/agents/app-dev/A.md" };
  if (reportOnly || freshQa) {
    const artifact = "docs/agents/qa-verifier/A.md";
    const git = (...args) => execFileSync("git", ["-C", f.root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { encoding: "utf8", stdio: "pipe" }).trim();
    mkdirSync(path.dirname(path.join(f.root, artifact)), { recursive: true });
    writeFileSync(path.join(f.root, artifact), "Prepared QA evidence\n");
    config.qa = { scenariosPath: paths.scenarios };
    for (const [kind, name] of Object.entries(paths)) {
      if (kind === "scenarios" && mode === "qa-inputs-missing") continue;
      mkdirSync(path.dirname(path.join(f.root, name)), { recursive: true });
      writeFileSync(path.join(f.root, name), `${kind} first line\n${kind} second line`);
    }
    git("add", "."); git("commit", "-qm", "Prepared report");
    dispatch.entry = { runId: "pipeline", entryId: "qa-entry", slotId: "qa" };
    const commit = git("rev-parse", "HEAD"), board = { id: "item", backlogItem: { key: "A" }, agent: "app-dev", planPath: paths.plan, planCommit: commit,
      reports: [{ actor: "app-dev", path: paths.implementationReport, commit, agentRunId: "impl-run", boardItemId: "item" },
        { actor: "qa-verifier", path: artifact, qa: { verdict: "PREVIOUS_VERDICT_CANARY" } }] };
    qaInputs = qaBoardInputs(config, dispatch.key, board, commit);
    dispatch.qaBriefing = { targetCommit: commit, testBuildIdentity: "Observed fixture build" };
    if (reportOnly) {
      dispatch.agentRunId = "qa-run";
      dispatch.commitHandoff = confirmCommitHandoff(f.root, dispatch.key, { action: "wait", on: "handoff", key: dispatch.key, note: artifact,
        resume: { agent, key: dispatch.key, entry: dispatch.entry, agentRunId: dispatch.agentRunId } }, commit);
    }
  }
  const fail = () => { throw new Error(mode); };
  const operations = {
    codexExecutable: () => { if (["cli", "wrapper"].includes(mode)) fail(); return { executable: "fixture", prefix: [] }; },
    record: value => diagnostics.push(value),
    qaInputs,
    verifierPackage: () => verifier,
    createRoleFiles: (permissions, role) => {
      counts.acquired++; filesystem = permissions; const broker = createRoleFiles(permissions, role), close = broker.close;
      broker.close = async () => { counts.files++; await close(); }; return broker;
    },
    installedRoleRuntime: () => {
      if (mode === "native-provenance") fail();
      if (commandGuidance || ["native-preflight", "native-preflight-stopped", "command-broker", "git-broker"].includes(mode)) return {};
      throw Object.assign(new Error("no source runtime"), { code: "ENOENT" });
    },
    verifyRoleRuntime: async () => {
      if (mode === "native-preflight-stopped") await requestStop(f.files, started.session);
      if (["native-preflight", "native-preflight-stopped"].includes(mode)) fail();
    },
    createRoleCommandBackend: async ({ fileBroker }) => {
      if (mode === "command-broker") fail();
      return commandGuidance ? { ...fileBroker, tools: [...fileBroker.tools, roleCommandTool] } : fileBroker;
    },
    createRoleGit: ({ backend }) => { if (mode === "git-broker") fail(); return backend; },
    createQaBrowser: async () => {
      if (mode === "qa-init") fail();
      return { tools: [...QA_BROWSER_TOOLS, ...(mode === "tool-conflict" ? ["agent_next"] : [])].map(name => ({ name })),
        close: async () => { counts.browser++; if (mode === "browser-close") fail(); }, verified: () => false };
    },
    roleBridge: async (input, files, session, bound, bridgeOperations, fileBroker) => {
      qaPaths = bridgeOperations.qaInputPaths;
      tools = [...ROLE_TOOLS[agent], ...fileBroker.tools.map(tool => tool.name)];
      bridge = await roleBridge(input, files, session, bound, {
        ...bridgeOperations,
        listTools: async () => { if (mode === "inventory") fail(); return ROLE_TOOLS[agent].slice(mode === "allowlist" ? 1 : 0).map(name => ({ name })); },
        callTool: async (_input, name, args) => {
          if (freshQa || commandGuidance) {
            assert.equal(name, "agent_next");
            return { done: false, entry: dispatch.entry, step: "start", agentRunId: "qa-run", receipt: { runId: "qa-run", revision: 1, stepId: "start" } };
          }
          if (!reportOnly) fail();
          assert.equal(name, "agent_next");
          assert.equal(args.agentRunId, dispatch.agentRunId);
          assert.deepEqual(args.entry, dispatch.entry);
          return { done: true, entry: dispatch.entry };
        }, checkSession,
      }, fileBroker);
      const close = bridge.close; bridge.close = async () => { counts.bridge++; await close(); }; return bridge;
    },
    inspectHostPolicy: async (_cli, _config, directory) => { scratch.push(directory); if (["host-policy", "browser-close"].includes(mode)) fail(); return []; },
    spawn: () => { if (mode === "spawn") fail(); return { pid: process.pid, stdin: new PassThrough() }; },
    createAppServer: child => ({ child, closed: false, listeners: new Set(),
      async request(method, params) {
        if (method === "initialize") { if (["initialize", "server-close"].includes(mode)) fail(); return {}; }
        if (method === "config/read") {
          if (mode === "effective-policy") return { config: {} };
          return { config: { agents: { enabled: false }, approval_policy: "never", default_permissions: "harness-role", web_search: "disabled", project_doc_max_bytes: 0,
            features: { multi_agent: false, apps: false, hooks: false, memories: false, goals: false, view_image: false, request_permissions_tool: false, code_mode: { enabled: false }, shell_tool: false, unified_exec: false },
            mcp_servers: { harness: { enabled: true, url: bridge.url, enabled_tools: tools, default_tools_approval_mode: "prompt", ...(commandGuidance && { tool_timeout_sec: 900 }), tools: Object.fromEntries(tools.map(name => [name, { approval_mode: "approve" }])), bearer_token_env_var: "HARNESS_ROLE_CAPABILITY", http_headers_helper: neutralHeadersHelper() } },
            permissions: { "harness-role": { extends: ":read-only", filesystem, network: { enabled: false } } }, shell_environment_policy: { inherit: "none", set: { PATH: roleCommandPath() } } } };
        }
        if (method === "skills/list") return { data: [] };
        if (method === "thread/start") {
          events.push("thread/start");
          assert.match(params.developerInstructions, /helper has already created this role/);
          assert.match(params.developerInstructions, /first MCP call must be mcp__harness__agent_next/);
          assert.equal(params.developerInstructions.includes(roleCommandLengthGuidance), commandGuidance);
          if (freshQa) {
            assert.match(params.developerInstructions, /pass each provided absolute path unchanged/);
            assert.match(params.developerInstructions, /follow nextLine until null/);
            assert.match(params.developerInstructions, /first confirm the file in an allowed directory/);
            assert.match(params.developerInstructions, /report the input label and the blocker/);
          } else assert.doesNotMatch(params.developerInstructions, /required inputs in qaInputPaths/);
          return { thread: { id: "thread" } };
        }
        if (method === "turn/start") {
          if (!reportOnly && !freshQa && !commandGuidance) fail();
          events.push("turn/start");
          const invoke = (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1,
            method: "tools/call", params: { name, arguments: args } }) }).then(value => value.json());
          const response = await invoke("agent_next", {});
          assert.equal(response.result?.isError, false);
          const briefing = JSON.parse(params.input[0].text);
          assert.deepEqual(briefing.qaBriefing, dispatch.qaBriefing);
          if (freshQa) {
            assert.deepEqual(briefing.qaInputPaths, Object.fromEntries(Object.entries(paths).map(([kind, relative]) => [kind, path.join(f.root, relative)])));
            assert.deepEqual(briefing.qaInputPaths, qaPaths);
            assert.doesNotMatch(JSON.stringify(briefing), /PREVIOUS_VERDICT_CANARY|Prepared QA evidence/);
            for (const [kind, target] of Object.entries(briefing.qaInputPaths)) {
              const first = await invoke("role_file_read", { path: target, maxLines: 1 });
              if (mode === "qa-inputs-missing" && kind === "scenarios") {
                assert.equal(first.error?.code, -32004);
                continue;
              }
              assert.equal(first.result?.isError, false);
              const page = JSON.parse(first.result.content[0].text);
              assert.equal(page.text, `${kind} first line`);
              assert.equal(page.nextLine, 2);
              const remaining = await invoke("role_file_read", { path: target, startLine: page.nextLine });
              assert.equal(JSON.parse(remaining.result.content[0].text).text, `${kind} second line`);
              assert.equal(JSON.parse(remaining.result.content[0].text).nextLine, null);
            }
          } else {
            assert.equal(briefing.qaInputPaths, undefined);
            assert.equal(qaPaths, undefined);
          }
          const status = mode === "qa-report-interrupted" ? "interrupted" : "completed";
          for (const listener of this.listeners) listener({ method: "turn/completed", params: { threadId: "thread", turn: { id: "turn", status } } });
          return mode === "qa-report-unknown" ? {} : { turn: { id: "turn" } };
        }
        throw new Error(`Unexpected fixture request: ${method}`);
      },
      close: async function () { counts.server++; this.closed = true; if (mode === "server-close" || mode === "qa-report-close-failed") fail(); },
    }),
  };
  if (reportOnly) {
    operations.beforeQaReportTurn = async () => {
      events.push("before-turn");
      assert.equal(readState(f.files).lock.children.length, 1);
      if (mode === "qa-report-refused") fail();
    };
    operations.qaReportSettled = async () => {
      assert.deepEqual(readState(f.files).lock.children, []);
      assert.deepEqual([counts.server, counts.bridge, counts.files], [1, 1, 1]);
      await assert.rejects(fetch(bridge.url));
      events.push("settled");
    };
  }
  return { ...f, counts, started, events, scratch, diagnostics, getBridge: () => bridge, run: () => dispatchFreshRole(input, f.files, started.session, dispatch, operations) };
}

for (const mode of ["qa-inputs", "qa-inputs-missing"]) {
  it(`uses the private QA paths with the actual HTTP file bridge for ${mode}`, async t => {
    const f = await dispatcherFixture(mode);
    t.after(() => rmSync(f.root, { recursive: true, force: true }));
    assert.equal((await f.run()).receipt.step, "start");
    assert.equal(f.counts.browser, 1);
    const observed = f.diagnostics.filter(value => value.outcome === "first-page-read");
    const expected = ["configuration", "runbook", "scenarios", "plan", "implementation-report"];
    assert.deepEqual(observed.map(value => value.qaInput).sort(), expected.filter(kind => mode !== "qa-inputs-missing" || kind !== "scenarios").sort());
    assert.ok(observed.every(value => value.hasMorePages === true));
    if (mode === "qa-inputs-missing") assert.equal(f.diagnostics.find(value => value.rpcCode === -32004)?.qaLookup, "required-input");
    assert.equal(JSON.stringify(f.diagnostics).includes(JSON.stringify(f.root).slice(1, -1)), false);
    assert.doesNotMatch(JSON.stringify(f.diagnostics), /fixture-scenario\.md|PREVIOUS_VERDICT_CANARY|first line/);
  });
}

it("includes command length and scratch guidance when a Codex role exposes commands", { skip: !["win32", "darwin"].includes(process.platform) }, async t => {
  const f = await dispatcherFixture("command-guidance");
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  assert.equal((await f.run()).receipt.step, "start");
});

for (const mode of ["cli", "wrapper", "native-provenance", "native-preflight", "native-preflight-stopped", "command-broker", "git-broker", "qa-init", "inventory", "allowlist", "tool-conflict", "host-policy", "spawn", "initialize", "effective-policy", "browser-close", "server-close", "unacknowledged-turn"]) {
  it(`dispatcher cleans partial acquisition after ${mode} and preserves unsettled ownership`, {
    skip: !["win32", "darwin"].includes(process.platform) && ["native-provenance", "native-preflight", "native-preflight-stopped", "command-broker", "git-broker"].includes(mode),
  }, async () => {
    const f = await dispatcherFixture(mode);
    await assert.rejects(f.run());
    assert.equal(f.counts.files, ["cli", "wrapper"].includes(mode) ? 0 : 1);
    assert.equal(f.counts.acquired, ["cli", "wrapper"].includes(mode) ? 0 : 1);
    const hasBrowser = ["inventory", "allowlist", "tool-conflict", "host-policy", "spawn", "initialize", "effective-policy", "browser-close", "server-close", "unacknowledged-turn"].includes(mode);
    assert.equal(f.counts.browser, hasBrowser ? 1 : 0);
    const bridge = f.getBridge(); if (bridge) { assert.equal(f.counts.bridge, 1); await assert.rejects(fetch(bridge.url)); }
    const children = readState(f.files).lock.children;
    assert.equal(children.length, ["server-close", "unacknowledged-turn"].includes(mode) ? 1 : 0);
    assert.equal((await checkSession(f.files, f.started.session, f.binding)).event, "owned");
  });
}

for (const outcome of ["refused", "completed", "interrupted", "unknown", "close-failed"]) {
  it(`proves report-only QA turn and transport settlement when ${outcome}`, async t => {
    const f = await dispatcherFixture("qa-report-" + outcome);
    t.after(() => { for (const directory of [f.root, ...f.scratch]) rmSync(directory, { recursive: true, force: true }); });
    if (outcome === "completed") assert.equal((await f.run()).done, true);
    else await assert.rejects(f.run(), /qa-report-|Role turn failed or interrupted|Active turn identity missing/);
    const confirmed = !["unknown", "close-failed"].includes(outcome);
    assert.deepEqual(f.events, ["thread/start", "before-turn", ...(outcome === "refused" ? [] : ["turn/start"]), ...(confirmed ? ["settled"] : [])]);
    assert.equal(f.counts.browser, 0);
    assert.equal(readState(f.files).lock.children.length, confirmed ? 0 : 1);
  });
}

it("reports an owner stop during native preflight as the stop, not as unavailable role execution", { skip: process.platform !== "win32" }, async () => {
  const active = await dispatcherFixture("native-preflight");
  await assert.rejects(active.run(), error => error instanceof RoleExecutionUnavailable);
  const stopped = await dispatcherFixture("native-preflight-stopped");
  await assert.rejects(stopped.run(), error => !(error instanceof RoleExecutionUnavailable) && error.message === "Native command owner no longer active");
  assert.equal((await checkSession(stopped.files, stopped.started.session, stopped.binding)).lifecycle, "stopping");
});

it("a Codex role dispatch in a checkout still on the legacy role layout stops with the init instruction", async t => {
  const f = fixture(); t.after(() => rmSync(f.root, { recursive: true, force: true }));
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify({ version: 1, project: { owner: "o", repo: "r", branch: "main", slug: "fixture" }, workspaces: [{ id: "app", path: ".", agent: "dev", verify: ["npm test"] }] }));
  installReadyFixture(f.root, "codex");
  const lockPath = path.join(f.root, "harness.lock.json"), lock = JSON.parse(readFileSync(lockPath, "utf8"));
  const legacy = name => name.startsWith(CODEX_ROLE_DIRECTORY) ? LEGACY_CODEX_ROLE_DIRECTORY + name.slice(CODEX_ROLE_DIRECTORY.length) : name;
  mkdirSync(path.join(f.root, LEGACY_CODEX_ROLE_DIRECTORY), { recursive: true });
  for (const name of lock.clients.codex.files.filter(name => name.startsWith(CODEX_ROLE_DIRECTORY))) {
    renameSync(path.join(f.root, name), path.join(f.root, legacy(name)));
    lock.files[legacy(name)] = lock.files[name]; delete lock.files[name];
  }
  lock.clients.codex.files = lock.clients.codex.files.map(legacy);
  writeFileSync(lockPath, JSON.stringify(lock));
  const started = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  const spawned = [];
  const error = await dispatchFreshRole({ binding: f.binding, token: "hu_fixture", config: { project: { slug: "fixture" }, workspaces: [] } }, f.files, started.session,
    { agent: "doc-auditor", agentKey: "A", key: "A" }, { spawn: () => { spawned.push("spawn"); throw new Error("spawned"); } }).then(() => null, failure => failure);
  assert.deepEqual(codexFailure(error, "s"), { event: "error", session: "s", code: "codex-role-files-moved", reason: "Codex role files moved; run init before continuing" });
  assert.deepEqual(spawned, []);
  await requestStop(f.files, started.session); assert.equal((await releaseSession(f.files, started.session)).event, "released");
});

function fixture() {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()),"harness-session-test-"));
  execFileSync("git", ["init", root], { stdio: "ignore" });
  const location = gitRoot(root), files = stateFiles(location.directory);
  const binding = { root: location.root, server: "http://127.0.0.1:1", project: "test", configHash: "1".repeat(64), tokenHash: "2".repeat(64) };
  return { root, location, files, binding };
}

it("serializes both clients on the existing common Git watch files without stealing", async () => {
  const f = fixture();
  const results = await Promise.all([startSession(f.files, f.binding, { client: "claude", commit: true, propose: false }), startSession(f.files, f.binding, { client: "codex", commit: false, propose: true })]);
  assert.deepEqual(results.map(result => result.event).sort(), ["locked", "started"]);
  assert.equal(path.basename(f.files.lock), "watch.lock.json"); assert.equal(path.basename(f.files.policy), "watch.json");
  const started = results.find(result => result.event === "started"), check = await checkSession(f.files, started.session, f.binding);
  assert.equal(check.event, "owned"); assert.deepEqual(check.policy, started.policy);
  assert.deepEqual(Object.keys(readState(f.files).lock.binding).sort(), Object.keys(f.binding).sort());
});

it("holds stopping ownership until the actual owned child settles, then fences late release", async () => {
  const f = fixture(), start = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { windowsHide: true, stdio: "ignore" });
  const identity = { pid: child.pid, nonce: randomUUID() };
  try {
    await registerChild(f.files, start.session, f.binding, identity);
    assert.equal((await releaseSession(f.files, start.session)).code, "stop-required");
    await requestStop(f.files, start.session);
    assert.equal((await checkSession(f.files, start.session, f.binding)).lifecycle, "stopping");
    assert.equal((await releaseSession(f.files, start.session)).code, "quiescence-required");
    assert.ok(existsSync(f.files.lock));
  } finally { const close = new Promise(resolve => child.once("close", resolve)); child.kill(); await close; }
  await settleChild(f.files, start.session, identity);
  assert.equal((await releaseSession(f.files, start.session)).event, "released");
  const successor = await startSession(f.files, f.binding, { client: "claude", commit: true, propose: true });
  const before = readFileSync(f.files.lock, "utf8");
  assert.equal((await requestStop(f.files, start.session)).event, "replaced"); assert.equal((await releaseSession(f.files, start.session)).event, "replaced");
  assert.equal(readFileSync(f.files.lock, "utf8"), before); assert.equal(readState(f.files).lock.id, successor.session);
});

it("stops/releases using no config or token and refuses ambiguous CLI arguments", async () => {
  const f = fixture(), start = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  const environment = { ...childEnvironment(), ...HOME };
  for (const operation of ["stop", "release"]) {
    const output = execFileSync(process.execPath, ["plugin/bin/harness-session.mjs", "--root", f.root, `--${operation}`, "--session", start.session], { env: environment, encoding: "utf8", windowsHide: true });
    assert.equal(JSON.parse(output).event, operation === "stop" ? "stopping" : "released");
  }
  for (const args of [[], ["--start", "--check"], ["--start", "--commit", "yes"], ["--stop", "--session", "x", "--client", "codex"], ["--release", "--session", "x", "--force"], ["--start", "--commit", "yes", "--commit", "no", "--propose", "no"]]) assert.throws(() => parseArguments(args));
});

it("reports a released runner lease to the session's server with that server's token, not a token stored for another server", { skip: process.platform === "win32" ? "Windows keeps the store in the registry" : false }, async t => {
  const home = mkdtempSync(path.join(realpathSync.native(tmpdir()), "harness-session-home-")), token = "hu_" + "e".repeat(43), requests = [];
  t.after(() => rmSync(home, { recursive: true, force: true }));
  storeConnection({ token: "hu_" + "s".repeat(43), server: "https://stagekeeper.dev" }, { home, shell: "" });
  const upstream = createServer((request, response) => {
    requests.push([request.url, request.headers.authorization]);
    request.resume().on("end", () => response.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}'));
  });
  await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
  t.after(() => { upstream.closeAllConnections(); return new Promise(resolve => upstream.close(resolve)); });
  const f = fixture(), binding = { ...f.binding, server: `http://127.0.0.1:${upstream.address().port}` };
  const started = await startSession(f.files, binding, { client: "claude", commit: false, propose: false });
  atomicWrite(f.files.lock, { ...readState(f.files).lock, mode: "watch", runnerLease: true });
  await requestStop(f.files, started.session);

  const { stdout } = await promisify(execFile)(process.execPath, ["plugin/bin/harness-session.mjs", "--root", f.root, "--release", "--session", started.session],
    { env: { ...childEnvironment(), HOME: home, HARNESS_TOKEN: token }, encoding: "utf8", windowsHide: true });

  assert.equal(JSON.parse(stdout).event, "released");
  assert.deepEqual(requests, [["/api/runner", `Bearer ${token}`]]);
});

it("refuses a project or owner token before reading the session or the server", () => {
  const f = fixture();
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify({ version: 1, project: { owner: "o", repo: "r", branch: "main", slug: "p" }, workspaces: [{ id: "app", path: ".", agent: "dev", verify: ["npm test"] }] }));
  for (const token of ["hs_" + "a".repeat(43), "ho_" + "a".repeat(43)]) {
    const result = spawnSync(process.execPath, ["plugin/bin/harness-session.mjs", "--root", f.root, "--start", "--commit", "no", "--propose", "no", "--client", "claude"],
      { env: { ...childEnvironment(), ...HOME, HARNESS_TOKEN: token, HARNESS_SERVER: "http://127.0.0.1:1" }, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { event: "error", session: null, code: "invalid-token", reason: "This device is not connected to Stagekeeper. Run /harness:init or $harness-init to connect it." });
  }
  assert.equal(existsSync(f.files.lock), false);
});

it("legacy v1 defaults remain Claude/watch/active and a poller cannot be released early", async () => {
  const f = fixture(), start = await startSession(f.files, f.binding, { client: "claude", commit: false, propose: false });
  const state = readState(f.files); delete state.lock.client; delete state.lock.mode; delete state.lock.lifecycle; delete state.lock.children;
  state.lock.poller = { pid: process.pid, nonce: randomUUID() }; writeFileSync(f.files.lock, JSON.stringify(state.lock));
  const view = await checkSession(f.files, start.session, f.binding);
  assert.equal(view.client, "claude"); assert.equal(view.mode, "watch"); assert.equal(view.lifecycle, "active");
  assert.equal((await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false })).event, "locked");
  await requestStop(f.files, start.session); assert.equal((await releaseSession(f.files, start.session)).code, "quiescence-required");
});

it("treats a stop request file as stopping without the lock lifecycle and clears it with the lock", async () => {
  const f = fixture(), started = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  writeStopRequest(f.files, started.session);
  assert.equal(readState(f.files).lock.lifecycle, "active");
  assert.equal(lifecycleOf(readState(f.files)), "stopping");
  assert.equal((await checkSession(f.files, started.session, f.binding)).lifecycle, "stopping");
  assert.equal((await releaseSession(f.files, started.session)).event, "released");
  assert.equal(existsSync(f.files.stop), false);

  const next = await startSession(f.files, f.binding, { client: "claude", commit: false, propose: false });
  for (const body of [JSON.stringify({ schemaVersion: 1, session: started.session }), "{"]) {
    writeFileSync(f.files.stop, body);
    assert.equal((await checkSession(f.files, next.session, f.binding)).lifecycle, "active");
  }
  assert.equal((await requestStop(f.files, next.session)).lifecycle, "stopping");
  assert.equal(JSON.parse(readFileSync(f.files.stop, "utf8")).session, next.session);
});

it("reads a newer lock only to show it and to request its stop", async () => {
  const f = fixture(), session = randomUUID();
  mkdirSync(path.dirname(f.files.lock), { recursive: true });
  writeFileSync(f.files.lock, JSON.stringify({ schemaVersion: 2, id: session, client: "codex", shape: "future" }));
  writeFileSync(f.files.policy, JSON.stringify({ schemaVersion: 2, session }));
  assert.throws(() => readState(f.files), error => error instanceof NewerState && error.code === "newer-state" && error.session === session && error.client === "codex");
  await assert.rejects(startSession(f.files, f.binding, { client: "claude", commit: false, propose: false }), { code: "newer-state" });
  await assert.rejects(releaseSession(f.files, session), { code: "newer-state" });
  assert.equal((await requestStop(f.files, randomUUID())).event, "replaced");
  assert.deepEqual(await requestStop(f.files, session), { event: "stopping", session });
  assert.equal(JSON.parse(readFileSync(f.files.stop, "utf8")).session, session);
  assert.equal(JSON.parse(readFileSync(f.files.lock, "utf8")).shape, "future");
});

const deadPid = () => 2147483644;

it("releases an abandoned Codex foreground session only after the owner stops it and its children are gone", async () => {
  const f = fixture(), started = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  await registerChild(f.files, started.session, f.binding, { pid: deadPid(), nonce: randomUUID() });
  const locked = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  assert.deepEqual([locked.event, locked.session, locked.mode, locked.startedAt], ["locked", started.session, "foreground", readState(f.files).lock.startedAt]);
  assert.equal((await releaseSession(f.files, started.session, { abandoned: true })).code, "stop-required");
  await requestStop(f.files, started.session);
  assert.deepEqual(await releaseSession(f.files, started.session), { event: "error", code: "quiescence-required", session: started.session, processLeft: false });
  const codex = args => spawnSync(process.execPath, ["plugin/bin/harness-codex.mjs", ...args, "--root", f.root], { env: childEnvironment(), encoding: "utf8", windowsHide: true });
  for (const args of [["release", "--session", started.session, "--abandoned", "no"], ["stop", "--session", started.session, "--abandoned", "yes"]]) {
    assert.equal(codex(args).status, 1);
    assert.equal(existsSync(f.files.lock), true);
  }
  const released = codex(["release", "--session", started.session, "--abandoned", "yes"]);
  assert.deepEqual([released.status, JSON.parse(released.stdout)], [0, { event: "released", session: started.session }]);
  assert.equal(existsSync(f.files.lock), false);
});

it("keeps a live child and a resident lock out of the abandoned release", async () => {
  const live = fixture(), session = (await startSession(live.files, live.binding, { client: "codex", commit: false, propose: false })).session;
  await registerChild(live.files, session, live.binding, { pid: process.pid, nonce: randomUUID() });
  await requestStop(live.files, session);
  assert.deepEqual(await releaseSession(live.files, session, { abandoned: true }), { event: "error", code: "quiescence-required", session, processLeft: true });

  const resident = fixture(), owner = (await startSession(resident.files, resident.binding, { client: "codex", commit: false, propose: false })).session;
  const state = readState(resident.files);
  writeFileSync(resident.files.lock, JSON.stringify({ ...state.lock, mode: "resident", lifecycle: "stopping", children: [{ pid: deadPid(), nonce: randomUUID() }] }));
  assert.deepEqual(await releaseSession(resident.files, owner, { abandoned: true }), { event: "error", code: "quiescence-required", session: owner });
  assert.equal(existsSync(resident.files.lock), true);
});

it("pins the exact doc audit slot and rejects inconsistent first calls before invoking a role", () => {
  const agent = "doc-auditor", entry = { runId: "pipeline", entryId: "epoch", slotId: "doc-auditor#2" };
  const next = { action: "dispatch", key: "ITEM-2", agent, node: entry.slotId, format: "slots-v1", entry, agentNext: { agent, entry: { ...entry } } };
  for (const agentNext of [
    { agent: "feature-scout", entry }, { agent, entry, key: next.key },
    { agent, entry: { ...entry, entryId: "another" } }, { agent, entry: { ...entry, slotId: "doc-auditor" } },
  ]) assert.throws(() => dispatchBinding({ ...next, agentNext }, []), /audit/i);
  const binding = dispatchBinding(next, []);
  const owned = { ...entry };
  entry.entryId = "later";
  const request = boundArguments("agent_next", {}, binding, null);
  assert.equal(request.key, undefined);
  assert.deepEqual(request.entry, owned);
  for (const args of [{ key: next.key }, { entry }, { execution: { kind: "standalone" } }, { agentRunId: entry.runId },
    { receipt: { runId: "wrong", revision: 0, stepId: "one" } }, { modelProof: {} }, { dispatchRef: "wrong" }]) {
    assert.throws(() => boundArguments("agent_next", args, binding, null));
  }
});

it("binds the original legacy/slots key and receipt while refusing owner and other-run writes", () => {
  const entry = { runId: "pipeline", entryId: "entry", slotId: "verify" };
  assert.throws(() => dispatchBinding({ action: "dispatch", agent: "web-dev", key: "A", format: "unknown" }, [{ agent: "web-dev" }]));
  assert.throws(() => dispatchBinding({ action: "dispatch", agent: "web-dev", key: "A", format: "slots-v1" }, [{ agent: "web-dev" }]));
  const dispatch = { project: "p", ...dispatchBinding({ action: "dispatch", agent: "plan-verifier", key: "A", format: "slots-v1", entry }, []) };
  assert.equal(dispatch.agentKey, "A");
  const receipt = { receipt: { runId: "agent-run", revision: 2, stepId: "read" }, agentRunId: "agent-run", entry };
  assert.deepEqual(boundArguments("agent_next", { outcome: "ok", receipt: receipt.receipt }, dispatch, receipt), { outcome: "ok", receipt: receipt.receipt, agent: "plan-verifier", key: "A", client: "codex", entry, agentRunId: "agent-run", stepId: "read" });
  assert.throws(() => boundArguments("agent_next", { agent: "web-dev" }, dispatch, null));
  assert.throws(() => boundArguments("agent_next", { outcome: "ok", receipt: { ...receipt.receipt, revision: 1 } }, dispatch, receipt));
  assert.throws(() => boundArguments("report_submit", { actor: "main-loop", key: "A" }, dispatch, receipt));
  const report = dispatchBinding({ action: "dispatch", agent: "feature-scout", key: "A", format: "slots-v1", entry: { ...entry, slotId: "scout" } }, []);
  assert.equal(report.agentKey, undefined); assert.ok(report.entry);
});

it("QA accepts this item's impl-verifier report as a workflow file after its target, and nothing else new", () => {
  assert.equal(qaWorkflowFile("docs/agents/impl-verifier/A.md", "A"), true);
  assert.equal(qaWorkflowFile("docs/agents/impl-verifier/B.md", "A"), false);
  assert.equal(qaWorkflowFile("docs/agents/qa-verifier/A.md", "A"), true);
  assert.equal(qaWorkflowFile("src/app.ts", "A"), false);
});

it("Codex keeps implementation verification disabled on hosts without its copy backend", { skip: process.platform === "darwin" }, () => {
  const entry = { runId: "pipeline", entryId: "entry", slotId: "impl-verify" };
  let refused;
  assert.throws(() => dispatchBinding({ action: "dispatch", agent: "impl-verifier", key: "A", format: "slots-v1", entry }, []), (error) => { refused = error; return true; });
  assert.deepEqual(codexFailure(refused, "s"), { event: "error", session: "s", code: "codex-role-unsupported", reason: refused.message });
  assert.match(refused.message, /not available on Codex yet.*Claude Code/);
});

it("refuses Codex work on unsupported hosts before reading the project or contacting the server", { skip: supportsCodexPlatform() }, () => {
  const root = mkdtempSync(path.join(tmpdir(), "codex-windows-"));
  for (const args of [["complete-init"], ["prepare", "--commit", "no", "--propose", "no"], ["next", "--session", "s"], ["dispatch", "--session", "s"]]) {
    const result = spawnSync(process.execPath, ["plugin/bin/harness-codex.mjs", ...args, "--root", root], { env: childEnvironment(), encoding: "utf8", windowsHide: true });
    const session = args.includes("--session") ? "s" : null;
    assert.deepEqual([result.status, JSON.parse(result.stdout)], [1, { event: "error", session, code: "codex-platform", reason: CODEX_UNSUPPORTED_PLATFORM }], args[0]);
  }
});

it("gives every Codex skill the unsupported-platform sentence the helpers print", () => {
  const skills = readdirSync(new URL("../codex/skills/", import.meta.url));
  assert.ok(skills.length > 0);
  for (const name of skills) {
    const skill = readFileSync(new URL(`../codex/skills/${name}/SKILL.md`, import.meta.url), "utf8").replace(/\s+/g, " ");
    assert.ok(skill.includes(`"${CODEX_UNSUPPORTED_PLATFORM}"`), name);
  }
});

it("macOS binds implementation verification to the current item and entry", { skip: process.platform !== "darwin" }, () => {
  const entry = { runId: "pipeline", entryId: "entry", slotId: "impl-verify" };
  assert.equal(dispatchBinding({ action: "dispatch", agent: "impl-verifier", key: "A", format: "slots-v1", entry }, []).agentKey, "A");
  assert.throws(() => dispatchBinding({ action: "dispatch", agent: "impl-verifier", format: "slots-v1", entry }, []), /item key/);
  assert.equal(supportsCodexPlatform("darwin"), true); assert.equal(supportsCodexPlatform("win32"), true); assert.equal(supportsCodexPlatform("linux"), false);
});

it("omits parent credentials and restricts workspace, readonly and foreign paths", () => {
  assert.deepEqual(childEnvironment({ PATH: "ok", HARNESS_TOKEN: "secret", HARNESS_OWNER_TOKEN: "owner", OPENAI_API_KEY: "key", NODE_OPTIONS: "injection", CODEX_HOME: "parent", CLAUDE_CONFIG_DIR: "parent", GIT_CONFIG_COUNT: "1" }), { PATH: "ok" });
  const f = fixture(), input = { binding: f.binding, config: { workspaces: [{ agent: "web-dev", path: "src/web", readOnly: ["src/web/policy"] }, { agent: "api-dev", path: "src/api" }] } };
  const permissions = rolePermissions(input, "web-dev", "A", path.join(f.root, "scratch"));
  assert.equal(permissions[path.join(f.root, "src/web")], "write"); assert.equal(permissions[path.join(f.root, "src/web/policy")], "read");
  assert.equal(permissions[path.join(f.root, "src/api")], "deny"); assert.equal(permissions[path.join(f.root, ".git")], process.platform === "darwin" ? "deny" : "read");
  assert.equal(permissions[":root"], "deny");
  assert.equal(rolePermissions(input, "pm", undefined, path.join(f.root, "scratch"))[f.root], "deny");
  assert.throws(() => rolePermissions(input, "web-dev", "../../escape", path.join(f.root, "scratch")));
});

it("keeps runner state from every role and the main-loop round log from plan-verifier", async () => {
  const f = fixture(), scratch = path.join(f.root, "scratch");
  mkdirSync(scratch); mkdirSync(path.join(f.location.directory, "plan-review"), { recursive: true }); mkdirSync(path.join(f.root, "docs/agents/main-loop"), { recursive: true });
  const state = path.join(f.location.directory, "plan-review/A.json"), roundLog = path.join(f.root, "docs/agents/main-loop/A.md"), plan = path.join(f.root, "plan.md");
  writeFileSync(state, "{}"); writeFileSync(roundLog, "Defect list"); writeFileSync(plan, "plan");
  const input = { binding: f.binding, config: { workspaces: [{ agent: "web-dev", path: "src/web" }] } };
  const verifier = createRoleFiles(rolePermissions(input, "plan-verifier", "A", scratch), "plan-verifier");
  const developer = createRoleFiles(rolePermissions(input, "web-dev", "A", scratch), "web-dev");
  try {
    assert.equal(verifier.call("role_file_read", { path: plan }).text, "plan");
    for (const target of [state, roundLog]) assert.throws(() => verifier.call("role_file_read", { path: target }), /permission refused/);
    assert.throws(() => developer.call("role_file_read", { path: state }), /permission refused/);
    assert.equal(developer.call("role_file_read", { path: roundLog }).text, "Defect list");
  } finally { await verifier.close(); await developer.close(); }
});

it("refuses modified role policies including owner tools, duplicate sections and nested agents", () => {
  const body = `---\nname: doc-auditor\ndescription: Audit\ntools: Read, ${ROLE_TOOLS["doc-auditor"].map(name => "mcp__harness__" + name).join(", ")}\n---\n${RUNTIME_MARKER}\nUse the current server step.`;
  const managed = renderCodexRole(body, "doc-auditor");
  assert.equal(readCodexRole(managed, "doc-auditor", "doc-auditor").name, "doc-auditor");
  for (const changed of [managed.replace('enabled = false', 'enabled = true'), managed.replace('[mcp_servers.harness_owner]\nenabled = false', '[mcp_servers.harness_owner]\nenabled = true'), managed.replace('"backlog_list"', '"gate_approve"'), managed + '[agents]\nenabled = false\n', managed.replace('sandbox_mode = "read-only"', 'sandbox_mode = "workspace-write"'), managed + 'unmanaged = true\n']) assert.throws(() => readCodexRole(changed, "doc-auditor", "doc-auditor"));
});
it("QA can write only its bound report and scratch while retaining read access to product files", async () => {
  const f = fixture(), scratch = path.join(f.root, "scratch");
  mkdirSync(scratch);
  const product = path.join(f.root, "app.ts"), ownReport = path.join(f.root, "docs/agents/qa-verifier/A.md");
  writeFileSync(product, "product");
  const input = { binding: f.binding, config: { workspaces: [{ agent: "web-dev", path: "." }] } };
  const files = createRoleFiles(rolePermissions(input, "qa-verifier", "A", scratch), "qa-verifier");
  try {
    assert.equal(files.call("role_file_read", { path: product }).text, "product");
    files.call("role_file_write", { path: ownReport, content: "Observed QA", expectedHash: null });
    files.call("role_file_write", { path: path.join(scratch, "evidence.md"), content: "Snapshot", expectedHash: null });
    for (const target of [product, path.join(f.root, "docs/agents/qa-verifier/B.md"), path.join(f.root, "harness.json"), path.join(f.root, ".git/config")]) {
      assert.throws(() => files.call("role_file_write", { path: target, content: "changed", expectedHash: null }), /permission refused|protected/);
    }
    assert.equal(readFileSync(product, "utf8"), "product");
  } finally { await files.close(); }
});
it("QA alone receives the complete browser allowlist without shell, owner or nested-agent rights", () => {
  const body = `---\nname: qa-verifier\ndescription: Browser QA\ntools: Read, Write, ${ROLE_TOOLS["qa-verifier"].map(name => "mcp__harness__" + name).join(", ")}, ${QA_BROWSER_TOOLS.map(name => "mcp__harness_qa_browser__" + name).join(", ")}\n---\n${RUNTIME_MARKER}\nUse mcp__harness_qa_browser__browser_snapshot.`;
  const managed = renderCodexRole(body, "qa-verifier"), policy = readCodexRole(managed, "qa-verifier", "qa-verifier");
  assert.equal(policy.sandbox_mode, "workspace-write");
  assert.equal(policy["agents.enabled"], false);
  assert.equal(policy["mcp_servers.harness_owner.enabled"], false);
  assert.match(policy.developer_instructions, /mcp__harness__browser_snapshot/);
  assert.throws(() => renderCodexRole(body.replace("tools: Read,", "tools: Bash, Read,"), "qa-verifier"), /file tool allowlist/);
  assert.throws(() => renderCodexRole(body.replace(", mcp__harness_qa_browser__browser_network_requests", ""), "qa-verifier"), /browser allowlist/);
  const devBody = body.replace("name: qa-verifier", "name: web-dev").replace(ROLE_TOOLS["qa-verifier"].map(name => "mcp__harness__" + name).join(", "), ROLE_TOOLS.dev.map(name => "mcp__harness__" + name).join(", "));
  assert.throws(() => renderCodexRole(devBody, "dev"), /browser allowlist/);
});
it("impl-verifier installs on Codex as a write role with its exact tools, so a Pro bundle renders", () => {
  const body = `---\nname: impl-verifier\ndescription: Implementation check\ntools: Read, Glob, Grep, Bash, Write, ${ROLE_TOOLS["impl-verifier"].map(name => "mcp__harness__" + name).join(", ")}\n---\n${RUNTIME_MARKER}\nUse the current server step.`;
  const policy = readCodexRole(renderCodexRole(body, "impl-verifier"), "impl-verifier", "impl-verifier");
  assert.equal(policy.sandbox_mode, "workspace-write");
  assert.deepEqual(policy["mcp_servers.harness.enabled_tools"], ["agent_next", "board_get", "backlog_get", "report_submit"]);
  assert.throws(() => renderCodexRole(body.replace("tools: Read,", "tools: Edit, Read,"), "impl-verifier"), /file tool allowlist/);
});
it("QA verify refuses fabricated completion and forwards browser evidence with the current receipt binding", async () => {
  const entry = { runId: "pipeline", entryId: "entry", slotId: "qa" }, receipt = { runId: "qa-run", revision: 1, stepId: "verify" };
  const calls = []; let verified = false;
  const operations = {
    checkSession: async () => ({ event: "owned", lifecycle: "active", client: "codex" }),
    listTools: async () => [...ROLE_TOOLS["qa-verifier"], "gate_approve", "board_transition"].map(name => ({ name, inputSchema: { type: "object" } })),
    callTool: async (_input, name, args) => { calls.push({ name, args }); return { done: false, step: args.outcome ? "report" : "verify", receipt: args.outcome ? { ...receipt, revision: 2, stepId: "report" } : receipt, agentRunId: "qa-run", entry }; },
  };
  const evidence = { content: [{ type: "image", data: "aW1hZ2U=", mimeType: "image/png" }], isError: false };
  const browser = { tools: QA_BROWSER_TOOLS.map(name => ({ name, inputSchema: { type: "object" } })), call: async () => ({ mcpResult: evidence }), qaVerified: () => verified, close: async () => {} };
  const bridge = await roleBridge({ binding: {} }, {}, "session", { project: "p", agent: "qa-verifier", key: "A", agentKey: "A", entry }, operations, browser);
  let id = 0;
  const request = async (method, params) => (await fetch(bridge.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) })).json();
  try {
    const inventory = (await request("tools/list", {})).result.tools.map(tool => tool.name);
    assert.ok(!inventory.includes("gate_approve") && !inventory.includes("board_transition"));
    await request("tools/call", { name: "agent_next", arguments: {} });
    assert.ok((await request("tools/call", { name: "agent_next", arguments: { outcome: "ok", receipt } })).error);
    assert.equal(calls.length, 1);
    assert.deepEqual((await request("tools/call", { name: "browser_take_screenshot", arguments: {} })).result, evidence);
    verified = true;
    assert.equal(JSON.parse((await request("tools/call", { name: "agent_next", arguments: { outcome: "ok", receipt } })).result.content[0].text).step, "report");
    assert.deepEqual(calls.at(-1).args, { outcome: "ok", receipt, agent: "qa-verifier", key: "A", entry, agentRunId: "qa-run", stepId: "verify", client: "codex" });
  } finally { await bridge.close(); }
});

it("neutralizes inherited servers/plugins/environment without copying their values and checks the effective policy", () => {
  const url = "http://127.0.0.1:1/capability", filesystem = { ":root": "deny", ":minimal": "read" };
  const inherited = inheritedPolicyOverrides({ mcp_servers: { harness_owner: { bearer_token: "owner-secret" } }, plugins: { "other@market": { enabled: true } }, shell_environment_policy: { set: { HARNESS_OWNER_TOKEN: "parent-secret", PATH: "/private/parent-tools", Path: "/private/alias-tools" } } }, url, ROLE_TOOLS["doc-auditor"]).join("\n");
  assert.doesNotMatch(inherited, /owner-secret|parent-secret/);
  assert.match(inherited, /"harness_owner"=\{enabled=false\}/); assert.match(inherited, /"HARNESS_OWNER_TOKEN"=""/);
  assert.doesNotMatch(inherited, /private\/parent-tools|private\/alias-tools/);
  assert.ok(inherited.includes(`"PATH"=${JSON.stringify(roleCommandPath())}`));
  assert.ok(inherited.includes(`"Path"=${JSON.stringify(roleCommandPath())}`));
  const config = { agents: { enabled: false }, approval_policy: "never", default_permissions: "harness-role", web_search: "disabled", project_doc_max_bytes: 0,
    features: { multi_agent: false, apps: false, hooks: false, memories: false, goals: false, view_image: false, request_permissions_tool: false, code_mode: { enabled: false }, shell_tool: true, unified_exec: false },
    mcp_servers: { harness_owner: { enabled: false }, harness: { enabled: true, url, enabled_tools: ROLE_TOOLS["doc-auditor"], default_tools_approval_mode: "prompt", tools: Object.fromEntries(ROLE_TOOLS["doc-auditor"].map(name => [name, { approval_mode: "approve" }])), bearer_token_env_var: "HARNESS_ROLE_CAPABILITY", http_headers_helper: neutralHeadersHelper() } }, plugins: { other: { enabled: false } },
    permissions: { "harness-role": { extends: ":read-only", filesystem: { ...filesystem, glob_scan_max_depth: null }, network: { enabled: false } } }, shell_environment_policy: { inherit: "none", set: { PATH: roleCommandPath(), HARNESS_OWNER_TOKEN: "" } } };
  assert.doesNotThrow(() => assertRolePolicy(config, filesystem, url, "doc-auditor"));
  assert.throws(() => assertRolePolicy({ ...config, sandbox_mode: "workspace-write" }, filesystem, url, "doc-auditor"));
  for (const value of [undefined, "", "/private/parent-tools"]) {
    const changed = structuredClone(config); changed.shell_environment_policy.set.PATH = value;
    assert.throws(() => assertRolePolicy(changed, filesystem, url, "doc-auditor"));
  }
  for (const mutate of [value => { value.mcp_servers.harness_owner.enabled = true; }, value => { value.permissions["harness-role"].filesystem["C:/extra"] = "write"; }, value => { value.features.multi_agent = true; }, value => { value.shell_environment_policy.set.HARNESS_OWNER_TOKEN = "secret"; }, value => { value.mcp_servers.harness.http_headers = { Authorization: "secret" }; }, value => { value.permissions["harness-role"].network.enabled = true; }, value => { value.mcp_servers.harness.default_tools_approval_mode = "approve"; }, value => { value.mcp_servers.harness.tools.agent_next.approval_mode = "prompt"; }, value => { value.mcp_servers.harness.tools.gate_approve = { approval_mode: "approve" }; }]) {
    const changed = structuredClone(config); mutate(changed); assert.throws(() => assertRolePolicy(changed, filesystem, url, "doc-auditor"));
  }
});

it("resolves POSIX read commands with only the fixed system PATH and no parent credentials", { skip: process.platform === "win32" }, () => {
  const output = execFileSync("/bin/sh", ["-c", 'printf READ_CANARY | cat; test -z "${HARNESS_OWNER_TOKEN:-}"'], { encoding: "utf8", env: { PATH: roleCommandPath() } });
  assert.equal(output, "READ_CANARY");
  assert.equal(roleCommandPath("linux"), "/usr/local/bin:/usr/bin:/bin");
  assert.ok(roleCommandPath("win32").split(";").every(directory => path.win32.isAbsolute(directory)));
});

it("copies the complete verifier into scratch without copying credential siblings or permitting a changed package", () => {
  const owner = mkdtempSync(path.join(realpathSync(tmpdir()),"harness-verifier-owner-"));
  const packageRoot = path.join(owner, "skills/reconciling-proposals-with-codebase"), scratch = mkdtempSync(path.join(realpathSync(tmpdir()),"harness-verifier-stage-"));
  mkdirSync(path.join(packageRoot, "references"), { recursive: true });
  writeFileSync(path.join(owner, "auth.json"), "credential-sibling-canary");
  writeFileSync(path.join(packageRoot, "SKILL.md"), "---\nname: reconciling-proposals-with-codebase\n---\n[Required resource](references/required.md)\n");
  writeFileSync(path.join(packageRoot, "references/required.md"), "Complete supporting instructions");
  const expected = verifierPackage(packageRoot), staged = stageVerifierPackage(expected, scratch);
  assert.equal(staged.checksum, expected.checksum); assert.equal(staged.files, 2);
  assert.ok(staged.path.startsWith(scratch + path.sep));
  assert.equal(readFileSync(path.join(path.dirname(staged.path), "references/required.md"), "utf8"), "Complete supporting instructions");
  assert.equal(existsSync(path.join(path.dirname(staged.path), "auth.json")), false);
  assert.throws(() => stageVerifierPackage(expected, scratch));
  writeFileSync(path.join(packageRoot, "references/required.md"), "Changed after init");
  assert.throws(() => stageVerifierPackage(expected, mkdtempSync(path.join(realpathSync(tmpdir()),"harness-verifier-changed-"))), /changed while staging/);
});

it("requires actual sandbox execution without replacing named permissions or starting a model", async () => {
  const calls = [];
  const server = { request: async (method, params) => { calls.push({ method, params }); return { exitCode: 0, stdout: "harness-role-execution-ready" }; } };
  await verifyRoleExecution(server, "scratch", "doc-auditor", "win32");
  await verifyRoleExecution(server, "scratch", "dev", "linux");
  await verifyRoleExecution(server, "scratch", "pm", "win32");
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.method === "command/exec" && !Object.hasOwn(call.params, "sandboxPolicy") && call.params.timeoutMs === 10000));
  const assertRuntimeFailure = error => {
    assert.ok(error instanceof RoleExecutionUnavailable);
    const failure = codexFailure(error, "owned-session");
    assert.equal(failure.code, "codex-role-execution-unavailable");
    assert.equal(failure.session, "owned-session");
    assert.match(failure.reason, /no model turn started/);
    assert.match(failure.reason, /Stagekeeper must fix runtime compatibility/);
    assert.doesNotMatch(failure.reason, /private-host-details|Use a host|resolve with \$harness-init/);
    return true;
  };
  for (const result of [{ exitCode: 1, stdout: "", stderr: "private-host-details" }, { exitCode: 0, stdout: "wrong-marker" }]) {
    await assert.rejects(verifyRoleExecution({ request: async () => result }, "scratch", "dev", "win32"), assertRuntimeFailure);
  }
  await assert.rejects(verifyRoleExecution({ request: async () => { throw new Error("private-host-details"); } }, "scratch", "dev"), assertRuntimeFailure);
  const privateError = Object.assign(new Error("private-host-details"), { code: "codex-role-execution-unavailable" });
  const refused = codexFailure(privateError);
  assert.equal(refused.code, "codex-refused");
  assert.equal(refused.session, null);
  assert.doesNotMatch(JSON.stringify(refused), /private-host-details/);
});

it("refuses App Server approval requests and bounds failed transport requests", async () => {
  const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => { child.emit("close", 0); return true; }; child.unref = () => {};
  const server = new AppServer(child), sent = []; child.stdin.on("data", value => sent.push(JSON.parse(value.toString())));
  try {
    child.stdout.write(JSON.stringify({ id: 91, method: "item/commandExecution/requestApproval", params: {} }) + "\n");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sent[0].id, 91); assert.equal(sent[0].error.code, -32000); assert.equal(sent[0].result, undefined);
    await assert.rejects(server.request("config/read", {}, 5), /deadline exceeded/);
    const pending = server.request("turn/interrupt", {}); child.emit("close", 1);
    await assert.rejects(pending, /process ended/); assert.equal(server.pending.size, 0);
  } finally { await server.close(); }
});

it("serves only the role MCP tools and fences owner calls, stale receipts and a completed run over HTTP", async () => {
  const f = fixture(), started = await startSession(f.files, f.binding, { client: "codex", commit: false, propose: false });
  const calls = [], receipt = { runId: "existing", revision: 0, stepId: "audit" };
  const operations = { checkSession, listTools: async () => [...ROLE_TOOLS["doc-auditor"], "gate_approve", "pipeline_next"].map(name => ({ name, inputSchema: { type: "object" } })),
    callTool: async (_input, name, args) => { calls.push({ name, args }); return args.outcome ? { done: true } : { done: false, step: "audit", receipt }; } };
  const bridge = await roleBridge({ binding: f.binding }, f.files, started.session, { project: "p", agent: "doc-auditor" }, operations);
  const request = async (id, method, params) => (await fetch(bridge.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) })).json();
  try {
    assert.equal((await fetch(bridge.url)).status, 405);
    const listed = await request(1, "tools/list", {}); assert.deepEqual(listed.result.tools.map(tool => tool.name), ROLE_TOOLS["doc-auditor"]);
    const owner = await request(2, "tools/call", { name: "gate_approve", arguments: {} }); assert.equal(owner.id, 2); assert.ok(owner.error); assert.equal(calls.length, 0);
    const first = await request(3, "tools/call", { name: "agent_next", arguments: {} }); assert.equal(JSON.parse(first.result.content[0].text).receipt.runId, "existing");
    const stale = await request(4, "tools/call", { name: "agent_next", arguments: { outcome: "ok", receipt: { ...receipt, revision: 1 } } }); assert.ok(stale.error); assert.equal(calls.length, 1);
    const done = await request(5, "tools/call", { name: "agent_next", arguments: { outcome: "ok", receipt } }); assert.equal(JSON.parse(done.result.content[0].text).done, true);
    assert.ok((await request(6, "tools/call", { name: "agent_next", arguments: {} })).error); assert.equal(calls.length, 2);
    assert.equal(bridge.result().done, true);
  } finally { await bridge.close(); await requestStop(f.files, started.session); await releaseSession(f.files, started.session); }
});
