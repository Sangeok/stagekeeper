import assert from "node:assert/strict";
import { it } from "node:test";
import { isModelTarget, resolveModelTarget } from "./model-selection.mjs";

it("selects the workflow model or the explicitly selected client's own default for a role", () => {
  const defaults = { codex: "model-a", claude: "sonnet" };
  const workflow = { client: "codex", model: "model-b" };
  assert.deepEqual(resolveModelTarget("codex", defaults), { client: "codex", model: "model-a" });
  assert.deepEqual(resolveModelTarget("claude", defaults, workflow), workflow);
  assert.deepEqual(resolveModelTarget("codex", defaults, workflow, { client: "codex", model: null }), { client: "codex", model: "model-a" });
  assert.deepEqual(resolveModelTarget("codex", defaults, workflow, { client: "claude", model: null }), { client: "claude", model: "sonnet" });
  assert.deepEqual(resolveModelTarget("codex", defaults, workflow, { client: "claude", model: "opus" }), { client: "claude", model: "opus" });
  assert.deepEqual(resolveModelTarget("claude", null), { client: "claude", model: null });
});

it("refuses malformed clients, models and lookalike targets", () => {
  for (const target of [null, [], { client: "other", model: null }, { client: "codex" },
    { client: "claude", model: "--version" }, { client: "codex", model: "a b" }, { client: "codex", model: null, unknown: 1 }]) {
    assert.equal(isModelTarget(target), false) ;
  }
  assert.throws(() => resolveModelTarget("other", null));
  assert.throws(() => resolveModelTarget("claude", { claude: "", codex: null }));
});
