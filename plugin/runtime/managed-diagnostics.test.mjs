import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { createStepDiagnostics, managedWait, writeManagedDiagnostic } from "./managed-diagnostics.mjs";
import { CodexRoleFilesMoved } from "./template-installation.mjs";

const target = { entry: { runId: "run-1", slotId: "verify" }, role: { client: "claude", model: "opus" }, agent: "plan-verifier" };

test("prints only fixed macOS settlement fields through the managed diagnostic output", t => {
  const stderr = t.mock.method(process.stderr, "write", () => true);
  const row = { event: "macos-command-settlement", phase: "settlement", systemCode: "ENOSPC", outcome: "settled" };
  writeManagedDiagnostic({ ...row, path: "PRIVATE_PATH", error: "PRIVATE_ERROR", session: "PRIVATE_SESSION", nonce: "PRIVATE_NONCE" });
  writeManagedDiagnostic({ ...row, phase: "monitor", systemCode: "PRIVATE_CODE", outcome: "retained" });
  writeManagedDiagnostic({ ...row, outcome: "PRIVATE_OUTCOME" });
  writeManagedDiagnostic({ ...row, phase: "PRIVATE_PHASE" });
  assert.deepEqual(stderr.mock.calls.map(call => JSON.parse(call.arguments[0])), [row, { ...row, phase: "monitor", systemCode: null, outcome: "retained" }]);
});

test("represents owner approval as a human wait and a missing model as a client wait", () => {
  const approval = managedWait({ action: "wait", on: "gate", node: "before-implement" });
  assert.deepEqual([approval.actor, approval.client, approval.slot, approval.reason, approval.turn], ["human", null, "before-implement", "owner-approval", "not-requested"]);
  const held = managedWait({ action: "wait", on: "hold", node: "plan", reason: "on hold — only the owner resumes it, on the web" });
  assert.deepEqual([held.slot, held.reason, held.outcome], ["plan", "hold", "waiting"]);
  const waiting = managedWait({ modelTarget: { ...target, wait: { state: "installation" } } });
  assert.deepEqual([waiting.slot, waiting.actor, waiting.client, waiting.reason], ["verify", "plan-verifier", "claude", "model-catalog"]);
});

test("keeps the first role failure when the parent also reports a failure", () => {
  const events = [];
  const diagnostics = createStepDiagnostics(target, row => events.push(row));
  const parent = diagnostics.attempt("main-loop", { client: "codex", model: "terra" });
  const verifier = diagnostics.attempt("plan-verifier", target.role);
  verifier.sent();
  assert.equal(events.at(-1).turn, "unconfirmed");
  verifier.observed("opus-version");
  verifier.accepted();
  verifier.fail(Error("private failure payload"));
  parent.fail(Error("private cleanup payload"));
  parent.finish("failed");
  assert.deepEqual([events.at(-1).actor, events.at(-1).turn, events.at(-1).observedModel], ["plan-verifier", "accepted", "opus-version"]);
  assert.doesNotMatch(JSON.stringify(events), /private/);
});

test("tracks dispatch receipts separately from role turns and keeps the first stop across retries", () => {
  const events = [];
  const diagnostics = createStepDiagnostics(target, row => events.push(row));
  const parent = diagnostics.attempt("main-loop", { client: "codex", model: "terra" });
  parent.sent();
  parent.accepted();
  const rejected = parent.receiveDispatch();
  rejected.at("item-binding");
  rejected.refused(Error("This turn belongs to another item."));
  const second = parent.receiveDispatch();
  const role = diagnostics.attempt("plan-verifier", target.role, second);
  role.sent();
  assert.deepEqual(events.at(-1).dispatch, { received: 2, roleTurnRequests: 1, roleStarts: 0,
    firstStop: { stage: "item-binding", reason: "item-mismatch" } });
  role.accepted();
  role.accepted();
  second.returned("done");
  assert.deepEqual(parent.finish("completed").dispatch, { received: 2, roleTurnRequests: 1, roleStarts: 1,
    firstStop: { stage: "item-binding", reason: "item-mismatch" } });
  assert.equal(events[0].dispatch.received, 0);
  assert.equal(events[2].dispatch.firstStop, null);
});

