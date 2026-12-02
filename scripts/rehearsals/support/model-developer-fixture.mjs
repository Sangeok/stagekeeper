import assert from "node:assert/strict";
import path from "node:path";

export async function coordinateDeveloper(invoke, { key, repository, entry }, scenario, instructions) {
  const planning = entry.slotId === "plan";
  const next = await invoke("pipeline_next", { key });
  assert.equal(next.action, "dispatch");
  assert.equal(next.entry.entryId, entry.entryId);
  assert.equal(next.key, key);
  assert.equal(next.agent, "app-dev");
  if (scenario === "no-dispatch") return "Ended before dispatching the developer.";
  if (scenario === "wrong-key") {
    await assert.rejects(invoke("resident_dispatch", { key: key + "-OTHER" }));
    return "The mismatched key was refused.";
  }
  const snippet = /^text\(await tools\.mcp__harness__resident_dispatch\((\{[^\n]+\})\)\);$/m.exec(instructions);
  if (!snippet) return "Ended without a dispatch instruction containing the item key.";
  const args = JSON.parse(snippet[1]);
  assert.deepEqual(args, { key });
  const first = await invoke("resident_dispatch", args);
  assert.equal(first.done, false);
  const handoff = await invoke("pipeline_next", { key });
  assert.equal(handoff.on, "handoff");
  assert.equal(handoff.note, planning ? `docs/plans/${key}.md` : `docs/agents/app-dev/${key}.md`);
  assert.equal(handoff.resume.agentRunId, first.receipt.runId);
  const paths = planning ? [handoff.note] : [handoff.note, "message.mjs", "test/message.test.mjs"];
  const files = [];
  for (const relative of paths) {
    const { hash } = await invoke("role_file_read", { path: path.join(repository, relative) });
    files.push({ path: relative, hash });
  }
  const committed = await invoke("resident_commit", { key, files });
  assert.equal(committed.path, handoff.note);
  const resumed = await invoke("resident_dispatch", args);
  assert.equal(resumed.done, true);
  return "The developer finished the committed handoff.";
}

export async function planAsDeveloper(invoke, { agent, key, entry, repository, agentRunId, commitHandoff }) {
  assert.equal(agent, "app-dev");
  assert.equal(entry.slotId, "plan");
  const first = await invoke("agent_next");
  assert.equal(first.step, "plan");
  const relative = `docs/plans/${key}.md`, file = path.join(repository, relative);
  if (!commitHandoff) {
    const source = await invoke("role_file_read", { path: path.join(repository, "README.md") });
    await invoke("role_file_write", { path: file, expectedHash: null, content: source.text.trim() + "\n" });
    await invoke("agent_next", { outcome: "handoff", receipt: first.receipt, note: relative });
    return "Plan ready to commit.";
  }
  assert.equal(commitHandoff.path, relative);
  assert.equal(first.receipt.runId, agentRunId);
  assert.equal(commitHandoff.agentRunId, agentRunId);
  const plan = await invoke("role_file_read", { path: file });
  assert.ok(plan.text.includes("test/message.test.mjs"));
  await invoke("plan_submit", { key, path: relative, commit: commitHandoff.commit });
  const done = await invoke("agent_next", { outcome: "ok", receipt: first.receipt, note: "Submitted the committed plan." });
  assert.equal(done.done, true);
  return "Plan submitted.";
}

export async function implementAsDeveloper(invoke, { agent, key, entry, repository, agentRunId, planPath, planCommit, commitHandoff }) {
  assert.equal(agent, "app-dev");
  assert.equal(entry.slotId, "implement");
  const first = await invoke("agent_next");
  const relative = `docs/agents/${agent}/${key}.md`;
  if (commitHandoff) {
    assert.equal(first.step, "report");
    assert.equal(first.receipt.runId, agentRunId);
    assert.equal(commitHandoff.agentRunId, agentRunId);
    assert.equal(commitHandoff.path, relative);
    await invoke("report_submit", { key, actor: agent, path: relative, commit: commitHandoff.commit });
    const done = await invoke("agent_next", { outcome: "ok", receipt: first.receipt, note: "Submitted the implementation report." });
    assert.equal(done.done, true);
    return "Submitted the committed implementation.";
  }
  assert.equal(first.step, "implement");
  assert.equal(planPath, `docs/plans/${key}.md`);
  assert.match(planCommit, /^[a-f0-9]{40}$/);
  const plan = await invoke("role_git_read", { operation: "show", paths: [path.join(repository, planPath)], ref: planCommit });
  assert.ok(plan.output.includes("test/message.test.mjs"));
  const write = (name, content) => invoke("role_file_write", { path: path.join(repository, name), expectedHash: null, content });
  await write("message.mjs", 'export const message = "ready";\n');
  await write("test/message.test.mjs", [
    'import assert from "node:assert/strict";', 'import test from "node:test";', 'import { message } from "../message.mjs";',
    'test("exports the ready message", () => assert.equal(message, "ready"));', "",
  ].join("\n"));
  const verify = await invoke("agent_next", { outcome: "ok", receipt: first.receipt, note: "Implemented the approved message export and test." });
  assert.equal(verify.step, "verify");
  const result = await invoke("role_command_exec", { command: "npm test", cwd: "." });
  assert.equal(result.status, "exited");
  assert.equal(result.exitCode, 0);
  assert.equal(result.outputTruncated, false);
  assert.match(result.stdout, /exports the ready message/);
  const report = await invoke("agent_next", { outcome: "ok", receipt: verify.receipt, note: "npm test passed in the implementation snapshot." });
  assert.equal(report.step, "report");
  await write(relative, "Implemented message.mjs and test/message.test.mjs. npm test passed.\n");
  await invoke("agent_next", { outcome: "handoff", receipt: report.receipt, note: relative });
  return "Implementation report and workspace files ready to commit.";
}
