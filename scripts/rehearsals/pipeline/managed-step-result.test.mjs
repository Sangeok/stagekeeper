import assert from "node:assert/strict";
import test from "node:test";
import { finishRehearsal, observeManagedStep } from "./managed-step-result.mjs";

test("passes confirmed wait advice to the caller without exposing it in the step log", async () => {
  const advice = [];
  const stdout = JSON.stringify({ event: "waiting", reason: "PRIVATE_WAIT" });
  const capture = text => advice.push(text);
  const waiting = await observeManagedStep(async () => ({ stdout }), async () => [], "terra", capture);
  const failed = await observeManagedStep(async () => { throw Object.assign(Error(), { stdout, code: 1 }); }, async () => [], "terra", capture);
  assert.deepEqual(advice, ["PRIVATE_WAIT"]);
  assert.equal(waiting.outcome, "waiting") ;
  assert.equal(failed.outcome, "failed");
  assert.doesNotMatch(JSON.stringify([waiting, failed]), /PRIVATE_WAIT/);
});

test("exports only confirmed acceptance commits, failed check numbers and scoped diff coverage", async () => {
  const observe = async acceptanceActivity => {
    const diagnostic = { event: "managed-step-diagnostic", slot: "accept", outcome: "completed", turn: "accepted", acceptanceActivity };
    const row = await observeManagedStep(async () => ({ stdout: '{"event":"model-step","model":"terra"}', stderr: JSON.stringify(diagnostic) }), async () => [], "terra");
    return row.acceptanceActivity;
  };
  const diff = { tool: "resident_git", operation: "diff", outcome: "returned", coversCommittedChanges: false };
  const list = { tool: "backlog_list", outcome: "returned", includeRemoved: false, inActiveList: false };
  const retained = { tool: "backlog_get", outcome: "returned", removedAt: "2026-11-03T10:02:01.123Z" };
  assert.deepEqual(await observe([{ ...list, keys: ["PRIVATE"] }, { ...retained, title: "PRIVATE" }]), [list, retained]);
  assert.deepEqual(await observe([{ ...list, includeRemoved: true }, { ...retained, removedAt: "PRIVATE" }, { ...retained, outcome: "refused" }]),
    [{ tool: "backlog_list", outcome: "returned", includeRemoved: true }, { tool: "backlog_get", outcome: "returned" }, { tool: "backlog_get", outcome: "refused" }]);
  const accepted = { tool: "report_submit", outcome: "accepted", commit: "a".repeat(40) };
  const failed = { tool: "acceptance_fail", outcome: "failure-recorded", checks: [1, 3] };
  assert.deepEqual(await observe([{ ...diff, output: "PRIVATE" }, { ...failed, note: "PRIVATE", path: "PRIVATE" }]), [diff, failed]);
  assert.deepEqual(await observe([{ ...accepted, actor: "PRIVATE", report: "PRIVATE" }]), [accepted]);
  assert.equal(await observe([{ ...accepted, commit: "PRIVATE" }]), null) ;
  assert.equal(await observe([{ ...failed, checks: [6] }]), null);
  assert.equal(await observe([{ ...failed, checks: [1, 1] }]), null);
  assert.equal(await observe(undefined), null);
});

test("preserves the delegated failure even if the parent paused with exit zero", async () => {
  const diagnostic = { event: "managed-step-diagnostic", slot: "verify", actor: "plan-verifier", client: "claude",
    phase: "client-accepted", turn: "accepted", outcome: "failed", reason: "turn-failed", prompt: "PRIVATE_CANARY" };
  const output = { stdout: '{"event":"model-step","model":"terra"}', stderr: JSON.stringify(diagnostic) + "\nPRIVATE_CANARY" };
  const row = await observeManagedStep(async () => output, async () => [{ actor: "plan-verifier", state: "failed" }], "terra");
  assert.deepEqual([row.outcome, row.reason, row.actor, row.exitCode], ["failed", "turn-failed", "plan-verifier", 0]);
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE_CANARY/);
});

test("keeps a missing acknowledgement unknown after process loss or ledger failure", async () => {
  const progress = { event: "managed-step-diagnostic", phase: "turn-request", turn: "unconfirmed", outcome: "progress" };
  const run = async () => { throw Object.assign(Error("private data"), { signal: "SIGTERM", stderr: JSON.stringify(progress) }); };
  const row = await observeManagedStep(run, async () => { throw Error(); }, "terra");
  assert.deepEqual([row.outcome, row.turn, row.signal, row.attempts], ["failed", "unconfirmed", "SIGTERM", null]);
});

test("retains the first error when cleanup also fails, and fails a successful run on cleanup error", async () => {
  const phases = [];
  const cleanup = { release() { throw Error("private details"); }, stop() { phases.push("stopped"); },
    remove() { assert.fail("preserve the fixture"); }, record(_, data) { phases.push(data.phase); } };
  const original = Error("delegated failure");
  await assert.rejects(async () => {
    try { throw original; } finally { await finishRehearsal(cleanup, true); }
  }, error => error === original);
  assert.deepEqual(phases, ["session-release", "stopped"]);
  await assert.rejects(finishRehearsal(cleanup, false), /cleanup failed at session-release/);
});

