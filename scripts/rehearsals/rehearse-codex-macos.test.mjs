import assert from "node:assert/strict";
import { it } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { EventEmitter } from "node:events";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import path from "node:path";
import { approveMacosPipelineGate, assertCodexQaGateObserved, assertIdleObservationGap, codexBacklogSource, countResidentModelStarts, hasSuccessfulRoleRecord, parseMacosRehearsalArguments, pipelineDiagnostics } from "./rehearse-codex-macos.mjs";
import { BACKLOG_ITEM } from "./pipeline/pipeline-smoke-steps.mjs";

it("gives the Codex item the Claude scenario source plus only the implementation-verifier import rule", () => {
  const source = codexBacklogSource();

  assert.ok(source.startsWith(BACKLOG_ITEM.source + " "));
  assert.equal(source.slice(BACKLOG_ITEM.source.length).trim(), "The independent implementation verifier restores the product file to the approved baseline. Use a module namespace import in tests and assert that slugWords exists inside test cases before calling it, so its absence produces an assertion failure rather than a module-load error.");
  assert.doesNotMatch(source, /U\+0085|line-terminator|non-whitespace controls/);
});

const required = ["--package", path.resolve("package"), "--templates", path.resolve("templates"), "--work", path.resolve("evidence"), "--browser-cli", path.resolve("browser/cli.js")];

it("routes only before-accept through the rehearsal evidence check", async () => {
  const calls = [];
  const expectedUpdatedAt = new Date(1);
  const input = {
    db: { boardItem: { findFirst: async () => null } },
    service: { gate: async (...args) => { calls.push(args); return { ok: true }; } },
    projectId: "fixture", userId: "owner", key: "QA-1", expectedUpdatedAt,
  };
  const gateEntry = { runId: "run", entryId: "entry" };
  await assert.rejects(approveMacosPipelineGate({ ...input,
    next: { key: "QA-1", action: "wait", on: "gate", gate: "before-accept", gateEntry },
  }), { message: "codex-qa-gate-entry" });
  assert.deepEqual(calls, []);

  await approveMacosPipelineGate({ ...input, next: { gate: "before-implement", planCommit: "plan", gateEntry } });
  assert.deepEqual(calls, [[
    "fixture", { key: "QA-1", gate: "before-implement", planCommit: "plan", gateEntry },
    { actor: "human", actorRef: "owner", channel: "web", expectedUpdatedAt },
  ]]);
});

it("requires the checked gate before accepting or reporting success", () => {
  const board = { id: "board", currentRunId: "run", acceptedAt: null };
  const approvedGate = { boardId: "board", runId: "run" };
  assert.doesNotThrow(() => assertCodexQaGateObserved({ action: "wait", node: "before-accept" }, board, null));
  for (const next of [{ action: "accept", node: "accept" }, { action: "dispatch", node: "doc-audit" }, { action: "done", node: null }]) {
    assert.throws(() => assertCodexQaGateObserved(next, board, null), { message: "codex-qa-gate-not-observed" });
    assert.doesNotThrow(() => assertCodexQaGateObserved(next, board, approvedGate));
  }
  assert.throws(() => assertCodexQaGateObserved({ action: "wait", node: "qa" }, { ...board, acceptedAt: new Date() }, null),
    { message: "codex-qa-gate-not-observed" });
});

it("cannot reuse an approved before-accept gate for another board or pipeline run in the final ledger", () => {
  const board = { id: "board", currentRunId: "run", acceptedAt: new Date() };
  const next = { action: "done", node: null };
  for (const approvedGate of [{ boardId: "board", runId: "previous" }, { boardId: "previous", runId: "run" }]) {
    assert.throws(() => assertCodexQaGateObserved(next, board, approvedGate), { message: "codex-qa-gate-not-observed" });
  }
  assert.doesNotThrow(() => assertCodexQaGateObserved(next, board, { boardId: "board", runId: "run" }));
});

