import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { copyLock } from "@/fsd/shared/lib/copy-lock";
import type { RunnerFacts, TurnRunner } from "./runner";
import { WATCH_LINE, deriveTurn, nextStepLine, turnItemOf, turnView, type TurnItem } from "./turn";

const ready = { tokenIssued: true, rosterSynced: true };
const cursorFor = (status: string, validation: string | null): { gate: string | null; node: string | null } => {
  switch (status) {
    case "proposed": return { gate: "before-plan", node: "before-plan" };
    case "planning": return { gate: null, node: "plan" };
    case "in_review": return validation === null ? { gate: null, node: "verify" } : { gate: "before-implement", node: "before-implement" };
    case "implementing": return { gate: null, node: "implement" };
    case "done": return { gate: null, node: "accept" };
    default: return { gate: null, node: null };
  }
};
const item = (key: string, status: string, validation: string | null = null, agent = "dev"): TurnItem => ({
  key,
  status,
  agent,
  accepted: false,
  acceptanceFailed: false,
  handoff: null,
  dispatched: true,
  activeAt: null,
  updatedAt: "2026-10-01T00:00:00.000Z",
  ...cursorFor(status, validation),
});
const failed = (key: string): TurnItem => ({ ...item(key, "done"), acceptanceFailed: true });
const accepted = (key: string): TurnItem => ({ ...item(key, "done"), accepted: true, gate: null, node: null });
const handoff = (key: string, note: string | null, status = "planning", agent = "web-dev"): TurnItem => ({
  ...item(key, status, null, agent),
  handoff: { step: status === "planning" ? "plan" : "report", note },
});

it("failure suppresses its old handoff line and preserves other ready work and gate destination", () => {
  const f = { ...failed("FAILED"), handoff: { step: "report", note: "old.md" } };
  assert.equal(nextStepLine(f), null);
  const turn = deriveTurn([f, item("READY", "planning"), item("GATE", "proposed")], ready);
  if (turn.kind !== "mine") assert.fail(turn.kind);
  assert.deepEqual(turn.open, { kind: "inbox" });
  assert.deepEqual(turn.next.map(n => n.key), ["READY"]);
  assert.equal(turn.detail, "GATE needs a plan request · FAILED failed acceptance");
  const multiple = deriveTurn([failed("A"), failed("B")], ready);
  if (multiple.kind !== "mine") assert.fail(multiple.kind);
  assert.equal(multiple.detail, "2 items failed acceptance");
  for (const dispatched of [true, false]) {
    const turn = deriveTurn([{ ...item("A", "done"), dispatched }], ready);
    if (turn.kind !== "theirs") assert.fail(turn.kind);
    assert.equal(turn.detail, "A is waiting for acceptance");
  }
});

describe("deriveTurn — setup", () => {
  it("describes included nodes for empty and completed boards", () => {
    const first = deriveTurn([], ready);
    assert.equal(first.kind, "setup");
    if (first.kind === "setup") assert.match(first.steps[2].detail, /Discover work finds candidates when included/);
    const idle = deriveTurn([accepted("DONE")], ready);
    assert.equal(idle.kind, "none");
    if (idle.kind === "none") assert.match(idle.detail, /Add work to the backlog or run a pipeline/);
  });
  it("points at running init in the repository while only a device is connected", () => {
    const turn = deriveTurn([], { tokenIssued: true, rosterSynced: false });
    assert.equal(turn.kind, "setup");
    if (turn.kind !== "setup") return;
    assert.equal(turn.current, 1);
    assert.deepEqual(
      turn.steps.map((s) => [s.key, s.done]),
      [["init", false], ["connect", true], ["run", false]],
    );
  });
  it("stops at step 3 until the pipeline puts an item on the board", () => {
    const turn = deriveTurn([], ready);
    assert.equal(turn.kind, "setup");
    if (turn.kind === "setup") assert.equal(turn.current, 3);
  });
  it("asks to connect this computer in the browser as the second step", () => {
    const turn = deriveTurn([], { tokenIssued: false, rosterSynced: false });
    if (turn.kind !== "setup") throw new Error("expected setup");
    assert.equal(turn.current, 1);
    assert.deepEqual(turn.steps[1], { key: "connect", title: "Connect this computer", detail: "Connect this computer when your browser opens.", done: false });
    assert.doesNotMatch(JSON.stringify(turn.steps), /token/i);
  });
  it("counts the device step done only while the owner has an active connection", () => {
    const connected = deriveTurn([], { tokenIssued: false, rosterSynced: true });
    assert.equal(connected.kind, "setup");
    if (connected.kind !== "setup") return;
    assert.equal(connected.current, 2);
    assert.deepEqual(connected.steps.map((s) => s.done), [true, false, false]);
  });
});

