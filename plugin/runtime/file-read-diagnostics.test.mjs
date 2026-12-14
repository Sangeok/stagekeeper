import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { roleBridge } from "./codex-thread.mjs";
import { createStepDiagnostics, writeManagedDiagnostic } from "./managed-diagnostics.mjs";
import { createRoleFiles } from "./role-files.mjs";

const ITEM = "PRIVATE_ITEM_CANARY";
const PROJECT = "PRIVATE_PROJECT_CANARY";
const PRIVATE_BODY = "PRIVATE_BODY_CANARY";
const DEV = "private-workspace-canary";
const DOMAIN = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition"];
const failure = (role, stage, target, rpcCode = -32004, pathForm = "absolute") => ({ event: "file-read-diagnostic", role, stage, target, pathForm, rpcCode, outcome: "failed" });
const recovery = (role, stage, target) => ({ ...failure(role, stage, target), rpcCode: null, outcome: "created-after-missing" });
const observations = events => events.filter(event => event.event === "file-read-diagnostic");
const value = response => JSON.parse(response.result.content[0].text);

function fixture(t) {
  const base = mkdtempSync(path.join(realpathSync.native(tmpdir()), "PRIVATE_ROOT_CANARY-"));
  const root = path.join(base, "root"), scratch = path.join(base, "scratch");
  mkdirSync(root); mkdirSync(scratch);
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const binding = { root }, config = { project: { slug: PROJECT }, workspaces: [{ agent: DEV, path: "src" }], qa: { scenariosPath: "docs/qa/PRIVATE_SCENARIO_CANARY.md" } };
  return { base, root, scratch, input: { binding, config }, repo: name => path.join(root, name), temp: name => path.join(scratch, name) };
}

function invoke(bridge) {
  return (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: "PRIVATE_REQUEST_CANARY", method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
}

it("classifies observed resident paths and connects a scratch creation once without changing refusal counts", async t => {
  const f = fixture(t), signal = new AbortController().signal, events = [], remote = [], review = [];
  const files = createRoleFiles({ ":root": "deny", [f.root]: "read", [f.scratch]: "write" }, "main-loop", { correctReadPath: true });
  let boardKey = "UNBOUND", policyRefusals = 0;
  const tools = await createMainLoopTools({ input: f.input, scratch: f.scratch, signal, commandBroker: files, guard: async () => ({ policy: {} }) }, {
    listTools: async () => DOMAIN.map(name => ({ name })),
    callTool: async (_input, name) => {
      remote.push(name);
      if (name === "pipeline_next") return { key: ITEM, node: "qa", action: "dispatch", agent: "qa-verifier", entry: { slotId: "qa" } };
      return { backlogItem: { key: boardKey }, agent: DEV };
    },
  });
  let logFailure = false;
  const bridge = await createMainLoopBridge({ ...tools, startReviewTool: name => ({ returned() {}, refused: code => review.push([name, code]) }) }, signal, event => {
    events.push(event);
    if (logFailure) throw new Error("PRIVATE_LOG_CANARY");
  }, () => { policyRefusals++; });
  t.after(() => bridge.close());
  const call = invoke(bridge), read = file => call("role_file_read", { path: file });
  const write = (file, expectedHash = null) => call("role_file_write", { path: file, expectedHash, content: PRIVATE_BODY });
  const runbook = f.repo("docs/harness/codex-runbook.md");
  const developerReport = f.repo(`docs/agents/${DEV}/${ITEM}.md`);
  const target = f.temp("PRIVATE_TARGET_CANARY.md"), different = f.temp("PRIVATE_DIFFERENT_CANARY.md");
  const knownExisting = f.temp("PRIVATE_EXISTING_CANARY.md");
  assert.equal((await read(runbook)).error.code, -32004);
  assert.equal((await read("docs/harness/codex-runbook.md")).error.code, -32602);
  assert.equal(existsSync(runbook), false);
  await call("pipeline_next", { key: ITEM });
  await call("board_get", { key: ITEM });
  assert.equal((await read(developerReport)).error.code, -32004);
  boardKey = ITEM;
  await call("board_get", { key: ITEM });
  for (const file of [developerReport, f.repo("harness.json"), f.repo(f.input.config.qa.scenariosPath),
    f.repo(`docs/plans/${ITEM}.md`), f.repo("docs/plans/UNBOUND.md"), f.repo(`docs/agents/qa-verifier/${ITEM}.md`), f.repo("docs/agents/feature-scout/scouting-log.md"), target, target, knownExisting]) {
    assert.equal((await read(file)).error.code, -32004);
  }
  assert.equal((await write(different)).error, undefined);
  assert.equal((await write(target, "e".repeat(64))).error.code, -32005);
  writeFileSync(knownExisting, "external fixture");
  const existingHash = value(await read(knownExisting)).hash;
  assert.equal((await write(knownExisting, existingHash)).error, undefined);
  assert.equal(observations(events).some(event => event.outcome === "created-after-missing"), false);
  logFailure = true;
  const written = value(await write(target));
  assert.match(written.hash, /^[a-f0-9]{64}$/);
  assert.equal(readFileSync(target, "utf8"), PRIVATE_BODY);
  assert.equal((await write(target, written.hash)).error, undefined);
  assert.equal((await read(f.repo(".env"))).error.code, -32000);
  assert.equal((await read(target)).error.code, -32000);
  assert.equal(policyRefusals, 1);
  assert.deepEqual(remote, ["pipeline_next", "board_get", "board_get"]);
  assert.deepEqual(observations(events), [
    failure("main-loop", "unknown", "runbook"), failure("main-loop", "unknown", "other", -32602, "relative"),
    ...["other", "implementation-report", "configuration", "qa-scenarios", "plan", "other", "role-report", "scouting-log", "scratch", "scratch", "scratch"]
      .map(targetKind => failure("main-loop", "qa", targetKind)),
    recovery("main-loop", "qa", "scratch"), failure("main-loop", "qa", "other", -32000),
  ]);
  const refusing = events.filter(event => event.event === "tool-refused");
  assert.deepEqual(refusing.map(event => [event.name, event.rpcCode]), review);
  assert.equal(refusing.length, 15);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|private-workspace|[a-f0-9]{64}/);
});

