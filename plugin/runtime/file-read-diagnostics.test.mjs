import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { pipelineDiagnostics } from "../../scripts/rehearsals/rehearse-codex-macos.mjs";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { roleBridge } from "./codex-thread.mjs";
import { createStepDiagnostics, writeManagedDiagnostic } from "./managed-diagnostics.mjs";
import { createRoleFiles, expectedAbsentRead, RolePathMissingError } from "./role-files.mjs";
import { createFileReadDiagnostics } from "./role-tool-diagnostics.mjs";

const ITEM = "PRIVATE_ITEM_CANARY";
const PROJECT = "PRIVATE_PROJECT_CANARY";
const PRIVATE_BODY = "PRIVATE_BODY_CANARY";
const DEV = "private-workspace-canary";
const DOMAIN = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition"];
const failure = (role, stage, target, rpcCode = -32004, pathForm = "absolute") => ({ event: "file-read-diagnostic", role, stage, target, pathForm, rpcCode, outcome: "failed" });
const missing = (role, stage, target, area, missingReads = 1) => ({ ...failure(role, stage, target), area, missingReads });
const expectedAbsence = (role, stage, target, area, missingReads = 1) => ({ ...missing(role, stage, target, area, missingReads), rpcCode: null, outcome: "expected-absence" });
const recovery = (role, stage, target, area, missingReads = 1) => ({ ...missing(role, stage, target, area, missingReads), rpcCode: null, outcome: "created-after-missing" });
const firstPage = (target, qaInput, hasMorePages) => ({ ...failure("qa-verifier", "start", target, null),
  outcome: "first-page-read", qaLookup: "required-input", qaInput, hasMorePages });
const qaMissing = (target, area, qaLookup, qaInput, missingReads = 1) => ({
  ...missing("qa-verifier", "start", target, area, missingReads), qaLookup, ...(qaInput && { qaInput }),
});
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

async function qaReadBridge(t, f, qaInputPaths, events, remote, active = () => true) {
  const files = createRoleFiles({ ":root": "deny", [f.root]: "read", [f.scratch]: "write" }, "qa-verifier");
  const bridge = await roleBridge(f.input, {}, "PRIVATE_SESSION_CANARY", { agent: "qa-verifier", key: ITEM, project: PROJECT }, {
    listTools: async () => ROLE_TOOLS["qa-verifier"].map(name => ({ name })),
    checkSession: async () => ({ event: "owned", lifecycle: active() ? "active" : "stopping", client: "codex" }),
    callTool: async (_input, name) => {
      remote.push(name);
      return { done: false, step: "start", receipt: { runId: "PRIVATE_RUN_CANARY", revision: 0, stepId: "start" } };
    },
    scratch: f.scratch, qaInputPaths, record: event => events.push(event),
  }, files);
  t.after(() => bridge.close());
  const call = invoke(bridge);
  assert.equal((await call("agent_next", {})).error, undefined);
  return { read: (target, pagination) => call("role_file_read", { path: target, ...pagination }), call };
}

