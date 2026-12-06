import assert from "node:assert/strict";
import { it } from "node:test";
import { itemRailSteps } from "./item-rail";

const mathgic = {
  nodes: ["discover-work", "assign-work", "plan", "verify", "implement", "impl-verify", "qa", "accept"],
  gates: ["before-assign-work", "before-plan", "before-implement"],
};

it("draws only the item's span after Assign work, with gates as steps named like the Inbox button", () => {
  const steps = itemRailSteps(mathgic, "before-implement", "running");
  assert.deepEqual(steps.map(step => step.label), ["Request plan", "Plan", "Verify", "Approve implementation", "Implement", "Implementation check", "QA", "Accept"]);
  assert.deepEqual(steps.filter(step => step.you).map(step => step.key), ["before-plan", "before-implement"]);
  assert.deepEqual(steps.map(step => step.state), ["done", "done", "done", "current", "upcoming", "upcoming", "upcoming", "upcoming"]);
});

it("drops a legacy propose step and leading project work when the graph has no Assign work", () => {
  assert.deepEqual(itemRailSteps({ nodes: ["propose", "plan", "implement", "accept"], gates: ["before-plan"] }, "plan", "running").map(step => step.key),
    ["before-plan", "plan", "implement", "accept"]);
  assert.deepEqual(itemRailSteps({ nodes: ["discover-work", "plan", "implement", "accept", "doc-audit"], gates: [] }, "accept", "running").map(step => step.label),
    ["Plan", "Implement", "Accept", "Doc audit"]);
});

it("shows every step past once the run completed, and stops a closed or held run at its step", () => {
  const graph = { nodes: ["plan", "implement", "accept"], gates: [] };
  assert.deepEqual(itemRailSteps(graph, "accept", "completed").map(step => step.state), ["done", "done", "done"]);
  assert.deepEqual(itemRailSteps(graph, "implement", "closed").map(step => step.state), ["done", "stopped", "upcoming"]);
  assert.deepEqual(itemRailSteps(graph, "implement", "held").map(step => step.state), ["done", "stopped", "upcoming"]);
  assert.deepEqual(itemRailSteps(graph, null, "running").map(step => step.state), ["upcoming", "upcoming", "upcoming"]);
});
