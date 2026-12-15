import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { it } from "node:test";
import { ResidentRunUnsettled, runResident } from "./background.mjs";
import { createCodexExecution } from "./codex-main-loop.mjs";
import { atomicWrite, guardLegacyReclaim, LEGACY_RECLAIM_GUARD, readState, recordedChildren, startSession, stateFiles } from "./local-session.mjs";

const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
async function fixture(t, options = {}) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "resident-main-loop-test-")), scratch = [];
  t.after(() => { rmSync(root, { recursive: true }); for (const folder of scratch) rmSync(folder, { recursive: true }); });
  const git = (...args) => execFileSync("git", args, { cwd: root, windowsHide: true, stdio: "pipe" });
  git("init", "-q", "--initial-branch=fixture"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.test");
  writeFileSync(path.join(root, "source.txt"), "test"); git("add", "."); git("commit", "-qm", "baseline");
  const binding = { root, server: "http://127.0.0.1:1", project: "test", configHash: "a".repeat(64), tokenHash: "b".repeat(64) };
  const files = stateFiles(path.join(root, ".git/harness"));
  const started = await startSession(files, binding, { client: "codex", commit: true, propose: false });
  const owned = readState(files); owned.lock.mode = "resident";
  if (options.poller) owned.lock.poller = options.poller;
  atomicWrite(files.lock, guardLegacyReclaim(owned.lock));
  mkdirSync(path.join(root, "docs/harness"), { recursive: true });
  const verifier = { path: "fixture/SKILL.md", checksum: "fixture" }; writeFileSync(path.join(root, "docs/harness/codex-package.json"), JSON.stringify({ verifier }));
  const startedTurn = deferred(), records = [], servers = [], threadStarts = [], turnStarts = [], fileOptions = [], counts ={ file: 0, fileClosed: 0, bridge: 0, bridgeClosed: 0, spawned: 0, interrupted: 0, closed: 0, tools: 0 };
  let policyRefusal;
  const fail = at => { if (options.fail === at) throw new Error("Injected " + at); };
  const runtime = {
    verifierPackage: () => verifier, stageVerifierPackage: (_verifier, directory) => { scratch.push(directory); return { ...verifier, path: path.join(directory, ".agents/skills/verifier/SKILL.md") }; },
    createRoleFiles: (_filesystem, agent, options) => { counts.file++; fileOptions.push({ agent, options }); return { close: async () => { counts.fileClosed++; } }; },
    installedRoleRuntime: () => ({}), verifyRoleRuntime: async () => { fail("native"); },
    createRoleCommandBackend: async ({ fileBroker }, lifecycle) => { fail("commands"); options.onCommandLifecycle?.(lifecycle); return fileBroker; },
    createMainLoopTools: async context => { fail("inventory"); counts.tools++; options.onTools?.(context); return { tools: [{ name: "pipeline_next" }] }; },
    createMainLoopBridge: async (_tools, _signal, record, onRefusal) => { options.onRecord?.(record); policyRefusal = onRefusal; counts.bridge++; return { url: "http://fixture", close: async () => { await options.beforeBridgeClose?.(); counts.bridgeClosed++; } }; },
    codexExecutable: () => ({ executable: "test", prefix: [] }), inspectHostPolicy: async () => { fail("policy"); return []; },
    spawn: () => { counts.spawned++; return { pid: process.pid, stdin: new PassThrough() }; },
    assertRolePolicy: () => { fail("effective"); }, verifyRoleExecution: async () => {},
    createAppServer: () => {
      const server = { closed: false, listeners: new Set(),
        emit(status = "completed") { for (const listener of this.listeners) listener({ method: "turn/completed", params: { threadId: "thread-" + servers.length, turn: { id: "turn", status } } }); },
        request: async function (method, params) {
          if (method === "initialize") { fail("initialize"); return {}; }
          if (method === "config/read") return { config: {} };
          if (method === "skills/list") return { data: [] };
          if (method === "thread/start") { fail("thread"); threadStarts.push(params); return { thread: { id: "thread-" + servers.length } }; }
          if (method === "turn/start") {
            turnStarts.push(params);
            startedTurn.resolve();
            if (options.startGate) await options.startGate.promise;
            return options.missingTurnId ? {} : { turn: { id: "turn" } };
          }
          if (method === "turn/interrupt") { counts.interrupted++; this.emit(options.interruptStatus ?? "interrupted"); return {}; }
          throw new Error("Unexpected method " + method);
        }, close: async function () { counts.closed++; this.closed = true; },
      };
      servers.push(server); return server;
    },
  };
  if (options.recovery) runtime.createQaHandoffRecovery = () => options.recovery;
  const execution = createCodexExecution({ input: { binding, config: { project: { slug: "test" }, workspaces: [] } }, files, session: started.session, branch: "fixture",
    beat: options.beat ?? (async () => ({ kind: "ok", paused: false, stop: null })), record: event => records.push(event),
    now: options.now, runLimit: options.runLimit, poller: options.poller }, runtime);
  return { execution, counts, records, servers, threadStarts, turnStarts, fileOptions, files, startedTurn, git, root, refusePolicy: () => policyRefusal() };
}