it("records returned QA input first pages and separates exact, duplicated, and conventional missing paths over HTTP", async t => {
  const f = fixture(t), events = [], remote = [];
  const paths = {
    configuration: f.repo("harness.json"), runbook: f.repo("docs/harness/codex-runbook.md"),
    scenarios: f.repo(f.input.config.qa.scenariosPath), plan: f.repo(`docs/plans/${ITEM}.md`),
    implementationReport: f.repo(`docs/agents/${DEV}/${ITEM}.md`),
  };
  for (const file of Object.values(paths)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, PRIVATE_BODY + (file === paths.runbook ? "\nsecond page" : ""));
  }
  const { read } = await qaReadBridge(t, f, paths, events, remote);
  for (const file of [paths.configuration, paths.scenarios, paths.implementationReport]) {
    assert.equal(value(await read(file)).text, PRIVATE_BODY);
  }
  assert.equal(value(await read(paths.runbook, { maxLines: 1 })).nextLine, 2);
  assert.equal(value(await read(paths.runbook, { startLine: 2 })).text, "second page");
  assert.equal(value(await read(paths.plan)).nextLine, null);
  rmSync(paths.plan);
  const rooted = path.relative(path.parse(f.root).root, paths.scenarios);
  const duplicateRoot = f.repo(rooted);
  const duplicateDirectory = f.repo(path.join(path.basename(f.root), "harness.json"));
  const duplicateDocs = f.repo("docs/" + f.input.config.qa.scenariosPath);
  for (const file of [paths.plan, duplicateRoot, duplicateDirectory, duplicateDocs,
    f.repo("AGENTS.md"), f.repo("CONTRIBUTING.md"), f.repo("PROJECT.md"), f.repo("docs/README.md"),
    f.repo("docs/nested/AGENTS.md"), f.repo("other/" + f.input.config.qa.scenariosPath)]) {
    assert.equal((await read(file)).error.code, -32004);
    assert.equal(existsSync(file), false);
  }
  assert.equal(value(await read(paths.scenarios)).text, PRIVATE_BODY);
  assert.deepEqual(observations(events), [
    firstPage("configuration", "configuration", false),
    firstPage("qa-scenarios", "scenarios", false),
    firstPage("implementation-report", "implementation-report", false),
    firstPage("runbook", "runbook", true),
    firstPage("plan", "plan", false),
    qaMissing("plan", "docs-plans", "required-input", "plan"),
    qaMissing("other", "repository", "repeated-root", "scenarios"),
    qaMissing("other", "repository", "repeated-root", "configuration"),
    qaMissing("other", "docs", "repeated-docs", "scenarios"),
    ...Array.from({ length: 3 }, () => qaMissing("other", "repository", "conventional-document")),
    qaMissing("other", "docs", "conventional-document"),
    qaMissing("other", "docs", "unknown"),
    qaMissing("other", "repository", "unknown"),
    firstPage("qa-scenarios", "scenarios", false),
  ]);
  assert.deepEqual(remote, ["agent_next"]);
  const log = events.map(row => JSON.stringify(row)).join("\n");
  assert.doesNotMatch(log, /PRIVATE_|private-workspace|[a-f0-9]{64}/);
  assert.deepEqual(pipelineDiagnostics(log, []), {
    mainLoopStarts: 0, roleToolFailures: 10, mainLoopToolRefusals: 0, stepRefusals: 0,
    roleDispatches: {}, additionalRoleStarts: {}, reviewRequired: true,
  });
});

it("keeps confirmed QA missing reads isolated by bridge and separate from later creation and permission denials", async t => {
  const f = fixture(t), events = [], remote = [], file = f.temp("PRIVATE_MISSING_CANARY.md");
  const plan = f.repo(`docs/plans/${ITEM}.md`), paths = { plan, implementationReport: f.repo(".env") };
  let remainingOwnershipChecks = Infinity;
  const first = await qaReadBridge(t, f, paths, events, remote, () => remainingOwnershipChecks-- > 0);
  const second = await qaReadBridge(t, f, paths, events, remote);
  for (const bridge of [first, first, second]) assert.equal((await bridge.read(file)).error.code, -32004);
  const write = (bridge, target) => bridge.call("role_file_write", { path: target, content: PRIVATE_BODY, expectedHash: null });
  assert.equal((await write(second, file)).error, undefined);
  assert.equal(value(await first.read(file)).text, PRIVATE_BODY);
  rmSync(file);
  assert.equal((await first.read(file)).error.code, -32004);
  assert.equal((await first.read(paths.implementationReport)).error.code, -32000);
  assert.equal((await first.read(plan, { maxLines: 0 })).error.code, -32602);
  assert.equal((await write(first, plan)).error.code, -32000);
  mkdirSync(path.dirname(plan), { recursive: true });
  writeFileSync(plan, PRIVATE_BODY);
  remainingOwnershipChecks = 1;
  assert.equal((await first.read(plan)).error.code, -32000);
  assert.deepEqual(observations(events), [
    qaMissing("scratch", "scratch", "unknown"),
    qaMissing("scratch", "scratch", "unknown", undefined, 2),
    qaMissing("scratch", "scratch", "unknown"),
    recovery("qa-verifier", "start", "scratch", "scratch"),
    qaMissing("scratch", "scratch", "unknown"),
    failure("qa-verifier", "start", "other", -32000),
    failure("qa-verifier", "start", "plan", -32602),
    failure("qa-verifier", "start", "plan", -32000),
  ]);
  assert.equal(events.filter(event => event.event === "role-tool-failed").length, 8);
  assert.deepEqual(remote, ["agent_next", "agent_next"]);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|private-workspace|[a-f0-9]{64}/);
});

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
    missing("main-loop", "unknown", "runbook", "docs-harness"), failure("main-loop", "unknown", "other", -32602, "relative"),
    missing("main-loop", "qa", "other", "docs-agents"), missing("main-loop", "qa", "implementation-report", "docs-agents", 2),
    missing("main-loop", "qa", "configuration", "repository"), missing("main-loop", "qa", "qa-scenarios", "docs-qa"),
    missing("main-loop", "qa", "plan", "docs-plans"), missing("main-loop", "qa", "other", "docs-plans"),
    missing("main-loop", "qa", "role-report", "qa-report"), missing("main-loop", "qa", "scouting-log", "docs-agents"),
    missing("main-loop", "qa", "scratch", "scratch"), missing("main-loop", "qa", "scratch", "scratch", 2), missing("main-loop", "qa", "scratch", "scratch"),
    recovery("main-loop", "qa", "scratch", "scratch", 2), failure("main-loop", "qa", "other", -32000),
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
  assert.deepEqual(observations(events), [missing("main-loop", "accept", "other", "repository")]);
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
    missing("qa-verifier", "verify", "qa-scenarios", "docs-qa"), missing("qa-verifier", "verify", "role-report", "qa-report"),
    missing("qa-verifier", "verify", "implementation-report", "docs-agents"),
    missing("qa-verifier", "verify", "scratch", "scratch"), missing("qa-verifier", "verify", "scratch", "scratch", 2),
    recovery("qa-verifier", "verify", "role-report", "qa-report"),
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