it("keeps managed acceptance absence and review observations separate from missing-file diagnostics", async t => {
  const f = fixture(t), signal = new AbortController().signal, events = [], remote = [];
  const report = f.repo(`docs/agents/main-loop/${ITEM}.md`);
  const files = createRoleFiles({ ":root": "deny", [f.root]: "read", [report]: "write" }, "main-loop", { correctReadPath: true });
  const entry = { slotId: "accept", runId: "PRIVATE_RUN_CANARY" };
  const tools = await createMainLoopTools({ input: f.input, scratch: f.scratch, signal, commandBroker: files, guard: async () => ({}),
    parentAttempt: {}, itemKey: ITEM, itemStage: entry.slotId, managedAccept: true }, {
    listTools: async () => DOMAIN.map(name => ({ name })),
    callTool: async (_input, name) => { remote.push(name); return { action: "accept", key: ITEM, entry }; },
  });
  const trace = createStepDiagnostics({ entry }, event => events.push(event)).attempt("main-loop", null);
  const bridge = await createMainLoopBridge({ ...tools,
    startReviewTool: (name, args) => trace.startReviewTool(name, args, { root: f.root, scratch: f.scratch, key: ITEM, slot: "accept", verifier: f.temp("verifier/SKILL.md") }),
  }, signal, event => events.push(event));
  t.after(() => bridge.close());
  const call = invoke(bridge);
  const absent = value(await call("role_file_read", { path: report }));
  assert.deepEqual(absent, { path: report, exists: false, hash: null, text: "", startLine: 1, totalLines: 0, nextLine: null });
  assert.equal((await call("role_file_write", { path: report, expectedHash: null, content: PRIVATE_BODY })).error, undefined);
  assert.equal(value(await call("role_file_read", { path: report })).exists, true);
  assert.equal((await call("role_file_read", { path: f.repo("ordinary-missing.md") })).error.code, -32004);
  const final = trace.finish("finished");
  assert.deepEqual(final.acceptanceActivity.map(row => [row.tool, row.outcome, row.exists, row.rpcCode]), [
    ["role_file_read", "returned", false, undefined], ["role_file_write", "returned", undefined, undefined],
    ["role_file_read", "returned", true, undefined], ["role_file_read", "refused", undefined, -32004],
  ]);
  assert.deepEqual(observations(events), [failure("main-loop", "accept", "other")]);
  assert.deepEqual(remote, ["pipeline_next", "pipeline_next", "pipeline_next"]);
});

