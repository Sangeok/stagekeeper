import assert from "node:assert/strict";
import path from "node:path";

export async function planAsCoordinator(invoke, { key, repository, entry }, scenario, instructions) {
  const next = await invoke("pipeline_next", { key });
  assert.equal(next.action, "dispatch");
  assert.equal(next.entry.entryId, entry.entryId);
  assert.equal(next.key, key);
  assert.equal(next.agent, "app-dev");
  if (scenario === "plan-no-dispatch") return "Ended before dispatching the planner.";
  if (scenario === "plan-wrong-key") {
    await assert.rejects(invoke("resident_dispatch", { key: key + "-OTHER" }));
    return "The mismatched key was refused.";
  }
  const snippet = /^text\(await tools\.mcp__harness__resident_dispatch\((\{[^\n]+\})\)\);$/m.exec(instructions);
  assert.ok(snippet, "The planner handoff must supply the bound dispatch arguments.");
  const args = JSON.parse(snippet[1]);
  assert.deepEqual(args, { key });
  const first = await invoke("resident_dispatch", args);
  assert.equal(first.done, false);
  const handoff = await invoke("pipeline_next", { key });
  assert.equal(handoff.on, "handoff");
  assert.equal(handoff.note, `docs/plans/${key}.md`);
  assert.equal(handoff.resume.agentRunId, first.receipt.runId);
  const { hash } = await invoke("role_file_read", { path: path.join(repository, handoff.note) });
  const committed = await invoke("resident_commit", { key, files: [{ path: handoff.note, hash }] });
  assert.equal(committed.path, handoff.note);
  const resumed = await invoke("resident_dispatch", args);
  assert.equal(resumed.done, true);
  return "The planner finished submitting the committed plan.";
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