describe("deriveTurn — mine", () => {
  it("names a single item and says why pm is blocked at two open items", () => {
    const turn = deriveTurn([item("FEAT-01", "proposed"), item("FEAT-02", "planning")], ready);
    assert.equal(turn.kind, "mine");
    if (turn.kind !== "mine") return;
    assert.equal(turn.count, 1);
    assert.equal(turn.detail, "FEAT-01 needs a plan request");
    assert.equal(turn.why, "Assign work waits until you clear one.");
  });
  it("counts several and orders approval before plan requests", () => {
    const turn = deriveTurn(
      [item("FEAT-03", "in_review", "clean pass"), item("FEAT-01", "proposed"), item("FEAT-02", "proposed")],
      ready,
    );
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.detail, "FEAT-03 is ready for your approval · 2 items need a plan request");
    assert.equal(turn.count, 3);
  });
  it("an unverified plan on the verify node is theirs — the session's own round and plan-verifier are still ahead", () => {
    const turn = deriveTurn([item("FEAT-04", "in_review", null)], ready);
    if (turn.kind !== "theirs") assert.fail(turn.kind);
    assert.equal(turn.detail, "the plan for FEAT-04 is being verified");
    assert.deepEqual(turn.next, [{ kind: "continue", key: "FEAT-04", line: "Continue the pipeline for FEAT-04: verify — verify the plan." }]);
  });
  it("without a verify node the same item waits at before-implement, ready for approval like a verified one", () => {
    const atGate: TurnItem = { ...item("FEAT-04", "in_review", null), gate: "before-implement", node: "before-implement" };
    const turn = deriveTurn([atGate], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.detail, "FEAT-04 is ready for your approval");
    assert.equal(turn.why, null);
    assert.deepEqual(turn.next, []);
  });
  it("counts verified and unverified plans at before-implement as one approval category", () => {
    const unverified: TurnItem = { ...item("FEAT-04", "in_review", null), gate: "before-implement", node: "before-implement" };
    const turn = deriveTurn([item("FEAT-03", "in_review", "clean pass"), unverified], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.detail, "2 plans are ready for your approval");
    assert.equal(turn.count, 2);
  });
  it("a gate the five categories do not name still says where the item stands", () => {
    const atVerify: TurnItem = { ...item("FEAT-06", "in_review", null), gate: "before-verify", node: "before-verify" };
    const turn = deriveTurn([atVerify], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.detail, "FEAT-06 is waiting before Verify");

    const atDocAudit: TurnItem = { ...accepted("FEAT-07"), gate: "before-doc-audit", node: "before-doc-audit" };
    const tail = deriveTurn([atDocAudit], ready);
    if (tail.kind !== "mine") assert.fail(tail.kind);
    assert.equal(tail.detail, "FEAT-07 is waiting before Doc audit");

    const both = deriveTurn([atVerify, atDocAudit], ready);
    if (both.kind !== "mine") assert.fail(both.kind);
    assert.equal(both.detail, "2 items are waiting at a gate");
  });

  it("an acceptance gate says the gate, not the acceptance, so one item asks for one thing", () => {
    const atAccept: TurnItem = { ...item("FEAT-08", "done"), gate: "before-accept", node: "before-accept" };
    const turn = deriveTurn([atAccept], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.detail, "FEAT-08 is waiting before Accept");
    assert.equal((deriveTurn([item("FEAT-08", "done")], ready) as { detail: string }).detail, "FEAT-08 is waiting for acceptance");
  });

  it("on_hold never owns the banner", () => {
    const turn = deriveTurn([item("FEAT-05", "on_hold"), item("FEAT-01", "proposed")], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.count, 1);
  });

  it("a held item keeps its node but nobody is working on it", () => {
    const held = { ...item("FEAT-05", "on_hold"), node: "implement", gate: null };
    assert.equal(deriveTurn([held], ready).kind, "none");
    const withGate = deriveTurn([held, item("FEAT-01", "proposed")], ready);
    if (withGate.kind !== "mine") assert.fail(withGate.kind);
    assert.equal(withGate.count, 1);
  });

  it("a held item stopped at a gate or a commit is nobody's turn until it resumes", () => {
    const execution = { cursorNode: "before-verify", handoff: null, turnDispatched: false, activeAt: null };
    const row = { key: "FEAT-05", status: "on_hold", agent: "dev", acceptedAt: null, updatedAt: new Date("2026-10-01T00:00:00.000Z") };
    const held = turnItemOf(row, execution, false, 0);
    assert.equal(held.gate, null);
    assert.equal(deriveTurn([held], ready).kind, "none");
    const committed = turnItemOf(row, { ...execution, cursorNode: "plan", handoff: { step: "plan", note: "plan.md" } }, false, 0);
    assert.equal(deriveTurn([committed], ready).kind, "none");
    assert.equal(nextStepLine(committed), null);
    const resumed = deriveTurn([turnItemOf({ ...row, status: "in_review" }, execution, false, 0)], ready);
    if (resumed.kind !== "mine") assert.fail(resumed.kind);
    assert.equal(resumed.detail, "FEAT-05 is waiting before Verify");
  });
});

