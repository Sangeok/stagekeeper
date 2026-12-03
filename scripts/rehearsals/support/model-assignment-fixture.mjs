import assert from "node:assert/strict";

export async function assignAsRole(invoke, scenario) {
  const start = await invoke("agent_next");
  assert.equal(start.step, "start");
  assert.match(start.instruction, /Assign work contract:/);
  const runId = start.receipt.runId;
  const context = await invoke("assignment_context", { runId });
  const eligible = context.candidates.filter(candidate => candidate.eligible);
  assert.equal(eligible.length, 1);
  const [candidate] = eligible;
  if (scenario === "waiting") {
    const reply = await invoke("agent_next", { outcome: "blocked", receipt: start.receipt,
      note: "Owner confirmation required for the selection. PRIVATE_ASSIGNMENT_CANARY" });
    assert.equal(reply.done, false);
    return "Waiting for clarification.";
  }
  const [agent] = candidate.agents;
  const reason = "One eligible candidate in the assigned workspace.";
  await invoke("board_propose", { key: candidate.key, agent, reason, assignmentRunId: runId,
    selectionDecision: { contextKey: context.contextKey, policy: context.policy, criterion: "Oldest eligible candidate",
      evidence: [{ key: candidate.key, quote: candidate.source }], comparisons: [], readiness: "Source and assignee available",
      assignmentReason: reason, uncertainties: [] } });
  const report = await invoke("agent_next", { outcome: "ok", receipt: start.receipt, note: "Registered the selected candidate." });
  assert.equal(report.step, "report");
  assert.doesNotMatch(report.instruction, /Assign work contract:|board_propose|assignment_context/);
  const done = await invoke("agent_next", { outcome: "ok", receipt: report.receipt, note: "Assignment reported." });
  assert.equal(done.done, true);
  return "Reported one assignment.";
}
