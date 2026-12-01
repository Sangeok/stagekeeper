import assert from "node:assert/strict";
import test from "node:test";
import { createStepDiagnostics, managedWait } from "./managed-diagnostics.mjs";

const target = { entry: { runId: "run-1", slotId: "verify" }, role: { client: "claude", model: "opus" }, agent: "plan-verifier" };

test("represents owner approval as a human wait and a missing model as a client wait", () => {
  const approval = managedWait({ action: "wait", on: "gate", node: "before-implement" });
  assert.deepEqual([approval.actor, approval.client, approval.slot, approval.reason, approval.turn], ["human", null, "before-implement", "owner-approval", "not-requested"]);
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