it("records QA role targets and actual same-bridge creation with fixed fields and preserves ownership and permissions", async t => {
  const f = fixture(t), events = [], remote = [];
  const ownReport = f.repo(`docs/agents/qa-verifier/${ITEM}.md`);
  const otherReport = f.repo(`docs/agents/${DEV}/${ITEM}.md`);
  const scenario = f.repo(f.input.config.qa.scenariosPath);
  const formControl = "PRIVATE_INPUT_CANARY\u0000";
  const writer = f.temp("PRIVATE_TARGET_CANARY.md"), unattested = f.temp("PRIVATE_UNATTESTED_CANARY.md");
  let step = "verify", active = true;
  const makeBridge = async () => {
    const files = createRoleFiles({ ":root": "deny", [f.root]: "read", [f.scratch]: "write", [ownReport]: "write" }, "qa-verifier");
    const bridge = await roleBridge(f.input, {}, "PRIVATE_SESSION_CANARY", { agent: "qa-verifier", key: ITEM, project: PROJECT }, {
      listTools: async () => ROLE_TOOLS["qa-verifier"].map(name => ({ name })),
      checkSession: async () => ({ event: "owned", lifecycle: active ? "active" : "stopping", client: "codex" }),
      callTool: async (_input, name) => {
        remote.push(name);
        return name === "board_get" ? { backlogItem: { key: ITEM }, agent: DEV }
          : { done: false, step, receipt: { runId: "PRIVATE_RUN_CANARY", revision: 0, stepId: step } };
      },
      scratch: f.scratch,
      record: event => { events.push(event); return Promise.reject(new Error("PRIVATE_LOG_CANARY")); },
    }, files);
    t.after(() => bridge.close());
    return invoke(bridge);
  };
  const call = await makeBridge();
  const read = name => call("role_file_read", { path: name });
  assert.equal((await read(scenario)).error.code, -32000);
  await call("agent_next", {});
  await call("board_get", { key: ITEM });
  for (const result of [await read(scenario), await read(ownReport), await read(otherReport), await read(writer), await read(writer)]) assert.equal(result.error.code, -32004);
  const second = await makeBridge();
  await second("agent_next", {});
  assert.equal((await second("role_file_write", { path: writer, expectedHash: null, content: PRIVATE_BODY })).error, undefined);
  assert.equal((await call("role_file_write", { path: writer, expectedHash: null, content: "overwrite" })).error.code, -32005);
  assert.equal((await call("role_file_write", { path: unattested, expectedHash: null, content: PRIVATE_BODY })).error, undefined);
  assert.equal(observations(events).some(event => event.outcome === "created-after-missing"), false);
  assert.equal((await call("role_file_write", { path: ownReport, expectedHash: null, content: PRIVATE_BODY })).error, undefined);
  assert.equal(readFileSync(ownReport, "utf8"), PRIVATE_BODY);
  assert.equal((await read("not-the-absolute-path.md")).error.code, -32000);
  assert.equal((await read(formControl)).error.code, -32000);
  assert.equal((await read(null)).error.code, -32000);
  assert.equal((await call("role_file_read", {})).error.code, -32602);
  step = "PRIVATE_STEP_CANARY";
  await call("agent_next", {});
  assert.equal((await read(path.join(f.base, "PRIVATE_OUTSIDE_CANARY"))).error.code, -32000);
  active = false;
  assert.equal((await read(ownReport)).error.code, -32000);
  assert.deepEqual(remote, ["agent_next", "board_get", "agent_next", "agent_next"]);
  assert.deepEqual(observations(events), [
    failure("qa-verifier", "unknown", "qa-scenarios", -32000),
    ...["qa-scenarios", "role-report", "implementation-report", "scratch", "scratch"].map(target => failure("qa-verifier", "verify", target)),
    recovery("qa-verifier", "verify", "role-report"),
    ...["relative", "control", "non-string"].map(form => failure("qa-verifier", "verify", "other", -32000, form)),
    failure("qa-verifier", "verify", "other", -32602, "missing"),
    failure("qa-verifier", "unknown", "other", -32000), failure("qa-verifier", "unknown", "role-report", -32000),
  ]);
  const failures = events.filter(event => event.event === "role-tool-failed");
  assert.equal(failures.length, 13);
  assert.deepEqual(Object.keys(failures[0]), ["event", "agent", "tool", "reason", "systemCode"]);
  assert.equal(failures.at(-1).reason, "ownership");
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|private-workspace|[a-f0-9]{64}/);
});

