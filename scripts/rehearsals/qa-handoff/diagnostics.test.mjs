import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createQaDiagnostics } from "./diagnostics.mjs";
import { liveReportDriver } from "./live-driver.mjs";

const read = { event: "qa-agent-next", operation: "read", stage: "arguments", reason: "installation", transportAttempted: false };
const close = { event: "qa-agent-next", operation: "close", stage: "response", reason: "receipt", transportAttempted: true };
const toolFailed = tool => ({ event: "role-tool-failed", tool, reason: "private failure /tmp/fail.txt" });

test("distinguishes local refusals, transport attempts and response refusals without retaining payloads", () => {
  const diagnostics = createQaDiagnostics(true);
  const { record } = diagnostics.wrapRole({});
  const privateFields = { args: { token: "hu_secret" }, id: "private-id", url: "http://private.invalid", error: "private failure" };
  assert.deepEqual(diagnostics.summary.agentNext, { observed: null, omitted: null, calls: [] });
  record({ ...read, ...privateFields }, true);
  record({ ...close, ...privateFields });
  record({ ...read, stage: "transport", reason: "protocol", transportAttempted: true });
  record({ ...read, stage: "private-stage", operation: "private-operation", reason: "private-reason", transportAttempted: "private" });
  record({ get event() { throw new Error("private failure"); } });
  assert.deepEqual(diagnostics.summary.agentNext, { observed: 4, omitted: 0, calls: [
    { ordinal: 1, operation: "read", stage: "arguments", reason: "installation", transportAttempted: false, expectedRefusal: null },
    { ordinal: 2, operation: "close", stage: "response", reason: "receipt", transportAttempted: true, expectedRefusal: null },
    { ordinal: 3, operation: "read", stage: "transport", reason: "protocol", transportAttempted: true, expectedRefusal: null },
    { ordinal: 4, operation: null, stage: null, reason: "unknown", transportAttempted: null, expectedRefusal: null },
  ] });
  assert.doesNotMatch(JSON.stringify(diagnostics.summary), /private|hu_secret/);
});

test("bounds the call records and tags intentional scripted refusals", () => {
  const diagnostics = createQaDiagnostics(false);
  const { record } = diagnostics.wrapRole({});
  record(read, true);
  record({ ...close, stage: "complete", reason: "ok" }, false);
  record(toolFailed("report_submit"), true);
  record(toolFailed("agent_next"), false);
  for (let call = 0; call < 120; call++) record(read, true);
  const { driver, agentNext } = diagnostics.summary;
  assert.equal(driver, "scripted");
  assert.equal(agentNext.observed, 122);
  assert.equal(agentNext.calls.length, 32);
  assert.equal(agentNext.omitted, 90);
  assert.equal(agentNext.calls.at(0).expectedRefusal, true);
  assert.equal(agentNext.calls.at(1).expectedRefusal, false);
  assert.equal(agentNext.calls.at(-1).ordinal, 32);
  assert.equal(diagnostics.summary.roleToolFailures.expected, 1);
});

test("records only fixed recovery outcomes and counts only observed role failures until settlement", async () => {
  const diagnostics = createQaDiagnostics(true);
  const operations = diagnostics.wrapRole({ beforeQaReportTurn: async () => {}, qaReportSettled: () => {} });
  diagnostics.recordRecovery({ event: "qa-handoff-recovery", stage: "deferred", reason: "report" });
  assert.deepEqual(diagnostics.summary.recovery, { deferred: true, stage: "deferred", reason: "report" });
  operations.record(toolFailed("report_submit"));
  operations.record(toolFailed("agent_next"), true);
  diagnostics.recordRecovery({ event: "qa-handoff-recovery", stage: "stopped", reason: "private data" });
  assert.deepEqual(diagnostics.summary.roleToolFailures, { total: 2, reportSubmit: 1, agentNext: 1, other: null, expected: null });
  assert.deepEqual(diagnostics.summary.recovery, { deferred: true, stage: "stopped", reason: "unknown" });
  assert.deepEqual(diagnostics.summary.role, { dispatched: true, turnAuthorized: false, settled: false });

  await operations.beforeQaReportTurn();
  operations.qaReportSettled();
  assert.deepEqual(diagnostics.summary.role, { dispatched: true, turnAuthorized: true, settled: true });
  assert.deepEqual(diagnostics.summary.roleToolFailures, { total: 2, reportSubmit: 1, agentNext: 1, other: 0, expected: null });
  assert.deepEqual(diagnostics.summary.agentNext, { observed: 0, omitted: 0, calls: [] });
  assert.doesNotMatch(JSON.stringify(diagnostics.summary), /private/);
});