describe("deriveTurn — theirs and none", () => {
  it("does not claim an agent is working when nobody was dispatched yet", () => {
    const turn = deriveTurn([{ ...item("FEAT-01", "planning"), dispatched: false }], ready);
    if (turn.kind !== "theirs") assert.fail(turn.kind);
    assert.equal(turn.detail, "FEAT-01 is waiting for dev");
    assert.deepEqual(turn.next.map((n) => n.line), ["Continue the pipeline for FEAT-01: plan — dev writes the plan."]);
  });

  it("says the verify node is waiting on verification, not on an agent name", () => {
    const turn = deriveTurn([{ ...item("FEAT-04", "in_review", null), dispatched: false }], ready);
    if (turn.kind !== "theirs") assert.fail(turn.kind);
    assert.equal(turn.detail, "FEAT-04 is waiting for verification");
  });

  it("lists what agents are doing with the runbook line to continue", () => {
    const turn = deriveTurn([item("FEAT-01", "implementing"), item("FEAT-02", "planning", null, "web-dev")], ready);
    assert.equal(turn.kind, "theirs");
    if (turn.kind !== "theirs") return;
    assert.equal(turn.detail, "dev is implementing FEAT-01 · web-dev is writing the plan for FEAT-02");
    assert.deepEqual(
      turn.next.map((n) => n.line),
      [
        "Continue the pipeline for FEAT-01: implement — dev implements.",
        "Continue the pipeline for FEAT-02: plan — web-dev writes the plan.",
      ],
    );
  });

  it("an item at an item-bound verifier node is the session's work, with that verifier's line", () => {
    for (const [node, agent] of [["impl-verify", "impl-verifier"], ["qa", "qa-verifier"]] as const) {
      const turn = deriveTurn([{ ...item("FEAT-09", "done"), node }], ready);
      if (turn.kind !== "theirs") assert.fail(`${node}: ${turn.kind}`);
      assert.deepEqual(turn.next.map((n) => n.line), [`Continue the pipeline for FEAT-09: ${node} — ${agent} runs ${node}.`], node);
    }
  });
  it("is none when only accepted done and on_hold remain", () => {
    const turn = deriveTurn([accepted("FEAT-01"), item("FEAT-05", "on_hold")], ready);
    assert.equal(turn.kind, "none");
  });
});

describe("deriveTurn — acceptance and handoff", () => {
  it("done at accept is the session’s turn; accepted done owns nothing", () => {
    const turn = deriveTurn([item("FEAT-02", "done")], ready);
    if (turn.kind !== "theirs") assert.fail(turn.kind);
    assert.equal(turn.detail, "FEAT-02 is waiting for acceptance");
    assert.deepEqual(turn.next, [{ kind: "continue", key: "FEAT-02", line: "Continue the pipeline for FEAT-02: accept — check the result against the plan." }]);
    assert.equal(deriveTurn([accepted("FEAT-02")], ready).kind, "none");
  });
  it("a handoff is yours even while the item is planning; the commit line names the prepared file", () => {
    const turn = deriveTurn([handoff("FEAT-01", "docs/plans/FEAT-01.md")], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.count, 1);
    assert.equal(turn.detail, "FEAT-01 is waiting for your commit");
    assert.deepEqual(turn.next, [{ kind: "handoff", key: "FEAT-01", line: "Commit docs/plans/FEAT-01.md, then continue the pipeline for FEAT-01.", note: "docs/plans/FEAT-01.md" }]);
    assert.equal(nextStepLine(handoff("FEAT-01", null)), "Commit the prepared file, then continue the pipeline for FEAT-01.");
  });
  it("orders approval · acceptance · commit, and still says why pm is blocked", () => {
    const turn = deriveTurn(
      [handoff("FEAT-01", "docs/plans/FEAT-01.md"), failed("FEAT-02"), item("FEAT-03", "in_review", "clean pass")],
      ready,
    );
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.detail, "FEAT-03 is ready for your approval · FEAT-02 failed acceptance · FEAT-01 is waiting for your commit");
    assert.equal(turn.count, 3);
    assert.equal(turn.why, "Assign work waits until you clear one.");
    assert.deepEqual(turn.next.map((n) => n.key), ["FEAT-01"]);
  });
});

