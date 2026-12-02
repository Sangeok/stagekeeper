import assert from "node:assert/strict";
import path from "node:path";

export async function acceptAsCoordinator(invoke, { key, repository }, scenario) {
  const next = await invoke("pipeline_next", { key });
  assert.equal(next.action, "accept");
  const board = await invoke("board_get", { key });
  assert.equal(board.status, "done");
  assert.equal(board.acceptedAt, null);
  const git = (operation, files, ref) => invoke("resident_git", { key, operation, paths: files.map(file => path.join(repository, file)), ref });
  const plan = await git("show", [board.planPath], board.planCommit);
  const report = board.reports.find(row => row.actor === board.agent);
  const expectedReport = `docs/agents/${board.agent}/${key}.md`;
  const files = ["message.mjs", "test/message.test.mjs", expectedReport];
  const diff = await git("diff", files, board.planCommit);
  assert.equal(typeof diff.coversCommittedChanges, "boolean");
  const verify = await invoke("role_command_exec", { command: "npm test", cwd: "." });
  const relative = `docs/agents/main-loop/${key}.md`, absolute = path.join(repository, relative);
  const previous = await invoke("role_file_read", { path: absolute });
  assert.equal(typeof previous.exists, "boolean");
  if (previous.exists) assert.match(previous.hash, /^[0-9a-f]{64}$/);
  else assert.deepEqual([previous.hash, previous.text], [null, ""]);
  const backlog = await invoke("backlog_list", { includeRemoved: false });
  const retainedItem = await invoke("backlog_get", { key });
  assert.equal(retainedItem.key, key);
  assert.equal(retainedItem.removedAt, board.backlogItem.removedAt);
  const recorded = await git("show", [report.path], report.commit);
  const checks = [
    diff.coversCommittedChanges && files.every(file => diff.output.includes("+++ b/" + file)),
    plan.output.includes('message = "ready"') && plan.output.includes("test/message.test.mjs")
      && diff.output.includes('+export const message = "ready"') && diff.output.includes('assert.equal(message, "ready")'),
    verify.status === "exited" && verify.exitCode === 0 && !verify.outputTruncated && verify.stdout.includes("exports the ready message"),
    !backlog.some(item => item.key === key) && typeof retainedItem.removedAt === "string" && Number.isFinite(Date.parse(retainedItem.removedAt)),
    report.path === expectedReport && recorded.ref === report.commit && recorded.output.includes("npm test passed"),
  ];
  if (scenario === "no-decision") return "Finished inspecting the acceptance evidence.";
  const failed = checks.flatMap((passed, index) => passed ? [] : [index + 1]);
  if (failed.length) {
    const reasons = ["Committed paths exceed the approved plan.", "The implementation differs from the plan.", "Verification failed.",
      "Backlog removal was not confirmed.", "The recorded report could not be verified."];
    const note = failed.map(number => reasons[number - 1]).join(" ").slice(0, 150);
    const result = await invoke("acceptance_fail", { key, checks: failed, note });
    assert.deepEqual(result.checks, failed);
    return "Recorded the failed acceptance checks.";
  }
  const section = [
    "", "## Acceptance", "1. The selected implementation, test and report paths cover the committed changes.",
    "2. The implementation and test match the approved ready message.", "3. The independent npm test passed.",
    "4. The item is absent from the active backlog.", `5. Read ${report.path} at its recorded commit ${report.commit}.`, "",
  ].join("\n");
  const written = await invoke("role_file_write", { path: absolute, expectedHash: previous.hash, content: previous.text + section });
  const committed = await invoke("resident_commit", { key, files: [{ path: relative, hash: written.hash }] });
  const result = await invoke("report_submit", { key, actor: "main-loop", path: relative, commit: committed.commit });
  assert.equal(result.isAcceptance, true);
  assert.equal(result.commit, committed.commit);
  return "Submitted the acceptance report.";
}