test("a role failure before turn acceptance reports its last phase without raw errors", () => {
  const diagnostics = createStepDiagnostics(target, () => {});
  const parent = diagnostics.attempt("main-loop", target.role);
  const receipt = parent.receiveDispatch();
  const role = diagnostics.attempt("plan-verifier", target.role, receipt);
  role.sent();
  role.fail(Error("PRIVATE_PAYLOAD"));
  receipt.refused(Error("PRIVATE_PAYLOAD"));
  const result = parent.finish("failed");
  assert.deepEqual(result.dispatch, { received: 1, roleTurnRequests: 1, roleStarts: 0,
    firstStop: { stage: "turn-request", reason: "unclassified" } });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_PAYLOAD/);
});

test("names a legacy Codex role layout as the first stop of a role dispatch", () => {
  const diagnostics = createStepDiagnostics(target, () => {});
  const parent = diagnostics.attempt("main-loop", target.role);
  const receipt = parent.receiveDispatch();
  const role = diagnostics.attempt("plan-verifier", target.role, receipt);
  role.sent();
  role.fail(new CodexRoleFilesMoved());
  receipt.refused(new CodexRoleFilesMoved());
  assert.deepEqual(parent.finish("failed").dispatch.firstStop, { stage: "turn-request", reason: "codex-role-files-moved" });
});

test("ties verifier handoff to the successful prior review of the same commit", () => {
  const events = [], a = "a".repeat(40), b = "b".repeat(40);
  const parent = createStepDiagnostics(target, row => events.push(row)).attempt("main-loop", target.role);
  parent.receivePlanReview()({ event: "not-reviewing", passes: ["PRIVATE"] });
  parent.receivePlanReview()({ event: "review", planCommit: a });
  const receipt = parent.receiveDispatch();
  receipt.verifierBriefing(b, 2);
  assert.equal(events.at(-1).planReview.reviewedBeforeDispatch, false);
  parent.receivePlanReview()({ event: "review", planCommit: b });
  assert.equal(events.at(-1).planReview.reviewedBeforeDispatch, false);
  parent.receiveDispatch().verifierBriefing(b, 1);
  assert.deepEqual(parent.finish("completed").planReview, { received: 3, returned: 2, reviewedCommit: b, verifierCommit: b,
    requiredPathCount: 1, reviewedBeforeDispatch: true, afterReview: [] });
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE/);
});

test("records only coordinator calls executed after a successful review and keeps arguments private", () => {
  const diagnostics = createStepDiagnostics(target, () => {});
  const parent = diagnostics.attempt("main-loop", target.role);
  const child = diagnostics.attempt("plan-verifier", target.role);
  const root = path.resolve("private-project"), scratch = path.resolve("private-scratch"), key = "PRIVATE";
  const scope = { root, scratch, key, verifier: path.join(scratch, "skill", "SKILL.md") };
  const plan = path.join(root, "docs/plans", key + ".md");
  const read = (trace, file) => trace.startReviewTool("role_file_read", { path: file }, scope);
  parent.receivePlanReview()({ event: "not-reviewing" });
  assert.equal(read(parent, plan), undefined);
  assert.equal(parent.finish("paused").planReview.afterReview, null);
  parent.receivePlanReview()({ event: "review", planCommit: "b".repeat(40) });
  assert.equal(read(child, plan), undefined);
  read(parent, scope.verifier).returned({ text: "PRIVATE" });
  read(parent, path.join(scratch + "-other", "PRIVATE")).refused();
  parent.startReviewTool("resident_git", { operation: "show", paths: [plan] }, scope).returned({ text: "PRIVATE" });
  parent.startReviewTool("role_file_write", { path: path.join(root, "docs/agents/main-loop", key + ".md") }, scope).returned({ written: false });
  parent.startReviewTool("resident_plan_submit", { source: "PRIVATE" }, scope).returned({ event: "review-required", reason: "PRIVATE" });
  parent.startReviewTool("resident_plan_submit", {}, scope).returned({ event: "submitted" });
  parent.startReviewTool("PRIVATE", {}, scope).refused();
  const result = parent.finish("failed").planReview.afterReview;
  assert.deepEqual(result, [
    { tool: "role_file_read", target: "verifier-skill", outcome: "returned" },
    { tool: "role_file_read", target: "other", outcome: "refused" },
    { tool: "resident_git", operation: "show", target: "plan", outcome: "returned" },
    { tool: "role_file_write", target: "round-log", outcome: "not-written" },
    { tool: "resident_plan_submit", outcome: "review-required" },
    { tool: "resident_plan_submit", outcome: "submitted" },
    { tool: "other", outcome: "refused" },
  ]);
});