test("keeps missing dispatch evidence unknown and exports only the trace fields", async () => {
  const base = { event: "managed-step-diagnostic", outcome: "failed", turn: "accepted", reason: "step-incomplete" };
  const observe = async row => observeManagedStep(async () => ({ stdout: "{}", stderr: JSON.stringify(row) }), async () => [], "terra");
  assert.equal((await observe(base)).dispatch, null);
  assert.equal((await observe({ ...base, dispatch: { received: -1, roleTurnRequests: 0, roleStarts: 0 } })).dispatch, null);
  const firstStop = { stage: "role-selection", reason: "invalid-role-briefing" };
  const outcome = await observe({ ...base, dispatch: { received: 1, roleTurnRequests: 0, roleStarts: 0, arguments: "PRIVATE_PAYLOAD", firstStop: { ...firstStop, key: "PRIVATE_PAYLOAD" } } });
  assert.deepEqual(outcome.dispatch, { received: 1, roleTurnRequests: 0, roleStarts: 0, firstStop });
  assert.doesNotMatch(JSON.stringify(outcome), /PRIVATE_PAYLOAD/);
});

test("the CI summary retains bounded review evidence without verifier text or paths", async () => {
  const sha = "a".repeat(40);
  const planReview = { received: 1, returned: 1, reviewedCommit: sha, verifierCommit: sha, requiredPathCount: 1, reviewedBeforeDispatch: true };
  const diagnostic = { event: "managed-step-diagnostic", turn: "accepted", outcome: "completed",
    planReview: { ...planReview, passes: ["PRIVATE"], requiredVerificationPaths: ["PRIVATE"] } };
  const row = await observeManagedStep(async () => ({ stdout: '{"event":"model-step","model":"terra"}', stderr: JSON.stringify(diagnostic) }), async () => [], "terra");
  assert.deepEqual(row.planReview, { ...planReview, afterReview: null });
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE/);
});

test("projects review calls through a closed vocabulary and distinguishes zero calls from missing evidence", async () => {
  const summary = async afterReview => {
    const line = { event: "managed-step-diagnostic", outcome: "failed", turn: "accepted", reason: "step-incomplete",
      planReview: { received: 1, returned: 1, afterReview } };
    const row = await observeManagedStep(async () => ({ stderr: JSON.stringify(line) }), async () => [], "terra");
    return row.planReview.afterReview;
  };
  assert.deepEqual(await summary([]), []);
  const base = { tool: "role_file_read", outcome: "returned" };
  const missing = { tool: "role_file_read", target: "acceptance-report", outcome: "refused" };
  assert.deepEqual(await summary([{ ...missing, rpcCode: -32004, message: "PRIVATE" }]), [{ ...missing, rpcCode: -32004 }]);
  const report = { ...missing, outcome: "returned" };
  for (const exists of [false, true]) assert.deepEqual(await summary([{ ...report, exists, text: "PRIVATE", hash: "PRIVATE" }]), [{ ...report, exists }]);
  assert.deepEqual(await summary([{ ...report, exists: "PRIVATE" }]), [report]);
  assert.deepEqual(await summary([{ ...missing, exists: false }]), [missing]);
  assert.deepEqual(await summary([{ ...base, exists: true }]), [base]);
  for (const rpcCode of ["PRIVATE", -42, null]) assert.deepEqual(await summary([{ ...missing, rpcCode }]), [missing]);
  assert.deepEqual(await summary([{ ...base, rpcCode: -32004 }]), [base]);
  assert.deepEqual(await summary([{ ...base, target: "PRIVATE", operation: "PRIVATE", path: "PRIVATE" }]), [base]);
  assert.equal(await summary([{ tool: "PRIVATE", outcome: "returned" }]), null);
  assert.equal(await summary([{ ...base, outcome: "PRIVATE" }]), null);
  assert.equal(await summary(Array(257).fill(base)), null);
  const command = { tool: "role_command_exec", outcome: "returned" };
  const result = { status: "exited", exitCode: 23, outputTruncated: false };
  assert.deepEqual(await summary([{ ...command, commandResult: { ...result, stdout: "PRIVATE", stderr: "PRIVATE" } }]),
    [{ ...command, commandResult: result }]);
  for (const invalid of [undefined, { ...result, status: "PRIVATE" }, { ...result, exitCode: "0" }, { ...result, outputTruncated: null }]) {
    assert.deepEqual(await summary([{ ...command, commandResult: invalid }]), [command]);
  }
  for (const row of [base, { ...command, outcome: "refused" }]) {
    assert.deepEqual(await summary([{ ...row, commandResult: result }]), [row]);
  }
  const hold = { tool: "resident_review_decide", decision: "blocked", blocker: "missing-input", planCommit: "a".repeat(40), outcome: "held" };
  assert.deepEqual(await summary([{ ...hold, reason: "PRIVATE", source: "/PRIVATE", requiredVerificationPaths: ["PRIVATE"] }]), [hold]);
  assert.equal(await summary([{ ...hold, decision: "PRIVATE", planCommit: "PRIVATE" }]), null);
  assert.deepEqual(await summary([{ ...base, decision: "blocked", blocker: "missing-input" }]), [base]);
});