it("gives the resident the absolute runbook read path and enables correction without changing the commit path convention", async t => {
  const diagnostic = { event: "file-read-diagnostic", role: "main-loop", stage: "unknown", target: "runbook", pathForm: "absolute", rpcCode: -32004, outcome: "failed", area: "docs-harness", missingReads: 1 };
  const acceptanceReads = [];
  const f = await fixture(t, {
    onTools: context => acceptanceReads.push(context.residentAcceptanceReads),
    onRecord: record => {
      record({ ...diagnostic, path: "PRIVATE_PATH_CANARY" });
      record({ ...diagnostic, stage: "PRIVATE_STAGE_CANARY" });
    },
  });
  const cycle = f.execution.start({ generation: 1 });
  while (!f.records.some(value => value.event === "model-start")) await new Promise(resolve => setImmediate(resolve));
  f.servers.at(-1).emit();
  assert.equal(f.execution.classify(await cycle.done).outcome, "success");

  assert.deepEqual(f.fileOptions, [{ agent: "main-loop", options: { correctReadPath: true } }]);
  assert.deepEqual(acceptanceReads, [true]);
  assert.match(f.threadStarts[0].developerInstructions, /supplied runbook absolute path unchanged to role_file_read/);
  assert.match(f.threadStarts[0].developerInstructions, /resident_commit.+providing repository-relative paths and observed file hashes/);
  assert.match(f.threadStarts[0].developerInstructions, /4096 UTF-16 code units.+role_file_write.+short Node command.+STAGEKEEPER_ROLE_SCRATCH/);
  assert.match(f.threadStarts[0].developerInstructions, /confirmed permitted absolute directory.+nextOffset/);
  assert.match(f.threadStarts[0].developerInstructions, /acceptance report[^.]*parent/i);
  assert.match(f.threadStarts[0].developerInstructions, /For an existing report, use the returned hash/);
  const prompt = JSON.parse(f.turnStarts[0].input[0].text);
  assert.equal(prompt.runbook, path.join(f.root, "docs/harness/codex-runbook.md"));
  assert.match(prompt.instruction, /supplied absolute runbook path unchanged with role_file_read/);
  assert.deepEqual(f.records.filter(value => value.event === "file-read-diagnostic"), [diagnostic]);
});

it("records one fixed native settlement diagnostic in the resident generation without counting it as a refusal", async t => {
  const event = { event: "macos-command-settlement", phase: "settlement", systemCode: "ENOSPC", outcome: "settled" };
  const f = await fixture(t, { onCommandLifecycle(lifecycle) {
    lifecycle.onMacosCommandDiagnostic({ ...event, command: "PRIVATE_COMMAND", path: "PRIVATE_PATH", generation: 500 });
    lifecycle.onMacosCommandDiagnostic({ ...event, outcome: "PRIVATE_OUTCOME" });
  } });
  const cycle = f.execution.start({ generation: 8 });
  while (!f.records.some(value => value.event === "model-start")) await new Promise(resolve => setImmediate(resolve));
  f.servers.at(-1).emit();
  assert.equal(f.execution.classify(await cycle.done).outcome, "success");
  assert.deepEqual(f.records.filter(value => value.event === "macos-command-settlement"), [{ ...event, generation: 8 }]);
  assert.equal(f.records.some(value => value.event === "tool-refused"), false);
});