it("counts only real expected-absence responses and correlates their canonical path within the same bridge", async t => {
  const f = fixture(t), events = [], refusals = [], signal = new AbortController().signal;
  const target = f.temp("PRIVATE_REPORT_CANARY.md"), different = f.temp("PRIVATE_DIFFERENT_CANARY.md");
  const forged = f.temp("PRIVATE_FORGED_CANARY.md"), mismatched = f.temp("PRIVATE_MISMATCH_CANARY.md");
  const files = createRoleFiles({ ":root": "deny", [f.scratch]: "write" }, "main-loop");
  t.after(() => files.close());
  function tools(recordAbsence) {
    return {
      tools: files.tools,
      fileReadScope: () => ({ root: f.root, scratch: f.scratch, agent: "main-loop", stage: "accept" }),
      call(name, args) {
        try { return files.call(name, args); }
        catch (error) {
          if (!recordAbsence || name !== "role_file_read" || !(error instanceof RolePathMissingError) || args.startLine === 2) throw error;
          if (args.path === mismatched) return expectedAbsentRead(different);
          const result = expectedAbsentRead(args.path);
          return args.path === forged ? { ...result } : result;
        }
      },
    };
  }
  const bridge = await createMainLoopBridge(tools(true), signal, event => events.push(event), () => refusals.push("refused"));
  t.after(() => bridge.close());
  const other = await createMainLoopBridge(tools(false), signal, event => events.push(event), () => refusals.push("refused"));
  t.after(() => other.close());
  const call = invoke(bridge), callOther = invoke(other);
  const write = (withBridge, file) => withBridge("role_file_write", { path: file, expectedHash: null, content: PRIVATE_BODY });
  const read = file => call("role_file_read", { path: file });

  assert.equal((await call("role_file_read", { path: target, startLine: 2 })).error.code, -32004);
  for (const file of [forged, mismatched, target, target, different]) {
    assert.deepEqual(value(await read(file)), { path: file === mismatched ? different : file, exists: false, hash: null, text: "", startLine: 1, totalLines: 0, nextLine: null });
    assert.equal(existsSync(file), false);
  }
  assert.equal((await write(callOther, different)).error, undefined);
  assert.equal(value(await read(different)).text, PRIVATE_BODY);
  assert.equal((await write(call, forged)).error, undefined);
  assert.equal((await write(call, mismatched)).error, undefined);
  assert.equal((await write(call, target)).error, undefined);
  assert.equal(value(await read(target)).text, PRIVATE_BODY);
  assert.deepEqual(observations(events), [
    missing("main-loop", "accept", "scratch", "scratch"),
    expectedAbsence("main-loop", "accept", "scratch", "scratch", 2),
    expectedAbsence("main-loop", "accept", "scratch", "scratch", 3),
    expectedAbsence("main-loop", "accept", "scratch", "scratch"),
    recovery("main-loop", "accept", "scratch", "scratch", 3),
  ]);
  assert.deepEqual(events.filter(event => event.event === "tool-refused"), [{ event: "tool-refused", name: "role_file_read", rpcCode: -32004, reason: "path-missing" }]);
  assert.deepEqual(refusals, []);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|[a-f0-9]{64}/);
});