describe("deriveTurn — where the button goes", () => {
  it("opens the inbox when it has cards, the item page when the turn is only acceptance or a handoff", () => {
    const inbox = deriveTurn([item("FEAT-03", "in_review", "clean pass"), failed("FEAT-02")], ready);
    if (inbox.kind !== "mine") assert.fail(inbox.kind);
    assert.deepEqual(inbox.open, { kind: "inbox" });
    const page = deriveTurn([failed("FEAT-02"), item("FEAT-01", "implementing")], ready);
    if (page.kind !== "mine") assert.fail(page.kind);
    assert.deepEqual(page.open, { kind: "item", key: "FEAT-02" });
    const paused = deriveTurn([handoff("FEAT-01", "docs/plans/FEAT-01.md")], ready);
    if (paused.kind !== "mine") assert.fail(paused.kind);
    assert.deepEqual(paused.open, { kind: "item", key: "FEAT-01" });
    const held = deriveTurn([failed("FEAT-02"), item("FEAT-05", "on_hold")], ready);
    if (held.kind !== "mine") assert.fail(held.kind);
    assert.deepEqual(held.open, { kind: "inbox" });
  });
});

describe("nextStepLine", () => {
  it("has no line for states that wait on nobody in the terminal", () => {
    assert.equal(nextStepLine(item("FEAT-01", "proposed")), null);
    assert.equal(nextStepLine(item("FEAT-01", "in_review", "clean pass")), null);
    assert.equal(nextStepLine(accepted("FEAT-01")), null);
  });
});