it("retains recovered tool failures and repeated dispatches in successful pipeline diagnostics without exposing messages", () => {
  const events = [{ event: "model-start" }, { event: "role-briefing", agent: "feature-scout", executionMode: "step" }, { event: "role-briefing", agent: "feature-scout", executionMode: "step" }, { event: "role-tool-failed", reason: "private-detail" }, { event: "tool-refused", reason: "private-detail" }];
  const result = pipelineDiagnostics(events.map(value => JSON.stringify(value)).join("\n"), [{ agent: "feature-scout", refused: 2 }, { agent: "work-assigner", refused: 0 }]);
  assert.deepEqual(result, { mainLoopStarts: 1, roleToolFailures: 1, mainLoopToolRefusals: 1, stepRefusals: 2, roleDispatches: { "feature-scout": 2 }, additionalRoleStarts: { "feature-scout": 1 }, reviewRequired: true });
  assert.equal(pipelineDiagnostics(JSON.stringify({ event: "role-briefing", agent: "app-dev", executionMode: "commit-handoff" }), [{ agent: "app-dev", refused: 0 }]).reviewRequired, false);
  assert.doesNotMatch(JSON.stringify(result), /private-detail/);
  assert.equal(pipelineDiagnostics('', [{ refused: 0 }]).reviewRequired, false);
  assert.throws(() => pipelineDiagnostics('{"event":', []));
  assert.throws(() => pipelineDiagnostics('', [{}]));
});

it("counts actual resident model starts without counting message text and refuses damaged evidence", () => {
  const events = [{ event: "model-start", generation: 1 }, { event: "model-message", text: JSON.stringify({ event: "model-start" }) }, { event: "model-settled" }, { generation: 2, event: "model-start" }];
  const log = events.map(event => `2026-11-10T00:00:00Z ${JSON.stringify(event)}`).join("\n");
  assert.equal(countResidentModelStarts(log), 2);
  assert.equal(countResidentModelStarts("Runner started\n"), 0);
  assert.throws(() => countResidentModelStarts(log + '\n2026-11-10T00:01:00Z {"event":'));
});

it("requires accepted terminal outcomes instead of treating an owner-closed run as completed work", () => {
  const record = { agent: "work-assigner", closedAt: "2026-11-10T00:00:00Z", steps: [{ stepId: "propose", outcome: "ok", accepted: true }] };
  assert.equal(hasSuccessfulRoleRecord(record), false);
  for (const step of [{ stepId: "report", outcome: "ok", accepted: false }, { stepId: "report", outcome: "handoff", accepted: true }]) {
    assert.equal(hasSuccessfulRoleRecord({ ...record, steps: [...record.steps, step] }), false);
  }
  const complete = { ...record, steps: [...record.steps, { stepId: "report", outcome: "ok", accepted: true }] };
  assert.equal(hasSuccessfulRoleRecord(complete), true);
  assert.equal(hasSuccessfulRoleRecord({ ...complete, closedAt: null }), false);
  assert.equal(hasSuccessfulRoleRecord({ ...complete, closedAt: undefined }), false);
  for (const outcome of ["failed", "blocked"]) {
    assert.equal(hasSuccessfulRoleRecord({ ...complete, steps: [...complete.steps, { stepId: "propose", outcome, accepted: true }] }), false);
    assert.equal(hasSuccessfulRoleRecord({ ...complete, steps: [...complete.steps, { stepId: "propose", outcome, accepted: false }] }), true);
  }
  assert.equal(hasSuccessfulRoleRecord({ agent: "app-dev", closedAt: record.closedAt, steps: [{ stepId: "plan", outcome: "ok", accepted: true }] }), true);
});

it("refuses to count a suspended or discontinuous clock interval as observed idle time", () => {
  assert.doesNotThrow(() => assertIdleObservationGap(100000, 160000));
  assert.doesNotThrow(() => assertIdleObservationGap(100000, 190000));
  for (const current of [190001, 100000 + 110 * 60000, 99999, NaN, Infinity]) assert.throws(() => assertIdleObservationGap(100000, current), /interrupted/);
  assert.throws(() => assertIdleObservationGap(undefined, 160000), /interrupted/);
});