it("classifies QA startup inputs and known role reports and bounds the count of unresolved reads", t => {
  const f = fixture(t), events = [];
  const reads = createFileReadDiagnostics(() => ({ ...f.input, root: f.root, scratch: f.scratch, agent: "qa-verifier", stage: "start", key: ITEM }),
    event => events.push(event));
  for (const [relative, target, area] of [
    ["docs/architecture/PRIVATE_FILE_CANARY.md", "other", "docs-architecture"],
    ["docs/proposals/PRIVATE_FILE_CANARY.md", "other", "docs-proposals"],
    ["docs/plans/PRIVATE_OTHER_ITEM_CANARY.md", "other", "docs-plans"],
    ["docs/qa/PRIVATE_FILE_CANARY.md", "other", "docs-qa"],
    ["docs/PRIVATE_AREA_CANARY/PRIVATE_FILE_CANARY.md", "other", "docs"],
    [`docs/agents/main-loop/${ITEM}.md`, "role-report", "acceptance-report"],
    [`docs/agents/impl-verifier/${ITEM}.md`, "role-report", "implementation-verification-report"],
    [`docs/agents/qa-verifier/${ITEM}.md`, "role-report", "qa-report"],
    ["docs/agents/doc-auditor/audit-log.md", "role-report", "other-role-report"],
  ]) {
    reads.failed({ path: f.repo(relative) }, -32004);
    assert.deepEqual(events.at(-1), missing("qa-verifier", "start", target, area));
  }

  const target = f.repo("docs/PRIVATE_FILE_CANARY.md");
  const alias = `${f.repo("docs")}${path.sep}.${path.sep}PRIVATE_FILE_CANARY.md`;
  reads.failed({ path: alias }, -32004);
  assert.deepEqual(events.at(-1), failure("qa-verifier", "start", "other"));
  for (let count = 1; count <= 258; count++) reads.failed({ path: target }, -32004);
  assert.deepEqual(events.slice(-4).map(event => event.missingReads), [255, 256, 256, 256]);
  reads.settled("role_file_read", { path: target }, { path: target, hash: "a".repeat(64), text: PRIVATE_BODY });
  reads.failed({ path: target }, -32004);
  assert.deepEqual(events.at(-1), missing("qa-verifier", "start", "other", "docs"));
  reads.clear();
  reads.failed({ path: target }, -32004);
  assert.deepEqual(events.at(-1), missing("qa-verifier", "start", "other", "docs"));
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|[a-f0-9]{64}/);
});

