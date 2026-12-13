import assert from "node:assert/strict";
import test from "node:test";
import { validateRequest, verifyBaseline, verifyLedger } from "./fixture.mjs";

function ledger(verdict = "pass") {
  const [outcome, step] = {
    pass: ["ok", "report"], fail: ["failed", "failed-report"], blocked: ["blocked", "blocked-report"],
  }[verdict];
  const planPath = "docs/plans/fixture.md";
  const path = "docs/agents/qa-verifier/fixture.md";
  const implementationReport = { id: "implementation", actor: "app-dev", isAcceptance: false };
  const evidence = { verdict, targetCommit: "implementation-commit", baseUrl: null, scenarios: [] };
  const entry = { runId: "pipeline-run", entryId: "qa-entry", slotId: "qa" };
  const board = {
    id: "board", status: "done", planPath, planCommit: "plan-commit", acceptedAt: null, _count: { acceptanceFailures: 0 },
    run: { id: entry.runId, entryId: entry.entryId, node: "qa", closedAt: null, templateReleaseId: "release" },
    reports: [implementationReport], events: [{ id: "implementation-report-event" }],
  };
  const agentRunId = "qa-run";
  const initial = { id: agentRunId, agent: "qa-verifier", pipelineRunId: entry.runId, pipelineEntryId: entry.entryId,
    templateReleaseId: "release", stepId: step, revision: 3, refused: 0, closedAt: null,
    steps: [
      { id: "qa-start", stepId: "start", outcome: "ok", accepted: true },
      { id: "qa-verify", stepId: "verify", outcome, accepted: true },
      { id: "qa-handoff", stepId: step, outcome: "handoff", accepted: true, note: path, receiptRevision: 2 },
    ],
  };
  const closedAt = new Date();
  const agents = [{ id: "plan", agent: "app-dev", closedAt }, { id: "implementation", agent: "app-dev", closedAt }, initial];
  const baseline = { board, agents, pipelines: 1, attempts: 0, usage: { usageRunCount: 3, usageWindowStartedAt: closedAt } };
  const fixture = { baseline, receipt: { agentRunId, receipt: { revision: 3 } }, binding: { key: "fixture", entry, planPath, planCommit: board.planCommit },
    step, outcome, evidence, implementationReport, committed: { path, commit: "report-commit" } };
  const after = structuredClone(baseline);
  const submitted = { id: "qa-report", actor: "qa-verifier", boardItemId: board.id, path, commit: fixture.committed.commit,
    agentRunId, qa: structuredClone(evidence), isAcceptance: false };
  after.board.reports.push(submitted);
  after.board.events.push({ id: "qa-report-event" });
  const finalRun = after.agents[2];
  finalRun.revision++;
  finalRun.closedAt = closedAt;
  finalRun.steps.push({ id: "qa-terminal", stepId: step, outcome: "ok", accepted: true, receiptRevision: 3 });
  if (verdict === "pass") Object.assign(after.board.run, { node: "accept", entryId: "accept-entry" });
  const advice = { key: "fixture", ...(verdict === "pass" ? { node: "accept", action: "accept" } : { node: "qa", action: "wait", on: "qa" }) };
  return { fixture, after, advice, submitted, finalRun };
}

for (const verdict of ["pass", "fail", "blocked"]) {
  test(`accepts the exact synthetic QA ${verdict} report and advice`, () => {
    const { fixture, after, advice } = ledger(verdict);
    verifyBaseline(fixture);
    verifyLedger(fixture, after, advice);
  });
}

test("refuses handoff preparation when an acceptance or QA outcome already exists", () => {
  const { fixture, submitted } = ledger();
  fixture.baseline.board.reports.push(submitted);
  assert.throws(() => verifyBaseline(fixture), /Unfinished QA handoff baseline/);
  fixture.baseline.board.reports.pop();
  fixture.baseline.board.acceptedAt = new Date();
  assert.throws(() => verifyBaseline(fixture), /Unfinished QA handoff baseline/);
});

for (const [failure, mutate] of [
  ["another entry", ({ finalRun }) => { finalRun.pipelineEntryId = "other-entry"; }],
  ["another report commit", ({ submitted }) => { submitted.commit = "other-commit"; }],
  ["another verdict", ({ submitted }) => { submitted.qa.verdict = "fail"; }],
  ["a repeated report", ({ after, submitted }) => { after.board.reports.push(submitted); }],
  ["a repeated terminal", ({ finalRun }) => { finalRun.steps.push(finalRun.steps.at(-1)); }],
  ["an extra model run", ({ after }) => { after.attempts++; }],
  ["an extra usage charge", ({ after }) => { after.usage.usageRunCount++; }],
  ["acceptance", ({ after }) => { after.board.acceptedAt = new Date(); }],
  ["unconfirmed advice", ({ advice }) => { Object.assign(advice, { node: "qa", action: "wait", on: "qa" }); }],
]) {
  test(`refuses a QA summary with ${failure}`, () => {
    const facts = ledger();
    mutate(facts);
    assert.throws(() => verifyLedger(facts.fixture, facts.after, facts.advice));
  });
}

test("QA rehearsal refuses external services and a checkout outside its work directory", () => {
  const work = new URL("./", import.meta.url).pathname;
  const request = { work, repo: work + "repo", packageRoot: work + "installed", databaseUrl: "postgresql://127.0.0.1/stagekeeper_test_fixture",
    key: "fixture", server: "http://127.0.0.1:1234", verdict: "pass", models: false, signal: new AbortController().signal };
  assert.doesNotThrow(() => validateRequest(request));
  assert.throws(() => validateRequest({ ...request, repo: work + "other" }), /own checkout/);
  assert.throws(() => validateRequest({ ...request, databaseUrl: "postgresql://example.test/stagekeeper_test_fixture" }), /loopback/);
  assert.throws(() => validateRequest({ ...request, databaseUrl: request.databaseUrl + "?host=example.test" }), /loopback/);
  assert.throws(() => validateRequest({ ...request, server: "http://example.test" }), /loopback/);
});
