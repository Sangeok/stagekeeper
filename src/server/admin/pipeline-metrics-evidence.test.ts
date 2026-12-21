import assert from "node:assert/strict";
import { it } from "node:test";
import type { Breakdown } from "./metrics-distribution";
import { checkedPipelineEvidence } from "./pipeline-metrics-evidence";

const measured = { count: 1, meanMs: 1000, medianMs: 1000, p95Ms: 1000 };
const unknown = { count: 0, meanMs: null, medianMs: null, p95Ms: null };
const requested = { dimension: "requested" as const, label: "g4o", total: 1, success: 1, failed: 0, unknown: 0, duration: measured };
const observed = { dimension: "observed" as const, label: "unknown", total: 1, success: 1, failed: 0, unknown: 0, duration: measured };
const valid = {
  activeBoards: 2, doneBoards: 1, failedAcceptanceBoards: 1, unresolvedAcceptanceBoards: 2,
  discarded: 1, itemGate: 1, itemProgress: 1, itemUnknown: 1, models: [requested, observed],
};
const context = {
  current: { work: 1, item: 4, gate: 2, held: 1 },
  ended: { total: 2, completed: 1 },
  interventions: { web: 1, session: 0, planRevisions: 1 },
  breakdown: [{ ...requested, label: "gpt" }, observed] satisfies Breakdown[],
};

it("allows valid evidence and rejects impossible board or current-run totals", () => {
  assert.deepEqual(checkedPipelineEvidence(valid, context), valid);
  for (const changes of [
    { doneBoards: 3 }, { discarded: 2 }, { itemUnknown: 0 }, { itemGate: 3, itemUnknown: 0, itemProgress: 0 },
    { itemGate: 0, itemProgress: 2 }, { activeBoards: 0, doneBoards: 0 },
  ]) {
    assert.throws(() => checkedPipelineEvidence({ ...valid, ...changes }, context), /Inconsistent pipeline evidence/);
  }
});

it("rejects unlisted model labels, duplicate groups, incorrect outcome sums and durations", () => {
  for (const models of [
    [{ ...requested, label: "gpt-4o" }, observed],
    [{ ...requested, total: 2 }, observed],
    [{ ...requested, duration: { ...measured, count: 0 } }, observed],
    [{ ...requested, duration: unknown }, observed],
    [{ ...requested, success: 0, failed: 1 }, observed],
  ]) {
    assert.throws(() => checkedPipelineEvidence({ ...valid, models }, context));
  }

  assert.throws(() => checkedPipelineEvidence({
    ...valid, models: [requested, requested, observed],
  }, {
    ...context, breakdown: [{ ...requested, label: "gpt" }, { ...requested, label: "gpt" }, observed],
  }), /Duplicate pipeline model evidence/);
});
