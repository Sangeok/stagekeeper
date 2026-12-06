import assert from "node:assert/strict";
import { it } from "node:test";
import { deriveTurn, itemNextStep, itemProgressLine, turnItemOf, type TurnItem } from "./turn";

const at = new Date("2026-10-01T00:00:00.000Z");
const now = Date.parse("2026-10-04T00:00:00.000Z");
const row = { key: "K-1", status: "planning", agent: "web-dev", acceptedAt: null, updatedAt: at };
const execution = (cursorNode: string | null, turnDispatched = false) => ({ cursorNode, turnDispatched, activeAt: null, handoff: null });
const item = (patch: Partial<TurnItem>): TurnItem => ({ ...turnItemOf(row, execution("plan"), false), ...patch });
const ready = { tokenIssued: true, rosterSynced: true };

it("maps a board row and its execution the same way the banner does", () => {
  assert.deepEqual(turnItemOf({ ...row, status: "proposed" }, execution("before-plan"), false),
    { key: "K-1", status: "proposed", agent: "web-dev", accepted: false, acceptanceFailed: false, handoff: null, gate: "before-plan", node: null, dispatched: false, activeAt: null, updatedAt: at.toISOString() });
  assert.equal(turnItemOf({ ...row, status: "done" }, execution("accept"), true).acceptanceFailed, true);
  assert.equal(turnItemOf({ ...row, status: "done" }, execution("impl-verify"), true).acceptanceFailed, false);
  assert.deepEqual(turnItemOf(row, undefined, false), { ...turnItemOf(row, execution(null), false) });
});

it("says what the item waits for in the banner's own words, without the key", () => {
  const cases: [Partial<TurnItem>, string][] = [
    [{ status: "proposed", gate: "before-plan", node: null }, "Needs a plan request"],
    [{ status: "in_review", gate: "before-implement", node: null }, "Ready for your approval"],
    [{ status: "in_review", gate: "before-verify", node: null }, "Waiting before Verify"],
    [{ status: "implementing", node: "implement", handoff: { step: "report", note: null } }, "Waiting for your commit"],
    [{ node: "plan" }, "Waiting for web-dev"],
    [{ node: "plan", dispatched: true }, "web-dev is writing the plan"],
    [{ status: "in_review", node: "verify" }, "Waiting for verification"],
    [{ status: "in_review", node: "verify", dispatched: true }, "The plan is being verified"],
    [{ status: "implementing", node: "implement", dispatched: true }, "web-dev is implementing it"],
    [{ status: "done", node: "doc-audit", dispatched: true }, "doc-auditor is working on it"],
    [{ status: "done", node: "accept" }, "Waiting for acceptance"],
  ];
  for (const [patch, text] of cases) assert.deepEqual(itemProgressLine(item(patch), null, now), { text, risk: false }, text);
  assert.deepEqual(itemProgressLine(item({ status: "done", node: "accept", acceptanceFailed: true }), null, now), { text: "Failed acceptance", risk: true });
  assert.equal((deriveTurn([item({ status: "in_review", gate: "before-implement", node: null })], ready) as { detail: string }).detail, "K-1 is ready for your approval");
});

it("reports acceptance by age and stays quiet for held or finished work", () => {
  assert.deepEqual(itemProgressLine(item({ status: "done", node: null, accepted: true }), "2026-10-01T00:00:00.000Z", now), { text: "Accepted 3 days ago", risk: false });
  assert.equal(itemProgressLine(item({ status: "on_hold" }), null, now), null);
  assert.equal(itemProgressLine(item({ status: "discarded", node: null }), null, now), null);
});

it("offers the item's own next command only when the banner would", () => {
  assert.deepEqual(itemNextStep(item({ status: "done", node: "accept" })), { kind: "continue", key: "K-1", line: "Continue the pipeline for K-1: accept — check the result against the plan." });
  assert.equal(itemNextStep(item({ status: "proposed", gate: "before-plan", node: null })), null);
  assert.equal(itemNextStep(item({ status: "on_hold" })), null);
  assert.equal(itemNextStep(item({ status: "done", node: "accept", acceptanceFailed: true })), null);
  assert.equal(itemNextStep(item({ status: "done", node: null, accepted: true })), null);
});