it("requires an explicit model-run decision and absolute isolated artifact inputs", () => {
  assert.throws(() => parseMacosRehearsalArguments(required), /run-models/);
  assert.throws(() => parseMacosRehearsalArguments([...required, "--run-models", "--work", path.resolve("other")]), /Invalid/);
  assert.throws(() => parseMacosRehearsalArguments(["--run-models", "--package", "relative"]), /absolute/);
  const result = parseMacosRehearsalArguments([...required, "--run-models", "--idle-minutes", "110"]);
  assert.equal(result.idleMinutes, 110);
  assert.equal(result.packageRoot, path.resolve("package"));
});

it("does not accept unbounded, negative or fractional idle observations", () => {
  for (const minutes of ["-1", "0.5", "121", "NaN", "Infinity"]) assert.throws(() => parseMacosRehearsalArguments([...required, "--run-models", "--idle-minutes", minutes]), /idle-minutes/);
});

it("separates model-free initialization from explicit eval and pipeline runs", () => {
  const init = parseMacosRehearsalArguments([...required, "--phase", "init", "--previous-package", path.resolve("previous")]);
  assert.equal(init.phase, "init");
  assert.equal(init.idleMinutes, 0);
  assert.equal(init.previousPackage, path.resolve("previous"));
  assert.equal(parseMacosRehearsalArguments([...required, "--phase", "eval", "--run-models"]).phase, "eval");
  for (const args of [["--phase", "init", "--run-models"], ["--phase", "eval"], ["--phase", "unknown"], ["--phase", "init", "--idle-minutes", "1"], ["--phase", "eval", "--run-models", "--previous-package", path.resolve("previous")]]) assert.throws(() => parseMacosRehearsalArguments([...required, ...args]));
});

it("selects one synthetic verdict and distinguishes scripted and model handoffs", () => {
  for (const verdict of ["pass", "fail", "blocked"]) {
    const scripted = parseMacosRehearsalArguments([...required, "--phase", "qa-handoff-check", "--qa-verdict", verdict]);
    const model = parseMacosRehearsalArguments([...required, "--phase", "qa-handoff", "--qa-verdict", verdict, "--run-models"]);
    assert.equal(scripted.phase, "qa-handoff-check");
    assert.equal(scripted.qaVerdict, verdict);
    assert.equal(scripted.models, false);
    assert.equal(model.phase, "qa-handoff");
    assert.equal(model.qaVerdict, verdict);
    assert.equal(model.models, true);
  }
});

it("refuses implicit model use, an unspecified verdict, and options outside the selected handoff phase", () => {
  const scripted = ["--phase", "qa-handoff-check", "--qa-verdict", "pass"];
  const model = ["--phase", "qa-handoff", "--qa-verdict", "blocked", "--run-models"];
  assert.throws(() => parseMacosRehearsalArguments([...required, "--phase", "qa-handoff-check"]), /qa-verdict/);
  assert.throws(() => parseMacosRehearsalArguments([...required, "--phase", "qa-handoff", "--run-models"]), /qa-verdict/);
  assert.throws(() => parseMacosRehearsalArguments([...required, "--phase", "qa-handoff-check", "--qa-verdict", "all"]), /qa-verdict/);
  assert.throws(() => parseMacosRehearsalArguments([...required, "--phase", "qa-handoff", "--qa-verdict", "pass"]), /run-models/);
  assert.throws(() => parseMacosRehearsalArguments([...required, ...scripted, "--run-models"]), /run-models/);
  assert.throws(() => parseMacosRehearsalArguments([...required, "--phase", "init", "--qa-verdict", "pass"]), /qa-verdict/);
  assert.throws(() => parseMacosRehearsalArguments([...required, "--run-models", "--qa-verdict", "fail"]), /qa-verdict/);
  for (const phase of [scripted, model]) {
    assert.throws(() => parseMacosRehearsalArguments([...required, ...phase, "--idle-minutes", "0"]), /idle-minutes/);
    assert.throws(() => parseMacosRehearsalArguments([...required, ...phase, "--previous-package", path.resolve("previous")]), /previous-package/);
  }
});

