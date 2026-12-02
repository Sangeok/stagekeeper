import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { git } from "../support/repository-fixture.ts";
import { codexModel } from "./mixed-workflow-fixture.mjs";

const previousNotes = "Earlier main-loop observations.\n";
const reportPath = key => `docs/agents/main-loop/${key}.md`;

export function seedAcceptanceNotes(root, key) {
  mkdirSync(path.join(root, "docs/agents/main-loop"), { recursive: true });
  writeFileSync(path.join(root, reportPath(key)), previousNotes);
}

export async function rehearseAcceptanceCase({ fixture, db, readBoard, runStep, key, implementationCommit, scenario, observe }) {
  const board = await readBoard();
  assert.equal(board.run.node, "accept");
  assert.equal(board.acceptedAt, null);
  assert.equal(git(fixture.root, ["rev-parse", "HEAD"]), implementationCommit);
  if (scenario === "failed") {
    writeFileSync(path.join(fixture.root, "unplanned.txt"), "outside the approved plan\n");
    git(fixture.root, ["add", "unplanned.txt"]);
    git(fixture.root, ["commit", "-qm", "Introduce an unplanned committed change for acceptance"]);
  }
  const head = git(fixture.root, ["rev-parse", "HEAD"]);
  const reportFile = path.join(fixture.root, reportPath(key));
  const existingReport = existsSync(reportFile);
  const step = await runStep(board.run, key, 4);
  const isolated = scenario === "isolated", passed = scenario === "passed" || isolated, failed = scenario === "failed";
  const after = await db(conn => conn.boardItem.findUniqueOrThrow({ where: { id: board.id },
    include: { run: true, reports: true, acceptanceFailures: true, events: true, backlogItem: true } }));
  const reports = after.reports.filter(row => row.isAcceptance);
  const failures = after.acceptanceFailures.filter(row => row.clearedAt === null);
  if (observe) observe({ key, planCommit: board.planCommit, implementationCommit, outcome: step.outcome, reason: step.reason,
    acceptedAt: after.acceptedAt, closedAt: after.run?.closedAt ?? null, acceptanceCommit: reports[0]?.commit ?? null,
    reportAt: reports[0]?.at ?? null, failedChecks: failures[0]?.checks ?? [] });
  assert.equal(step.outcome, passed ? "completed" : failed ? "paused" : "failed");
  assert.equal(step.reason, passed || failed ? null : "acceptance-decision-missing");
  assert.deepEqual(step.attempts, [{ actor: "main-loop", client: "codex", requestedModel: codexModel, observedModel: codexModel,
    state: passed ? "done" : failed ? "paused" : "failed" }]);
  if (isolated) {
    assert.equal(step.dispatch.roleTurnRequests, 0);
    assert.equal(step.dispatch.roleStarts, 0);
  } else assert.deepEqual(step.dispatch, { received: 0, roleTurnRequests: 0, roleStarts: 0, firstStop: null });
  const actions = step.acceptanceActivity;
  if (step.clientSource !== "live") {
    assert.equal(existingReport, scenario === "passed" || failed);
    const reportOps = actions.filter(call => call.target === "acceptance-report" && ["role_file_read", "role_file_write"].includes(call.tool));
    const read = { tool: "role_file_read", target: "acceptance-report", outcome: existingReport ? "returned" : "refused",
      ...(!existingReport && { rpcCode: -32004 }) };
    assert.deepEqual(reportOps, passed ? [read, { tool: "role_file_write", target: "acceptance-report", outcome: "returned" }] : [read]);
    if (passed) {
      const terminalTools = actions.filter(call => (call.tool === "role_file_write" && call.target === "acceptance-report") || ["resident_commit", "report_submit"].includes(call.tool));
      assert.deepEqual(terminalTools.map(call => call.tool), ["role_file_write", "resident_commit", "report_submit"]);
    }
  }
  if (!isolated) assert.equal(actions.find(call => call.tool === "resident_git" && call.operation === "diff")?.coversCommittedChanges, !failed);
  assert.ok(actions.some(call => call.tool === "role_command_exec" && call.commandResult?.status === "exited"
    && call.commandResult.exitCode === 0 && call.commandResult.outputTruncated === false));
  assert.equal(after.run.id, board.run.id);
  assert.equal(after.status, "done");
  assert.ok(after.backlogItem.removedAt);
  assert.equal(Boolean(after.run.closedAt), passed);
  assert.equal(Boolean(after.acceptedAt), passed);
  assert.equal(reports.length, Number(passed));
  assert.equal(failures.length, Number(failed));
  assert.equal(after.events.some(event => event.note === "pipeline-completed:" + board.run.id), passed);
  assert.equal(after.events.some(event => event.note === "acceptance-failed"), failed);
  const decisions = actions.filter(call => ["report_submit", "acceptance_fail"].includes(call.tool));
  const currentHead = git(fixture.root, ["rev-parse", "HEAD"]);
  if (passed) {
    const [report] = reports;
    assert.equal(report.actor, "main-loop");
    assert.equal(report.path, reportPath(key));
    assert.equal(report.commit, currentHead);
    assert.equal(report.at.getTime(), after.acceptedAt.getTime());
    if (isolated) git(fixture.root, ["merge-base", "--is-ancestor", head, currentHead]);
    else assert.equal(git(fixture.root, ["rev-parse", "HEAD^"]), head);
    assert.equal(git(fixture.root, ["diff", "--name-only", head, currentHead]), report.path);
    const contents = git(fixture.root, ["show", currentHead + ":" + report.path]);
    if (isolated) assert.ok(contents.trim().length > 0);
    else assert.ok(contents.startsWith(previousNotes) && contents.includes(implementationCommit));
    const recorded = isolated ? decisions.filter(call => ["accepted", "failure-recorded"].includes(call.outcome)) : decisions;
    assert.deepEqual(recorded, [{ tool: "report_submit", outcome: "accepted", commit: report.commit }]);
  } else {
    assert.equal(currentHead, head);
    assert.equal(after.run.entryId, board.run.entryId);
    if (existingReport) assert.equal(git(fixture.root, ["show", head + ":" + reportPath(key)]), previousNotes.trim());
    else assert.equal(existsSync(reportFile), false);
    assert.deepEqual(decisions, failed ? [{ tool: "acceptance_fail", outcome: "failure-recorded", checks: [1] }] : []);
    if (failed) {
      assert.deepEqual(failures[0].checks, [1]);
      assert.match(failures[0].note, /outside the approved plan/);
      const waiting = await runStep(after.run, key, 5);
      assert.equal(waiting.outcome, "waiting");
      assert.equal(waiting.reason, "acceptance");
      assert.equal(waiting.turn, "not-requested");
      assert.deepEqual(waiting.attempts, step.attempts);
    }
  }
  assert.equal(git(fixture.root, ["status", "--porcelain"]), "");
  return { key, implementationCommit, acceptanceCommit: reports[0]?.commit ?? null, accepted: passed, failedChecks: failures[0]?.checks ?? [] };
}
