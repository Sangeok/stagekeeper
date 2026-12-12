import assert from "node:assert/strict";
import { it } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { EventEmitter } from "node:events";
import ts from "typescript";
import path from "node:path";
import { assertIdleObservationGap, codexBacklogSource, countResidentModelStarts, hasSuccessfulRoleRecord, parseMacosRehearsalArguments, pipelineDiagnostics } from "./rehearse-codex-macos.mjs";
import { BACKLOG_ITEM } from "./pipeline/pipeline-smoke-steps.mjs";

it("gives the Codex item the Claude scenario source plus only the implementation-verifier import rule", () => {
  const source = codexBacklogSource();

  assert.ok(source.startsWith(BACKLOG_ITEM.source + " "));
  assert.equal(source.slice(BACKLOG_ITEM.source.length).trim(), "The independent implementation verifier restores the product file to the approved baseline. Use a module namespace import in tests and assert that slugWords exists inside test cases before calling it, so its absence produces an assertion failure rather than a module-load error.");
  assert.doesNotMatch(source, /U\+0085|line-terminator|non-whitespace controls/);
});

const required = ["--package", path.resolve("package"), "--templates", path.resolve("templates"), "--work", path.resolve("evidence"), "--browser-cli", path.resolve("browser/cli.js")];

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

for (const mode of ["stopped", "runner-live", "stop-failure", "start-cleanup-failure"]) {
  it(`Codex cleanup preserves runner ownership and saves its summary on ${mode}`, async () => {
    const source = ts.createSourceFile("caller.mjs", readFileSync(new URL("./rehearse-codex-macos.mjs", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
    const main = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "main");
    const finalizer = main.body.statements.find(node => ts.isTryStatement(node) && node.finallyBlock).finallyBlock;
    const events = [], summary = { result: "pass", error: "original-failure" }, snapshots = [];
    const processFixture = new EventEmitter(), interrupt = () => {};
    processFixture.on("SIGINT", interrupt); processFixture.on("SIGTERM", interrupt);
    const context = { Date, summary, process: processFixture, interrupt, runnerSession: undefined,
      stopped: mode !== "runner-live", browser: undefined, qaServer: undefined, userId: "fixture", projectId: undefined,
      serverCleanupFailed: mode === "start-cleanup-failure", databaseUrl: "fixture", work: "fixture",
      server: { stop: async () => { events.push("stop"); if (mode === "stop-failure") throw new Error("stop"); } },
      deleteFixtureUser: async () => { events.push("delete"); },
      save: () => snapshots.push(structuredClone(summary)), console: { log: () => {} },
    };
    await runInNewContext("(async () => " + finalizer.getText(source) + ")()", context);
    assert.equal(snapshots.length, 1);
    assert.equal(summary.error, "original-failure");
    assert.equal(processFixture.listenerCount("SIGINT") + processFixture.listenerCount("SIGTERM"), 0);
    assert.deepEqual(events, mode === "runner-live" ? [] : mode === "stopped" ? ["stop", "delete"] : ["stop"]);
    assert.equal(summary.result, mode === "stopped" ? "pass" : "fail");
    if (mode.includes("failure")) assert.equal(summary.cleanupError, "server-cleanup");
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