it("rebuilds the role transport diagnostic without treating it as a resident refusal", async t => {
  const event = { event: "role-transport-diagnostic", role: "dev", firstCause: "ownership-check", systemCode: null,
    ownership: { phase: "state-write", target: "lock", systemCode: "ENOSPC" }, monitorTerminationRequested: true,
    exitCode: null, exitSignal: "SIGTERM", turnStartRequested: true, turnStarted: true, matchingTerminal: false };
  const f = await fixture(t, { onTools(context) {
    context.record({ ...event, role: "private-specialist", generation: 500, session: "PRIVATE_SESSION", pid: 12345,
      ownership: { ...event.ownership, path: "PRIVATE_PATH", errorKind: "PRIVATE_ERROR" } });
    context.record({ ...event, firstCause: "PRIVATE_CAUSE" });
    context.record({ ...event, turnStarted: "PRIVATE_TURN" });
  } });
  const cycle = f.execution.start({ generation: 8 });
  await f.startedTurn.promise;
  f.servers.at(-1).emit();
  assert.equal(f.execution.classify(await cycle.done).outcome, "success");
  assert.deepEqual(f.records.filter(value => value.event === event.event), [event]);
  assert.equal(f.records.some(value => value.event === "tool-refused"), false);
});

it("tells the main loop to keep and run a mutation table in its own round before every plan-verifier dispatch", async t => {
  const f = await fixture(t);
  const cycle = f.execution.start({ generation: 1 });
  while (!f.records.some(value => value.event === "model-start")) await new Promise(resolve => setImmediate(resolve));
  f.servers.at(-1).emit();
  await cycle.done;

  const instructions = f.threadStarts[0].developerInstructions;
  assert.match(instructions, /run each selected path the way plan-verifier would/);
  assert.match(instructions, /For path 5, keep a mutation table in the plan's Tests section: one row per Source sentence and per Covered behavior, one column per kind of implementer mistake/);
  assert.match(instructions, /two steps swapped, or a step applied per part instead of once; a wrong operator or built-in/);
  assert.match(instructions, /in each cell one mutant and the test that kills it, or why that kind does not apply/);
  assert.match(instructions, /Never key a mutant to a constant taken from the tested inputs\. Run every listed mutant in a scratch harness\./);
  assert.match(instructions, /Your own round is the main loop's step, not a role's work\. Dispatch plan-verifier only when every listed mutant dies and your round finds nothing else\./);
  assert.match(instructions, /After a pass that reports defects, revise the plan that way, run your own round again on the revised plan, and dispatch plan-verifier only when it finds nothing\./);
  assert.doesNotMatch(instructions, /revise the plan that way and dispatch plan-verifier again/);
  assert.match(instructions, /Use resident_git for HEAD, approved-plan and recorded report evidence; a report commit opens only its recorded path\./);
});

it("starts fresh serial native contexts and settles each child before the next generation", async t => {
  const f = await fixture(t);
  for (const generation of [1, 2]) {
    const cycle = f.execution.start({ generation });
    assert.throws(() => f.execution.start({ generation: generation + 1 }), /already active/);
    while (f.records.filter(value => value.event === "model-start").length < generation) await new Promise(resolve => setImmediate(resolve));
    f.servers.at(-1).emit();
    const result = await cycle.done; assert.equal(f.execution.classify(result).outcome, "success");
    assert.deepEqual(readState(f.files).lock.children, [LEGACY_RECLAIM_GUARD]);
  }
  assert.deepEqual(f.records.filter(value => value.event === "model-start").map(value => value.threadId), ["thread-1", "thread-2"]);
  assert.equal(f.counts.closed, 2); assert.equal(f.counts.fileClosed, 2); assert.equal(f.counts.bridgeClosed, 2);
});

it("interrupts exactly once when ownership is lost before turn acknowledgement and rejects late success", async t => {
  const startGate = deferred(), f = await fixture(t, { startGate }), cycle = f.execution.start({ generation: 1 });
  await f.startedTurn.promise;
  f.execution.observeLease({ kind: "replaced" }); cycle.end("stop"); cycle.end("timeout");
  startGate.resolve();
  const result = await cycle.done;
  assert.equal(f.counts.interrupted, 1); assert.equal(result.terminal, "interrupted"); assert.equal(f.execution.classify(result).outcome, "cancelled");
  f.servers[0].emit("completed");
  assert.equal(f.execution.classify(result).outcome, "cancelled"); assert.deepEqual(readState(f.files).lock.children, [LEGACY_RECLAIM_GUARD]);
});

for (const terminal of ["interrupted", "completed"]) it(`keeps a fatal tool refusal failed when the terminal is ${terminal}`, async t => {
  const f = await fixture(t, { interruptStatus: terminal }), cycle = f.execution.start({ generation: 1 });
  while (!f.records.some(value => value.event === "model-start")) await new Promise(resolve => setImmediate(resolve));
  f.refusePolicy(); f.refusePolicy(); cycle.end("stop");
  const result = await cycle.done;
  assert.equal(result.endedFor, "policy"); assert.equal(result.terminal, terminal);
  assert.equal(f.execution.classify(result).outcome, "error"); assert.equal(f.counts.interrupted, 1);
  assert.equal(f.counts.closed, 1); assert.equal(f.counts.bridgeClosed, 1); assert.equal(f.counts.fileClosed, 1);
  assert.deepEqual(readState(f.files).lock.children, [LEGACY_RECLAIM_GUARD]);
});

for (const fail of ["native", "commands", "inventory", "policy", "initialize", "effective", "thread"]) it(`cleans partial main-loop acquisition after ${fail} without starting a model`, async t => {
  const f = await fixture(t, { fail }), result = await f.execution.start({ generation: 1 }).done;
  assert.equal(result.failed, true); assert.equal(f.execution.classify(result).outcome, "error");
  assert.equal(f.records.some(value => value.event === "model-start"), false); assert.deepEqual(readState(f.files).lock.children, [LEGACY_RECLAIM_GUARD]);
  assert.equal(f.counts.fileClosed, f.counts.file); assert.equal(f.counts.bridgeClosed, f.counts.bridge); assert.equal(f.counts.closed, f.counts.spawned);
});

it("refuses a changed branch before any runtime acquisition", async t => {
  const f = await fixture(t); f.git("switch", "-qc", "another");
  const result = await f.execution.start({ generation: 1 }).done;
  assert.equal(result.failed, true); assert.equal(f.counts.file, 0); assert.equal(f.counts.spawned, 0);
});

const onceThroughEventLoop = () => new Promise(resolve => setImmediate(resolve));

async function recoveryFixture(t, disturbance) {
  const bridgeClosing = deferred(), releaseBridge = deferred(), managedOverviews = [];
  const runLimit = 231_000, resumed = [], saves = [], starts = [];
  let clock = 500, paused = false, life = "active", pending = false, toolsContext, originalRemaining, handle;
  const recovery = {
    pending: () => pending,
    async begin(_evidence, io) {
      originalRemaining = io.remaining();
      pending = true;
      if (["timeout", "timeout-reconcile"].includes(disturbance)) handle.end("timeout");
      const deferred = io.defer({ reconcile: disturbance === "timeout-reconcile" });
      if (!deferred) pending = false;
      throw new Error("Fixture generation deferred");
    },
    async resume(io) {
      await io.guard({ remote: true });
      assert.equal(f.counts.closed, 1);
      assert.equal(f.counts.bridgeClosed, 1);
      assert.equal(f.counts.fileClosed, 1);
      assert.deepEqual(recordedChildren(readState(f.files).lock), []);
      pending = false;
      resumed.push({ remaining: io.remaining(), generation: starts.length });
      if (disturbance === "unconfirmed") throw new Error("Fixture could not confirm report closure");
    },
    cancel() { pending = false; },
  };
  const beat = async () => ({ kind: "ok", paused, stop: null });
  const f = await fixture(t, { recovery, runLimit, now: () => clock, beat, poller: { pid: process.pid, nonce: "resident-test-poller" },
    onTools: context => { toolsContext = context; },
    async beforeBridgeClose() { bridgeClosing.resolve(); await releaseBridge.promise; if (disturbance === "transport") throw new Error("Bridge closure unconfirmed"); } });
  f.git("add", "."); f.git("commit", "-qm", "install fixture");
  const deps = {
    execution: {
      ...f.execution,
      start(options) { starts.push(options); handle = f.execution.start(options); return handle; },
    },
    overview: async () => {
      managedOverviews.push(starts.length);
      if (starts.length) life = "stopping";
      return { items: [{ key: "K-1", node: "qa", action: "dispatch", agent: "qa-verifier" }], head: null };
    },
    lifecycle: async () => life,
    beat, now: () => clock, branch: () => f.git("branch", "--show-current").toString().trim(),
    tree: () => ({ branch: deps.branch(), current: deps.branch(), dirty: f.git("status", "--porcelain").toString().trim().split("\n").filter(Boolean) }),
    sleep: onceThroughEventLoop, log: () => {}, notify: () => {}, save: state => saves.push(state),
  };
  const run = runResident({ branch: "fixture", runLimit }, deps);
  void run.catch(() => {});
  const started = Promise.race([f.startedTurn.promise, run.then(() => assert.fail("Resident stopped before first model turn"))]);
  await started;
  clock += runLimit - 107_000;
  await assert.rejects(Promise.resolve().then(() => toolsContext.recoverQaHandoff({})), /Fixture generation deferred/);
  await bridgeClosing.promise;
  try {
    assert.equal(f.execution.hasQaRecovery(), false);
    assert.equal(starts.length, 1);
    assert.deepEqual(managedOverviews, [0]);
    assert.deepEqual(resumed, []);
    if (disturbance === "paused") paused = true;
    if (disturbance === "stop") life = "stopping";
    if (disturbance === "branch") f.git("switch", "-qc", "switched");
    if (disturbance === "dirty") writeFileSync(path.join(f.root, "source.txt"), "owner edit");
    if (disturbance === "poller") {
      const state = readState(f.files);
      state.lock.poller = { ...state.lock.poller, nonce: "other-poller" };
      atomicWrite(f.files.lock, state.lock);
    }
    if (disturbance === "child") {
      const state = readState(f.files);
      state.lock.children.push({ pid: process.pid, nonce: "unsettled-child" });
      atomicWrite(f.files.lock, state.lock);
    }
  } finally { releaseBridge.resolve(); }
  return { f, run, resumed, saves, starts, managedOverviews, originalRemaining };
}

it("uses one targetless follow-up at 107 seconds only after the interrupted generation settles", async t => {
  const result = await recoveryFixture(t);
  assert.equal(await result.run, "owner");
  assert.equal(result.originalRemaining, 107_000);
  assert.deepEqual(result.starts, [{ generation: 1 }, { generation: 2, qaRecovery: true }]);
  assert.deepEqual(result.resumed, [{ remaining: 231_000, generation: 2 }]);
  assert.deepEqual(result.managedOverviews, [0, 2]);
  assert.equal(result.f.counts.spawned, 1);
  assert.equal(result.f.counts.interrupted, 1);
  assert.equal(result.saves.some(state => state.failures !== 0), false);
  assert.equal(result.saves.filter(state => state.lastResult?.includes("deferred")).length > 0, true);
});

for (const disturbance of ["paused", "stop", "branch", "dirty", "poller", "child", "transport"]) {
  it(`discards a private QA follow-up when ${disturbance} prevents safe resume`, async t => {
    const result = await recoveryFixture(t, disturbance);
    if (["child", "transport"].includes(disturbance)) await assert.rejects(result.run, ResidentRunUnsettled);
    else assert.equal(await result.run, disturbance === "stop" ? "owner" : "error");
    assert.equal(result.f.execution.hasQaRecovery(), false);
    assert.deepEqual(result.resumed, []);
    assert.deepEqual(result.managedOverviews, [0]);
    assert.equal(result.f.counts.spawned, 1);
  });
}

it("stops an uncertain recovery outcome without recording completion or polling for ordinary work", async t => {
  const result = await recoveryFixture(t, "unconfirmed");
  assert.equal(await result.run, "error");
  assert.equal(result.resumed.length, 1);
  assert.deepEqual(result.managedOverviews, [0]);
  assert.equal(result.saves.at(-1).lastResult, "QA report continuation needs attention.");
  assert.equal(result.f.execution.hasQaRecovery(), false);
});

for (const reconciliation of [false, true]) {
  it(`preserves the timeout disposition with reconciliation ${reconciliation ? "requested" : "unavailable"}`, async t => {
    const result = await recoveryFixture(t, reconciliation ? "timeout-reconcile" : "timeout");
    assert.equal(await result.run, reconciliation ? "owner" : "error");
    assert.equal(result.f.records.find(event => event.event === "model-settled").endedFor, "timeout");
    assert.equal(result.resumed.length, reconciliation ? 1 : 0);
    if (reconciliation) assert.ok(result.saves.some(state => /deferred after the time limit/.test(state.lastResult)));
  });
}

it("retains the main-loop child when a terminal arrives without a matching turn acknowledgement", async t => {
  const startGate = deferred(), f = await fixture(t, { startGate, missingTurnId: true });
  const cycle = f.execution.start({ generation: 1 });
  await f.startedTurn.promise;
  f.servers[0].emit();
  startGate.resolve();
  await assert.rejects(cycle.done, /child termination unconfirmed/);
  assert.equal(recordedChildren(readState(f.files).lock).length, 1);
  assert.equal(f.execution.hasQaRecovery(), false);
});