test("retains a live role refusal even if the dispatch returns a closed receipt", async t => {
  const scratch = mkdtempSync(join(realpathSync.native(tmpdir()), "harness-role-diagnostic-test-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const diagnostics = createQaDiagnostics(true);
  const operations = diagnostics.wrapRole({ beforeQaReportTurn: async () => {}, qaReportSettled: () => {} });
  const driver = liveReportDriver({
    createRoleFiles() {},
    async dispatchFreshRole(_input, _files, _session, _dispatch, role) {
      role.createRoleFiles({ [scratch]: "write" }, "qa-verifier");
      await role.beforeQaReportTurn();
      role.record(read);
      role.record(toolFailed("agent_next"));
      role.qaReportSettled();
      return { done: true };
    },
  });
  await assert.rejects(driver.dispatch({}, {}, {}, {}, operations), /turn or settlement/);
  assert.doesNotThrow(driver.cleanup);
  assert.equal(diagnostics.summary.roleToolFailures.agentNext, 1);
  assert.equal(diagnostics.summary.agentNext.calls[0].reason, "installation");
});

const fixture = {
  board: { id: "private-board" },
  receipt: { agentRunId: "private-run" },
  binding: { entry: { runId: "private-pipeline", entryId: "private-entry" } },
  step: "blocked-report",
  baseline: { agents: [{ id: "private-run" }, { id: "private-other-run" }], usage: { usageRunCount: 3, usageWindowStartedAt: new Date(1000) } },
};
const context = { projectId: "private-project", userId: "private-user" };

test("captures only scoped QA counts and deltas before cleanup", async () => {
  const diagnostics = createQaDiagnostics(true);
  const queries = [];
  const db = {
    agentRun: {
      findFirst: args => {
        queries.push(args);
        return { closedAt: new Date(2000), refused: 2, _count: { reports: 1, steps: 1 }, note: "private-note" };
      },
      count: args => {
        queries.push(args);
        return 0;
      },
    },
    user: { findUnique: args => {
      queries.push(args);
      return { usageRunCount: 3, usageWindowStartedAt: new Date(1000), login: "private-login" };
    } },
  };
  await diagnostics.captureLedger(db, context, fixture);
  assert.deepEqual(diagnostics.summary.ledger, { reports: 1, acceptedTerminals: 1, closed: true, refused: 2, extraRuns: 0, usageDelta: 0 });
  assert.deepEqual(queries, [
    { where: { id: "private-run", projectId: "private-project", agent: "qa-verifier", pipelineRunId: "private-pipeline", pipelineEntryId: "private-entry" },
      select: { closedAt: true, refused: true, _count: { select: {
        reports: { where: { boardItemId: "private-board", actor: "qa-verifier" } },
        steps: { where: { stepId: "blocked-report", accepted: true, outcome: "ok" } },
      } } } },
    { where: { projectId: "private-project", id: { notIn: ["private-run", "private-other-run"] } } },
    { where: { id: "private-user" }, select: { usageRunCount: true, usageWindowStartedAt: true } },
  ]);
  assert.doesNotMatch(JSON.stringify(diagnostics.summary), /private/);
});

test("keeps unreadable and missing values unknown and retains known counts on a failed handoff", async () => {
  const diagnostics = createQaDiagnostics(true);
  const unknown = { reports: null, acceptedTerminals: null, closed: null, refused: null, extraRuns: null, usageDelta: null };
  assert.deepEqual(diagnostics.summary.ledger, unknown);
  const error = () => { throw new Error("private URL and query"); };
  await diagnostics.captureLedger({
    agentRun: { findFirst: error, count: async () => 2 },
    user: { findUnique: async () => ({ usageRunCount: 0, usageWindowStartedAt: new Date(2000) }) },
  }, context, fixture);
  assert.deepEqual(diagnostics.summary.ledger, { ...unknown, extraRuns: 2 });

  await diagnostics.captureLedger({
    agentRun: { findFirst: async () => ({ closedAt: null, refused: 0, _count: { reports: 1, steps: 0 } }), count: error },
    user: { findUnique: async () => null },
  }, context, fixture);
  assert.deepEqual(diagnostics.summary.ledger, { ...unknown, reports: 1, acceptedTerminals: 0, closed: false, refused: 0 });

  await diagnostics.captureLedger({
    agentRun: { findFirst: async () => null, count: error },
    user: { findUnique: async () => ({ usageRunCount: 4, usageWindowStartedAt: new Date(1000) }) },
  }, context, fixture);
  assert.deepEqual(diagnostics.summary.ledger, { ...unknown, usageDelta: 1 });
  assert.doesNotMatch(JSON.stringify(diagnostics.summary), /private/);
});