describe("terminal steps while waiting on the owner", () => {
  it("keeps failed acceptance on the owner while other unstarted work remains visible", () => {
    const turn = deriveTurn([failed("ITEM-02"), { ...item("ITEM-01", "planning"), dispatched: false }], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.equal(turn.count, 1);
    assert.equal(turn.detail, "ITEM-02 failed acceptance");
    assert.equal(turn.why, null);
    assert.deepEqual(turn.open, { kind: "item", key: "ITEM-02" });
    assert.deepEqual(turn.next, [
      { kind: "continue", key: "ITEM-01", line: "Continue the pipeline for ITEM-01: plan — dev writes the plan." },
    ]);
  });
  it("does not duplicate a handoff's node and includes the other unstarted implement step", () => {
    const turn = deriveTurn([handoff("ITEM-02", "docs/plans/ITEM-02.md"), { ...item("ITEM-01", "implementing"), dispatched: false }], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.deepEqual(turn.next, [
      { kind: "handoff", key: "ITEM-02", line: "Commit docs/plans/ITEM-02.md, then continue the pipeline for ITEM-02.", note: "docs/plans/ITEM-02.md" },
      { kind: "continue", key: "ITEM-01", line: "Continue the pipeline for ITEM-01: implement — dev implements." },
    ]);
    assert.equal(turn.count, 1);
  });
  it("keeps a gate's inbox destination and includes verification/repeated project slots, excluding held items", () => {
    const gate = item("GATE", "proposed");
    const verifier = item("VERIFY", "in_review");
    const slot = { ...accepted("SCOUT"), node: "feature-scout#2", dispatched: false };
    const held = { ...item("HELD", "on_hold"), node: "plan" };
    const turn = deriveTurn([gate, verifier, slot, held], ready);
    if (turn.kind !== "mine") assert.fail(turn.kind);
    assert.deepEqual(turn.open, { kind: "inbox" });
    assert.equal(turn.count, 1);
    assert.deepEqual(turn.next.map((step) => step.key), ["VERIFY", "SCOUT"]);
    assert.match(turn.next[1].line, /feature-scout/);
  });
  it("locks the watch sentence to product-copy", () => assert.deepEqual([WATCH_LINE], copyLock("turn-banner-watch")));
});

describe("the first-run connect step", () => {
  it("reads exactly as product-copy.md §5 locks it", () => {
    const turn = deriveTurn([], { tokenIssued: true, rosterSynced: false });
    assert.equal(turn.kind, "setup");
    const init = turn.kind === "setup" ? turn.steps.find((step) => step.key === "init") : undefined;
    assert.deepEqual([init?.detail], copyLock("turn-banner-connect"));
  });
});

describe("deriveTurn — activity of the work it names", () => {
  it("carries the latest run activity and the latest change of the named work, ignoring held items", () => {
    const turn = deriveTurn([
      { ...item("A", "implementing"), activeAt: "2026-10-20T10:00:00.000Z", updatedAt: "2026-10-19T00:00:00.000Z" },
      { ...item("B", "planning"), activeAt: "2026-10-20T11:00:00.000Z", updatedAt: "2026-10-18T00:00:00.000Z" },
      { ...item("C", "planning"), dispatched: false, updatedAt: "2026-10-20T11:30:00.000Z" },
      { ...item("HELD", "on_hold"), updatedAt: "2026-10-20T11:59:00.000Z" },
    ], ready);

    if (turn.kind !== "theirs") assert.fail(turn.kind);
    assert.equal(turn.activeAt, "2026-10-20T11:00:00.000Z");
    assert.equal(turn.lastActivity, "2026-10-20T11:30:00.000Z");
  });
});

describe("turnView — whether agents are working", () => {
  const NOW = Date.parse("2026-10-20T12:00:00.000Z");
  const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();
  const runner = (patch: Partial<TurnRunner> = {}): TurnRunner => ({
    client: "claude", mode: "session", host: "desk", branch: null, permission: null, autostart: false, state: "idle",
    waitReason: null, stopReason: null, signinCode: null, limitedUntil: null, seenAt: minutesAgo(1), idleSince: null, lastActivity: null, ...patch,
  });
  const facts = (value: TurnRunner | null, paused = false): RunnerFacts => ({ runner: value, paused, renderedAt: new Date(NOW).toISOString() });
  const sessionWork = (activeAt: string | null) => deriveTurn([{ ...item("ITEM-01", "implementing"), activeAt }], ready);

  it("counts a dispatched run active in the last 60 minutes as working, with no runner", () => {
    assert.equal(turnView(sessionWork(minutesAgo(60)), facts(null), NOW), "theirs");
    assert.equal(turnView(sessionWork(minutesAgo(61)), facts(null), NOW), "idle");
    assert.equal(turnView(sessionWork(null), facts(null), NOW), "idle");
  });

  it("counts the work as moving only while a live runner can start the next step", () => {
    const stale = sessionWork(minutesAgo(90));
    for (const [name, value, expected] of [
      ["live idle runner", facts(runner()), "theirs"],
      ["waiting for Claude's usage limit", facts(runner({ mode: "resident", limitedUntil: minutesAgo(-30) })), "theirs"],
      ["paused while a step still runs", facts(runner({ state: "working", lastActivity: minutesAgo(5) }), true), "theirs"],
      ["paused and idle", facts(runner(), true), "idle"],
      ["waiting for a commit or stash", facts(runner({ state: "waiting", waitReason: "dirty" })), "idle"],
      ["waiting for its branch", facts(runner({ state: "waiting", waitReason: "branch" })), "idle"],
      ["silent", facts(runner({ seenAt: minutesAgo(5) })), "idle"],
      ["stopped", facts(runner({ state: "stopped", stopReason: "error" })), "idle"],
      ["no runner row", facts(null), "idle"],
    ] as const) assert.equal(turnView(stale, value, NOW), expected, name);
  });

  it("leaves your turn, nothing open and setup unchanged without a runner", () => {
    assert.equal(turnView(deriveTurn([item("FEAT-01", "proposed")], ready), facts(null), NOW), "mine");
    assert.equal(turnView(deriveTurn([accepted("DONE")], ready), facts(null), NOW), "none");
    assert.equal(turnView(deriveTurn([], ready), facts(null), NOW), "setup");
  });
});