it("prints only fixed, validated file-read diagnostic fields in the managed CLI", t => {
  const output = t.mock.method(process.stderr, "write", () => true);
  const row = failure("main-loop", "verify", "plan");
  writeManagedDiagnostic({ ...row, rawPath: "PRIVATE_PATH_CANARY" });
  writeManagedDiagnostic({ ...row, stage: "PRIVATE_STAGE_CANARY" });
  assert.deepEqual(output.mock.calls.map(call => JSON.parse(call.arguments[0])), [row]);
});

it("retains missing evidence across non-writing results and does not expose read or write exception text", async t => {
  const f = fixture(t), signal = new AbortController().signal, events = [];
  const file = f.temp("PRIVATE_FILE_CANARY.md"), hash = "e".repeat(64);
  for (const failedTool of ["role_file_read", "role_file_write"]) {
    let mode = "regular", refusals = 0;
    const files = createRoleFiles({ ":root": "deny", [f.scratch]: "write" }, "main-loop");
    const bridge = await createMainLoopBridge({
      tools: files.tools,
      fileReadScope: () => ({ root: f.root, scratch: f.scratch, agent: "main-loop", stage: "feature-scout#2" }),
      call(name, args) {
        if (mode === "simulated") return name === "role_file_read" ? { path: file, hash, text: "", exists: false }
          : { path: file, hash, bytes: 0, written: false };
        if (mode === "throw") {
          if (failedTool === "role_file_read") throw new Error(`PRIVATE_ERROR_CANARY ${file} ${hash}`);
          throw Object.defineProperty(new Error(), "message", { get() { throw new Error("PRIVATE_GETTER_CANARY"); } });
        }
        return files.call(name, args);
      },
    }, signal, event => events.push(event), () => { refusals++; });
    t.after(() => bridge.close());
    const call = invoke(bridge);
    const read = () => call("role_file_read", { path: file });
    const write = () => call("role_file_write", { path: file, expectedHash: null, content: PRIVATE_BODY });
    assert.equal((await read()).error.code, -32004);
    mode = "simulated";
    assert.equal(value(await read()).exists, false);
    assert.equal(value(await write()).written, false);
    assert.equal(existsSync(file), false);
    assert.deepEqual(observations(events).at(-1), failure("main-loop", "scout", "scratch"));
    mode = "regular";
    assert.equal((await write()).error, undefined);
    assert.deepEqual(observations(events).at(-1), recovery("main-loop", "scout", "scratch"));
    mode = "throw";
    const denied = await (failedTool === "role_file_read" ? read() : write());
    assert.equal(denied.error.code, -32000);
    assert.doesNotMatch(denied.error.message, /PRIVATE_|[a-f0-9]{64}/);
    assert.deepEqual(events.at(-1), { event: "tool-refused", name: failedTool, rpcCode: -32000, reason: "unclassified" });
    assert.equal((await read()).error.code, -32000);
    assert.equal(refusals, 1);
    assert.equal(readFileSync(file, "utf8"), PRIVATE_BODY);
    rmSync(file);
  }
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|[a-f0-9]{64}/);
});