it("requires a canonical scoped QA input and a settled first-page response", t => {
  const f = fixture(t), events = [];
  const plan = f.repo(`docs/plans/${ITEM}.md`), docs = f.repo("docs");
  const scope = { root: f.root, agent: "qa-verifier", stage: "start", qaInputPaths: { plan } };
  const reads = createFileReadDiagnostics(() => scope, row => events.push(row));
  const response = { path: plan, hash: "c".repeat(64), text: PRIVATE_BODY, startLine: 1, totalLines: 2, nextLine: 2 };
  for (const mismatched of [
    { nextLine: "2" }, { nextLine: 3 }, { nextLine: undefined }, { startLine: 2 }, { exists: false },
    { path: f.repo("different.md") }, { hash: "PRIVATE_HASH_CANARY" }, { text: null },
  ]) reads.settled("role_file_read", { path: plan }, { ...response, ...mismatched });
  reads.settled("role_file_read", { path: plan, startLine: 2 }, response);
  const alias = `${docs}${path.sep}.${path.sep}plans${path.sep}${ITEM}.md`;
  reads.settled("role_file_read", { path: alias }, response);
  reads.failed({ path: alias }, -32004);
  reads.settled("role_file_read", { path: plan }, expectedAbsentRead(plan));
  reads.settled("role_file_write", { path: plan, expectedHash: null }, { path: plan, hash: response.hash, bytes: 2 });
  scope.agent = "dev";
  reads.settled("role_file_read", { path: plan }, response);
  scope.agent = "qa-verifier";
  scope.qaInputPaths = { plan: alias };
  reads.settled("role_file_read", { path: plan }, response);
  scope.qaInputPaths = { plan };
  reads.settled("role_file_read", { path: plan.split(path.sep).join("/") }, response);
  scope.root = docs;
  scope.qaInputPaths = { plan: f.repo("docs/docs/plans/PRIVATE_PLAN_CANARY.md") };
  reads.failed({ path: f.repo("docs/docs/docs/plans/PRIVATE_PLAN_CANARY.md") }, -32004);
  assert.deepEqual(events, [
    failure("qa-verifier", "start", "other"),
    expectedAbsence("qa-verifier", "start", "other", "docs-plans"),
    recovery("qa-verifier", "start", "other", "docs-plans"),
    firstPage("plan", "plan", true),
    qaMissing("other", "docs", "unknown"),
  ]);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|[a-f0-9]{64}/);
});

it("prints only fixed, validated file-read diagnostic fields in the managed CLI", t => {
  const output = t.mock.method(process.stderr, "write", () => true);
  const legacy = failure("main-loop", "verify", "plan");
  const absent = expectedAbsence("main-loop", "accept", "role-report", "acceptance-report", 256);
  const created = recovery("main-loop", "accept", "role-report", "acceptance-report", 256);
  const qaRead = firstPage("runbook", "runbook", true);
  const qaAbsent = qaMissing("other", "docs", "repeated-docs", "scenarios");
  writeManagedDiagnostic({ ...legacy, rawPath: "PRIVATE_PATH_CANARY" });
  writeManagedDiagnostic({ ...legacy, stage: "PRIVATE_STAGE_CANARY" });
  writeManagedDiagnostic({ ...absent, path: "PRIVATE_PATH_CANARY", hash: "PRIVATE_HASH_CANARY", requestId: "PRIVATE_REQUEST_CANARY", text: PRIVATE_BODY });
  writeManagedDiagnostic(created);
  writeManagedDiagnostic({ ...qaRead, nextLine: 2, text: PRIVATE_BODY, path: "PRIVATE_PATH_CANARY" });
  writeManagedDiagnostic({ ...qaAbsent, path: "PRIVATE_PATH_CANARY" });
  for (const invalid of [{ area: "PRIVATE_AREA_CANARY" }, { missingReads: 0 }, { missingReads: 257 }, { missingReads: 1.5 },
    { missingReads: "2" }, { rpcCode: -32004 }, { pathForm: "relative" }, { outcome: "failed", rpcCode: -32000 }]) {
    writeManagedDiagnostic({ ...absent, ...invalid });
  }
  for (const [row, invalid] of [
    [qaRead, { hasMorePages: undefined }], [qaRead, { hasMorePages: "PRIVATE_PAGE_CANARY" }],
    [qaRead, { qaInput: "PRIVATE_INPUT_CANARY" }], [qaRead, { qaLookup: "unknown" }], [qaRead, { role: "main-loop" }],
    [qaAbsent, { qaLookup: "PRIVATE_LOOKUP_CANARY" }], [qaAbsent, { qaLookup: "unknown" }],
    [qaAbsent, { hasMorePages: true }], [qaAbsent, { rpcCode: -32000 }], [created, { qaLookup: "unknown" }],
  ]) {
    writeManagedDiagnostic({ ...row, ...invalid });
  }
  assert.deepEqual(output.mock.calls.map(call => JSON.parse(call.arguments[0])), [legacy, absent, created, qaRead, qaAbsent]);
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
    assert.deepEqual(observations(events).at(-1), missing("main-loop", "scout", "scratch", "scratch"));
    mode = "regular";
    assert.equal((await write()).error, undefined);
    assert.deepEqual(observations(events).at(-1), recovery("main-loop", "scout", "scratch", "scratch"));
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