test("records the command acknowledgement separately from the bridge outcome", () => {
  const parent = createStepDiagnostics(target, () => {}).attempt("main-loop", target.role);
  parent.receivePlanReview()({ event: "review", planCommit: "a".repeat(40) });
  const run = () => parent.startReviewTool("role_command_exec", { command: "PRIVATE" });
  const results = [
    { status: "exited", exitCode: 0, outputTruncated: false },
    { status: "exited", exitCode: 23, outputTruncated: false },
    { status: "timeout", exitCode: -1, outputTruncated: false },
    { status: "stopped", exitCode: -1, outputTruncated: false },
    { status: "output-limit", exitCode: 0, outputTruncated: true },
  ];
  for (const result of results) run().returned({ ...result, stdout: "PRIVATE", stderr: "PRIVATE" });
  run().returned({ event: "step-advanced" });
  run().refused();
  assert.deepEqual(parent.finish("failed").planReview.afterReview, [
    ...results.map(commandResult => ({ tool: "role_command_exec", outcome: "returned", commandResult })),
    { tool: "role_command_exec", outcome: "step-advanced" },
    { tool: "role_command_exec", outcome: "refused" },
  ]);
});

test("records only the acceptance item's active membership and removal timestamp", () => {
  const parent = createStepDiagnostics({ entry: { slotId: "accept" } }, () => {}).attempt("main-loop", target.role);
  const key = "ITEM-01", removedAt = "2026-11-03T10:02:01.123Z";
  const trace = (tool, args = {}) => parent.startReviewTool(tool, args, { slot: "accept", key });
  const other = { key: key + "0", title: "PRIVATE" };
  trace("backlog_list").returned([other]);
  trace("backlog_list", { includeRemoved: false }).returned([other, { key }]);
  trace("backlog_list", { includeRemoved: true }).returned([{ key }]);
  trace("backlog_list").returned([{}]);
  trace("backlog_list").returned({ event: "step-advanced" });
  trace("board_get", { key }).returned({ backlogItem: { key, removedAt } });
  trace("backlog_get", { key }).returned({ key, removedAt: null });
  trace("backlog_get", { key }).returned({ ...other, removedAt });
  trace("backlog_get", other).returned({ key, removedAt });
  trace("backlog_get", { key }).returned({ key, removedAt: "PRIVATE" });
  trace("backlog_get", { key }).refused(-32004);
  const returned = (tool, fields = {}) => ({ tool, outcome: "returned", ...fields });
  assert.deepEqual(parent.finish("completed").acceptanceActivity, [
    returned("backlog_list", { includeRemoved: false, inActiveList: false }),
    returned("backlog_list", { includeRemoved: false, inActiveList: true }),
    returned("backlog_list", { includeRemoved: true }), returned("backlog_list"), { tool: "backlog_list", outcome: "step-advanced" },
    returned("board_get", { removedAt }), returned("backlog_get", { removedAt: null }),
    returned("backlog_get"), returned("backlog_get"), returned("backlog_get"), { tool: "backlog_get", outcome: "refused", rpcCode: -32004 },
  ]);
});

test("reports a missing decision for the reviewed commit only while its own review is due", () => {
  const parent = createStepDiagnostics(target, () => {}).attempt("main-loop", target.role);
  const a = "a".repeat(40), b = "b".repeat(40);
  const read = (planCommit, currentPlanVerified = false) => parent.receivePlanReview()({ event: "review", planCommit,
    review: { passes: Number(currentPlanVerified), limit: 3, currentPlanVerified } });
  assert.equal(parent.missingReviewDecision(), false);
  read(a);
  parent.startReviewTool("role_command_exec", {}).returned({ status: "exited", exitCode: 0, outputTruncated: false });
  assert.equal(parent.missingReviewDecision(), true);
  parent.startReviewTool("resident_review_decide", { decision: "revise-plan", planCommit: a }).returned({ event: "submitted", commit: b });
  assert.equal(parent.missingReviewDecision(), false);
  read(b);
  assert.equal(parent.missingReviewDecision(), true);
  read(b, true);
  assert.equal(parent.missingReviewDecision(), false);
});