function macosFunction(name) {
  const source = ts.createSourceFile("caller.mjs", readFileSync(new URL("./rehearse-codex-macos.mjs", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  return { source, declaration: source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name) };
}

it("records only the requested synthetic verdict and refuses incomplete or extra QA evidence", () => {
  const { source, declaration } = macosFunction("qaHandoffSummary");
  const validate = (input, verdict, models) => JSON.parse(runInNewContext(
    `${declaration.getText(source)}\nJSON.stringify(qaHandoffSummary(JSON.parse(input), verdict, models))`,
    { isDeepStrictEqual, input: JSON.stringify(input), verdict, models },
  ));
  const scripted = { synthetic: true, driver: "scripted", verdict: "blocked", modelTurns: 0, reports: 1, reportEvents: 1, acceptedTerminals: 1,
    sameRun: true, sameEntry: true, matchesEvidence: true, distinctCommits: true, closed: true, extraRuns: 0, usageDelta: 0, accepted: false,
    auditRuns: 0, next: "wait/qa", children: 0, sessionReleased: true };
  assert.deepEqual(validate(scripted, "blocked", false), scripted);
  const model = { ...scripted, driver: "model", verdict: "pass", modelTurns: 1, next: "accept" };
  assert.deepEqual(validate(model, "pass", true), model);
  for (const difference of [{ reportEvents: 2 }, { next: "accept" }, { extraRuns: 1 }, { children: 1 }, { sessionReleased: false }, { rawReport: "private-body" }, { modelTurns: 1 }]) {
    assert.throws(() => validate({ ...scripted, ...difference }, "blocked", false), { message: "QA handoff evidence differs from the expected result" });
  }
  assert.throws(() => validate(scripted, "fail", false), { message: "QA handoff evidence differs from the expected result" });
});

function macosFinalizer() {
  const { source, declaration: main } = macosFunction("main");
  const finalizer = main.body.statements.find(node => ts.isTryStatement(node) && node.finallyBlock).finallyBlock;
  return "(async () => " + finalizer.getText(source) + ")()";
}

for (const mode of ["stopped", "runner-live", "stop-failure", "start-cleanup-failure"]) {
  it(`Codex cleanup preserves runner ownership and saves its summary on ${mode}`, async () => {
    const events = [], summary = { result: "pass", error: "original-failure" }, snapshots = [];
    const processFixture = new EventEmitter(), interrupt = () => {};
    processFixture.on("SIGINT", interrupt); processFixture.on("SIGTERM", interrupt);
    const context = { Date, summary, process: processFixture, interrupt, runnerSession: undefined, qaHandoff: false,
      stopped: mode !== "runner-live", browser: undefined, qaServer: undefined, userId: "fixture", projectId: undefined,
      serverCleanupFailed: mode === "start-cleanup-failure", databaseUrl: "fixture", work: "fixture",
      server: { stop: async () => { events.push("stop"); if (mode === "stop-failure") throw new Error("stop"); } },
      deleteFixtureUser: async () => { events.push("delete"); },
      save: () => snapshots.push(structuredClone(summary)), console: { log: () => {} },
    };
    await runInNewContext(macosFinalizer(), context);
    assert.equal(snapshots.length, 1);
    assert.equal(summary.error, "original-failure");
    assert.equal(processFixture.listenerCount("SIGINT") + processFixture.listenerCount("SIGTERM"), 0);
    assert.deepEqual(events, mode === "runner-live" ? [] : mode === "stopped" ? ["stop", "delete"] : ["stop"]);
    assert.equal(summary.result, mode === "stopped" ? "pass" : "fail");
    if (mode.includes("failure")) assert.equal(summary.cleanupError, "server-cleanup");
  });
}

const ownHeldRunner = { event: "status", session: "fixture-session", client: "codex",
  running: false, held: true, newer: false, otherSession: null, lifecycle: "stopping" };
const ownActiveRunner = { ...ownHeldRunner, running: true, held: false };
const releasedRunner = { ...ownHeldRunner, session: null, held: false, lifecycle: null, state: "stopped" };
const missingStatusField = field => Object.fromEntries(Object.entries(ownHeldRunner).filter(([key]) => key !== field));

const pipelineCleanupCases = [
  { name: "stops only the HTTP server when the same runner is already held", observations: [ownHeldRunner], stopServer: true },
  { name: "stops only the HTTP server when the same runner becomes held during polling",
    observations: [ownActiveRunner, ownHeldRunner], stopRunner: true, stopServer: true },
  { name: "rechecks the same runner after it becomes held during the stop request",
    observations: [ownActiveRunner, ownHeldRunner], stopRunner: true, stopRunnerError: true, stopServer: true },
  { name: "preserves the server when the runner is still active after the stop request fails",
    observations: [ownActiveRunner, ownActiveRunner], stopRunner: true, stopRunnerError: true },
  { name: "preserves the server when the runner was replaced during the stop request",
    observations: [ownActiveRunner, { ...ownHeldRunner, session: "foreign-session" }], stopRunner: true, stopRunnerError: true },
  { name: "preserves the server when status rechecking fails after stop fails",
    observations: [ownActiveRunner, new Error("private-status-error")], stopRunner: true, stopRunnerError: true },
  { name: "preserves the original failure when the owned HTTP server rejects shutdown",
    observations: [ownHeldRunner], stopServer: true, serverError: true },
  { name: "cleans the fixture after the same active runner stops and releases its session",
    observations: [ownActiveRunner, releasedRunner], stopRunner: true, stopServer: true, released: true },
  { name: "keeps a runner that remains active out of the held-server exception", observations: [ownActiveRunner], stopRunner: true },
  { name: "keeps a different held session untouched", observations: [{ ...ownHeldRunner, session: "foreign-session" }] },
  { name: "keeps a different session with inactive flags untouched",
    observations: [{ ...releasedRunner, session: "foreign-session" }] },
  { name: "keeps an inactive response with an unresolved lifecycle from being treated as released",
    observations: [{ ...releasedRunner, lifecycle: "stopping" }] },
  { name: "keeps inactive flags without a stopped result from being treated as released",
    observations: [{ ...releasedRunner, state: "working" }] },
  { name: "treats absent flags in an apparent release as unknown", observations: [{ event: "status", session: null }] },
  { name: "retains the HTTP server when the started session identifier is empty",
    observations: [{ ...ownHeldRunner, session: "" }], runnerSession: "" },
  { name: "keeps a replacement observed during polling untouched",
    observations: [ownActiveRunner, { ...ownHeldRunner, session: "foreign-session" }], stopRunner: true },
  { name: "retains the HTTP server when status polling fails", observations: [ownActiveRunner, new Error("private-status-error")], stopRunner: true },
  { name: "retains the HTTP server when the initial status lookup fails", observations: [new Error("private-status-error")] },
  { name: "requires an actual status event", observations: [{ ...ownHeldRunner, event: "error" }] },
  { name: "requires a Codex session", observations: [{ ...ownHeldRunner, client: "claude" }] },
  { name: "keeps a newer runner lock untouched", observations: [{ ...ownHeldRunner, newer: true }] },
  { name: "keeps a different session mode untouched", observations: [{ ...ownHeldRunner, otherSession: "watch" }] },
  ...["session", "running", "held", "newer", "otherSession"].map(field => ({
    name: `requires an explicit ${field} field for held-server cleanup`, observations: [missingStatusField(field)],
  })),
];

for (const { name, observations, stopRunner, stopRunnerError, stopServer, released, serverError, runnerSession = ownHeldRunner.session } of pipelineCleanupCases) {
  it(name, async () => {
    const events = [], snapshots = [], consoleLines = [];
    const summary = { result: "fail", stage: "verify", error: "original-failure" };
    const processFixture = new EventEmitter();
    let statusReads = 0;
    const context = {
      Date, summary, process: processFixture, interrupt: () => {}, runnerSession,
      qaHandoff: false, stopped: false, browser: undefined, qaServer: undefined, userId: "fixture", projectId: undefined,
      serverCleanupFailed: false, interrupted: false, databaseUrl: "fixture", work: "fixture",
      helper(task, args) {
        assert.equal(task, "background");
        if (args[0] === "--stop") {
          events.push("stop-runner");
          if (stopRunnerError) throw new Error("private-stop-error");
          return;
        }
        assert.equal(args[0], "--status");
        const status = observations[Math.min(statusReads++, observations.length - 1)];
        if (status instanceof Error) throw status;
        return status;
      },
      delay: async () => {},
      server: { stop: async () => { events.push("stop-server"); if (serverError) throw new Error("private-server-error"); } },
      deleteFixtureUser: async () => { events.push("delete-fixture"); },
      save: () => snapshots.push(structuredClone(summary)),
      console: { log: line => consoleLines.push(JSON.parse(line)) },
    };

    await runInNewContext(macosFinalizer(), context);

    assert.deepEqual(events, [
      ...(stopRunner ? ["stop-runner"] : []),
      ...(stopServer ? ["stop-server"] : []),
      ...(released ? ["delete-fixture"] : []),
    ]);
    assert.equal(snapshots.length, 1);
    assert.equal(summary.runnerStopped, Boolean(released));
    assert.equal(summary.result, "fail");
    assert.equal(summary.error, "original-failure");
    assert.equal(summary.cleanupError, serverError ? "server-cleanup" : undefined);
    assert.equal(processFixture.exitCode, released ? undefined : 1);
    assert.equal(consoleLines.length, 1);
    assert.equal(consoleLines[0].runnerStopped, Boolean(released));
    assert.equal(consoleLines[0].result, "fail");
    assert.doesNotMatch(JSON.stringify([snapshots, consoleLines]), /private-(status|stop|server)-error/);
  });
}

for (const [failure, reason] of [[null, undefined], ["runner", "qa-runner-cleanup"], ["server", "server-cleanup"], ["user", "fixture-cleanup"], ["project", "fixture-cleanup"], ["query", "fixture-cleanup"]]) {
  it(`requires confirmed QA fixture and runner cleanup with ${failure ?? "no failure"}`, async () => {
    const events = [], summary = { result: "pass", fixtureCleaned: false }, snapshots = [], consoleLines = [];
    const processFixture = new EventEmitter();
    const context = { Date, summary, process: processFixture, interrupt: () => {}, runnerSession: undefined, qaHandoff: true,
      qaFixtureReady: true, stopped: failure !== "runner", browser: undefined, qaServer: undefined, userId: "fixture", projectId: "project",
      serverCleanupFailed: false, interrupted: false, databaseUrl: "fixture-db", work: "fixture",
      server: { stop: async () => { events.push("stop"); if (failure === "server") throw new Error("private-server-detail"); } },
      deleteFixtureUser: async () => { events.push("delete"); },
      withPrisma: async check => {
        events.push("inspect");
        if (failure === "query") throw new Error("private-db-detail");
        return check({ user: { count: async () => Number(failure === "user") }, project: { count: async () => Number(failure === "project") } });
      },
      save: () => snapshots.push(structuredClone(summary)), console: { log: line => consoleLines.push(line) },
    };
    await runInNewContext(macosFinalizer(), context);
    assert.equal(snapshots.length, 1);
    assert.deepEqual(events, ["server", "runner"].includes(failure) ? ["stop"] : ["stop", "delete", "inspect"]);
    assert.equal(summary.fixtureCleaned, failure === null);
    assert.equal(summary.runnerStopped, failure !== "runner" && failure !== "server");
    assert.equal(summary.result, failure === null ? "pass" : "fail");
    assert.equal(summary.cleanupError, reason);
    assert.equal(processFixture.exitCode, failure === null ? undefined : 1);
    assert.doesNotMatch(JSON.stringify([summary, consoleLines]), /private-(server|db)-detail/);
  });
}

for (const firstWriteFails of [false, true]) {
  it(`keeps private QA failure diagnostics and still cleans the fixture when the early write ${firstWriteFails ? "fails" : "succeeds"}`, async () => {
    const events = [], snapshots = [], consoleLines = [];
    const qaDiagnostics = { driver: "model", ledger: { reports: 1, acceptedTerminals: 0, closed: false } };
    const summary = { result: "fail", stage: "qa-handoff", error: "qa-rehearsal-qa-handoff", fixtureCleaned: false, qaDiagnostics };
    const processFixture = new EventEmitter();
    const context = { Date, summary, process: processFixture, interrupt: () => {}, runnerSession: undefined, qaHandoff: true,
      qaFixtureReady: true, stopped: true, browser: undefined, qaServer: undefined, userId: "fixture", projectId: "project",
      serverCleanupFailed: false, interrupted: false, databaseUrl: "fixture-db", work: "fixture",
      server: { stop: async () => { events.push("stop"); } },
      deleteFixtureUser: async () => { events.push("delete"); },
      withPrisma: async check => check({ user: { count: async () => 0 }, project: { count: async () => 0 } }),
      save: () => {
        events.push("save");
        if (firstWriteFails && events.length === 1) throw new Error("private storage error");
        snapshots.push(structuredClone(summary));
      },
      console: { log: line => consoleLines.push(JSON.parse(line)) },
    };
    await runInNewContext(macosFinalizer(), context);
    assert.deepEqual(events, ["save", "stop", "delete", "save"]);
    assert.equal(snapshots.length, firstWriteFails ? 1 : 2);
    assert.deepEqual(snapshots.at(0).qaDiagnostics, qaDiagnostics);
    assert.deepEqual(snapshots.at(-1).qaDiagnostics, qaDiagnostics);
    assert.equal(snapshots.at(-1).result, "fail");
    assert.equal(snapshots.at(-1).fixtureCleaned, true);
    assert.equal(snapshots.at(-1).runnerStopped, true);
    assert.equal(snapshots.at(-1).error, "qa-rehearsal-qa-handoff");
    assert.equal(Object.hasOwn(consoleLines.at(-1), "qaDiagnostics"), false);
    assert.doesNotMatch(JSON.stringify(consoleLines), /private storage error/);
  });
}

it("counts only the completed item's single bound audit even when scouting follows it", () => {
  const audit = { agent: "doc-auditor", closedAt: new Date(), key: null, pipelineRunId: "item", pipelineEntryId: "audit",
    revision: 2, stepId: "report", steps: [{ stepId: "report", outcome: "ok", accepted: true, receiptRevision: 1 }] };
  const pipeline = { id: "item", node: "scout", closedAt: new Date() };
  const observed = { runId: "item", slotId: "doc-audit", entryId: "audit" };
  const context = { pipeline, auditCount: 1, completions: 1, observed };
  assert.equal(hasSuccessfulRoleRecord(audit, context), true);
  assert.equal(hasSuccessfulRoleRecord(audit, { ...context, observed: null }), true);
  for (const change of [{ pipelineRunId: null, pipelineEntryId: null }, { pipelineRunId: "other" },
    { pipelineEntryId: "other" }, { revision: 3 }, { key: "A" }]) {
    const altered = { ...audit, ...change };
    assert.equal(hasSuccessfulRoleRecord(altered, context), false);
  }
  for (const change of [{ auditCount: 2 }, { completions: 0 }, { completions: 2 }, { pipeline: { ...pipeline, closedAt: null } }]) {
    assert.equal(hasSuccessfulRoleRecord(audit, { ...context, ...change }), false);
  }
});
