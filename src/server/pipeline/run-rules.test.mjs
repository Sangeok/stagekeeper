import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { HINT, decideHead, decideNext, listedInOverview } from "./run-rules";
import { handoffIsLive, scoutNodePending } from "./run-rules";
import { AUTO_SCOUT_DISABLED_REASON } from "@harness/app-core/pipeline/pipeline.mjs";
import { TEXT_LIMIT } from "@harness/app-core/pipeline/transitions.mjs";

const base = { key: "FEAT-01", version: 2, status: "planning", planCommit: null, agent: "web-dev", handoff: null, cap: null };

it("failed acceptance waits ahead of handoff/cap while all other cursor decisions stay intact", () => {
  const failure = { checks: [3, 5], note: "missing push" };
  assert.deepEqual(decideNext({ ...base, node: "accept", status: "done", acceptanceFailure: failure, handoff: { note: "old" }, cap: { ok: false, reason: "full" } }),
    { key: "FEAT-01", node: "accept", version: 2, action: "wait", on: "acceptance", ...failure });
  for (const node of [null, "before-accept", "plan", "implement", "doc-auditor#2"]) {
    assert.deepEqual(decideNext({ ...base, node, acceptanceFailure: failure }), decideNext({ ...base, node }));
  }
  assert.equal(decideNext({ ...base, node: "accept", acceptanceFailure: null }).action, "accept");
  assert.match(HINT.accept, /All pass:.*report_submit.*Any fails:.*acceptance_fail.*don't reopen/);
});

it("a held item waits for the owner at every node, ahead of gates, acceptance, handoff and the cap", () => {
  const cap = { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" };
  const failure = { note: "failed", path: "docs/agents/qa-verifier/FEAT-01.md", commit: "abc1234" };
  for (const node of ["plan", "verify", "implement", "impl-verify", "qa", "accept", "before-plan", "before-implement", null]) {
    assert.deepEqual(decideNext({ ...base, node, status: "on_hold", handoff: { note: "x" }, cap, hasResumableRun: true,
      acceptanceFailure: { checks: [1], note: "n" }, qaFailure: failure, implVerifyFailure: failure, format: "slots-v1", entry: { runId: "run-1", entryId: "entry-1", slotId: node } }),
    { key: "FEAT-01", node, version: 2, action: "wait", on: "hold", reason: "on hold — only the owner resumes it, on the web" }, String(node));
  }
});

it("the overview leaves out held items and keeps every other answer", () => {
  assert.equal(listedInOverview(decideNext({ ...base, node: "plan", status: "on_hold" })), false);
  for (const status of ["planning", "in_review", "implementing", "proposed", "done"]) {
    for (const node of ["plan", "verify", "implement", "accept", "before-implement", null]) assert.equal(listedInOverview(decideNext({ ...base, node, status })), true, `${status} ${node}`);
  }
});

it("resumable item and standalone PM runs bypass only the dispatch cap", () => {
  assert.equal(decideNext({ ...base, node: "implement", cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" }, hasResumableRun: true }).action, "dispatch");
  assert.equal(decideNext({ ...base, node: "before-implement", cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" }, hasResumableRun: true }).on, "gate");
  assert.equal(decideNext({ ...base, node: "implement", cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" }, hasResumableRun: true, handoff: { note: "commit" } }).on, "handoff");
  const head = { autoProposeEnabled: true, openCount: 1, availableBacklog: 1, cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" }, hasResumablePmRun: true };
  assert.equal(decideHead(head).action, "dispatch");
  assert.equal(decideHead({ ...head, availableBacklog: 0 }).action, "none");
  assert.equal(decideHead({ ...head, openCount: 2 }).action, "none");
  assert.equal(decideHead({ ...head, autoProposeEnabled: false }).action, "none");
});

it("slots-v1 dispatches and gates preserve the supplied execution identities", () => {
  const entry = { runId: "pipeline", entryId: "epoch", slotId: "doc-auditor#2" };
  const dispatched = decideNext({ ...base, node: entry.slotId, format: "slots-v1", entry });
  assert.equal(dispatched.agent, "doc-auditor");
  assert.deepEqual(dispatched.entry, entry);
  assert.equal(dispatched.hint, HINT["doc-audit"]);
  const gated = decideNext({ ...base, node: "before-doc-auditor#2", format: "slots-v1", entry });
  assert.deepEqual(gated.gateEntry, { runId: entry.runId, entryId: entry.entryId });
});

it("refuses an unregistered step or gate instead of completing, waiting, or dispatching", () => {
  for (const node of ["normalize-copy", "before-normalize-copy"]) {
    assert.throws(() => decideNext({ ...base, node, handoff: { note: "unrelated handoff" } }), /Unsupported pipeline step/);
  }
});

describe("decideNext (H.4)", () => {
  it("a closed run is done", () => {
    assert.deepEqual(decideNext({ ...base, node: null }), { key: "FEAT-01", node: null, version: 2, action: "done" });
  });
  it("a gate waits — boundary gates carry the boundary, others null", () => {
    assert.deepEqual(decideNext({ ...base, node: "before-plan", status: "proposed" }),
      { key: "FEAT-01", node: "before-plan", version: 2, action: "wait", on: "gate", format: null, gate: "before-plan", boundary: { from: "proposed", to: "planning" }, planCommit: null });
    assert.equal(decideNext({ ...base, node: "before-verify", status: "in_review", planCommit: "3f2a9c1" }).boundary, null);
    assert.equal(decideNext({ ...base, node: "before-verify", status: "in_review", planCommit: "3f2a9c1" }).planCommit, "3f2a9c1");
  });
  it("accept comes before handoff", () => {
    assert.equal(decideNext({ ...base, node: "accept", status: "done", handoff: { note: "x" } }).action, "accept");
  });
  it("a handoff on plan waits with the note", () => {
    assert.deepEqual(decideNext({ ...base, node: "plan", handoff: { note: "docs/plans/FEAT-01.md" } }),
      { key: "FEAT-01", node: "plan", version: 2, action: "wait", on: "handoff", note: "docs/plans/FEAT-01.md" });
  });
  it("the cap waits with its sentence", () => {
    const r = decideNext({ ...base, node: "plan", cap: { ok: false, reason: "Usage limit reached.", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" } });
    assert.equal(r.action, "wait");
    assert.equal(r.on, "cap");
    assert.equal(r.code, "USAGE_LIMIT_REACHED");
    assert.equal(r.resetAt, "2026-10-02T05:00:00.000Z");
  });
  it("plan and implement dispatch the item's dev; doc-audit dispatches doc-auditor; hint comes from HINT", () => {
    assert.deepEqual(decideNext({ ...base, node: "plan" }), { key: "FEAT-01", node: "plan", version: 2, action: "dispatch", format: null, agent: "web-dev", hint: HINT.plan });
    assert.equal(decideNext({ ...base, node: "implement", status: "implementing" }).agent, "web-dev");
    assert.equal(decideNext({ ...base, node: "doc-audit", status: "done" }).agent, "doc-auditor");
    assert.equal(decideNext({ ...base, node: "propose", status: "proposed" }).agent, "pm");
  });
  it("the verify hint ends a non-converging plan check with an agent hold instead of more rounds", () => {
    const dispatched = decideNext({ ...base, node: "verify" });
    assert.equal(dispatched.action, "dispatch");
    assert.equal(dispatched.agent, "plan-verifier");
    assert.match(dispatched.hint, /three plan-verifier passes in a row report defects/);
    assert.match(dispatched.hint, /no further plan edit/);
    assert.match(dispatched.hint, /board_transition\(\{ to: "on_hold", result \}\)/);
    assert.match(dispatched.hint, /Inbox/);
  });
  it("HINT covers every node the pipeline can stop on, accept included", () => {
    assert.deepEqual(Object.keys(HINT).sort(), ["accept", "assign-work", "discover-work", "doc-audit", "impl-verify", "implement", "plan", "propose", "qa", "scout", "scoutHead", "verify"]);
    assert.match(HINT.verify, /validation_record/);
    assert.match(HINT.verify, /verification-paths\.md/);
    assert.match(HINT.verify, /docs\/agents\/main-loop\/<KEY>\.md/);
    assert.match(HINT.verify, /round log states the decision, never that it was recorded/);
    assert.match(HINT.accept, /report_submit/);
  });

  it("the verify hint dispatches plan-verifier with the item key like the other item nodes", () => {
    assert.match(HINT.verify, /^Dispatch plan-verifier with the item key; it is an item role, not a project-scoped one\./);
    for (const node of ["plan", "implement", "impl-verify", "qa", "verify"]) assert.match(HINT[node], /with the item key/, node);
  });

  it("the verify hint names the length the server allows for the validation record", () => {
    assert.ok(HINT.verify.includes(`validation_record (${TEXT_LIMIT} characters or fewer)`));
  });

  it("the verify hint names the verifier the plugin includes for Claude Code", () => {
    assert.ok(HINT.verify.includes("in Claude Code invoke it as harness:reconciling-proposals-with-codebase"));
  });

  it("the verify hint closes main-loop reports once validation_record moves the item on and calls for none", () => {
    assert.match(HINT.verify, /Once validation_record moves the item on, the board takes no main-loop report until the acceptance in done\./);
    assert.doesNotMatch(HINT.verify, /report_submit/);
  });

  it("the verify hint revises a defect's whole class and keeps a mutation table of implementer mistakes for path 5", () => {
    assert.match(HINT.verify, /When a pass reports defects, revise for each defect's whole class/);
    assert.match(HINT.verify, /every member of a stated set at every position the behavior distinguishes/);
    assert.match(HINT.verify, /not only the input that showed it/);
    assert.match(HINT.verify, /For path 5, keep a mutation table in the plan's Tests section: one row per Source sentence and per Covered behavior, one column per kind of implementer mistake/);
    assert.match(HINT.verify, /two steps swapped, or a step applied per part instead of once; a wrong operator or built-in/);
    assert.match(HINT.verify, /in each cell one mutant and the test that kills it, or why that kind does not apply/);
    assert.match(HINT.verify, /Never key a mutant to a constant taken from the tested inputs\. Run every listed mutant in your own round and dispatch plan-verifier only when all of them die\./);
  });

  it("product-copy.md §13 hint table holds exactly the HINT sentences", () => {
    const copy = readFileSync(new URL("../../../docs/conventions/product-copy.md", import.meta.url), "utf8");
    const lines = copy.slice(copy.indexOf("**Hints** —")).split(/\r?\n/);
    const start = lines.findIndex(line => line.startsWith("| `"));
    const rows = lines.slice(start, lines.findIndex((line, i) => i > start && !line.startsWith("| `")));
    const table = Object.fromEntries(rows.map(line => /^\| `([^`]+)` \| (.+) \|$/.exec(line)).map(m => [m[1], m[2]]));
    assert.equal(rows.length, Object.keys(HINT).length);
    assert.deepEqual(table, HINT);
  });

  it("the implement hint has the briefing carry the step rule instead of the role's later steps", () => {
    assert.match(HINT.implement, /add this sentence verbatim: "Do only the step agent_next returns; the next step comes from agent_next\."/);
    assert.match(HINT.implement, /Describe none of the role's work, not even what to commit or submit/);
    assert.doesNotMatch(HINT.implement, /report_submit|submits a report|verify\/ok/);
  });

  it("the propose hint leaves the pick count to pm and the server", () => {
    assert.doesNotMatch(HINT.propose, /\b(one|two|1|2)\b/);
  });

  it("the assign-work hint points assignment_context at receipt.runId, not entry.runId", () => {
    assert.match(HINT["assign-work"], /assignment_context with receipt\.runId from your agent_next response, not entry\.runId\./);
  });

  it("accept carries its hint like every other answer", () => {
    const r = decideNext({ ...base, node: "accept", status: "done" });
    assert.equal(r.action, "accept");
    assert.equal(r.hint, HINT.accept);
  });
});

describe("decideHead (H.4)", () => {
  it("no propose node → none with the Backlog-tab reason", () => {
    const r = decideHead({ autoProposeEnabled: false, openCount: 0, availableBacklog: 3, cap: null });
    assert.equal(r.action, "none");
    assert.match(r.reason, /Backlog tab/);
  });
  it("two open items → none with the pm sentence", () => {
    assert.deepEqual(decideHead({ autoProposeEnabled: true, openCount: 2, availableBacklog: 3, cap: null }), { action: "none", reason: "open items: 2 (max 2)" });
  });
  it("the cap → none with its sentence; otherwise dispatch pm with HINT.propose", () => {
    assert.equal(decideHead({ autoProposeEnabled: true, openCount: 1, availableBacklog: 3, cap: { ok: false, reason: "Usage limit reached.", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" } }).reason, "Usage limit reached.");
    assert.deepEqual(decideHead({ autoProposeEnabled: true, openCount: 1, availableBacklog: 3, cap: null }), { action: "dispatch", agent: "pm", hint: HINT.propose });
  });

  it("the open-items rule still wins over an empty backlog — the owner clears one first", () => {
    const r = decideHead({ autoProposeEnabled: true, openCount: 2, availableBacklog: 0, cap: null });
    assert.equal(r.reason, "open items: 2 (max 2)");
  });
});

describe("handoffIsLive", () => {
  const at = (iso) => new Date(iso);

  it("is live while the item has not moved since the agent stopped", () => {
    assert.equal(handoffIsLive(at("2026-09-11T10:00:00Z"), at("2026-09-11T09:59:00Z")), true);
  });

  it("is stale once the item is written after the stop — the commit already happened", () => {
    assert.equal(handoffIsLive(at("2026-09-11T10:00:00Z"), at("2026-09-11T10:00:01Z")), false);
  });

  it("is stale at the same instant — ties go to the board, which is the newer fact", () => {
    assert.equal(handoffIsLive(at("2026-09-11T10:00:00Z"), at("2026-09-11T10:00:00Z")), false);
  });

  it("a stale handoff never reaches decideNext, so the node dispatches instead of waiting", () => {
    const live = decideNext({ ...base, node: "plan", handoff: { note: "docs/plans/FEAT-01.md" } });
    assert.equal(live.action, "wait");
    assert.equal(live.on, "handoff");
    const stale = decideNext({ ...base, node: "plan", handoff: null });
    assert.equal(stale.action, "dispatch");
    assert.equal(stale.agent, "web-dev");
  });
});

it("an empty backlog scouts once per change, with no duplicate graph dispatch and no Propose prerequisite", () => {
  const input = { autoScoutEnabled: true, autoProposeEnabled: true, openCount: 0, availableBacklog: 0, scoutedSinceChange: false, scoutNodePending: false, cap: null };
  assert.deepEqual(decideHead(input), { action: "dispatch", agent: "feature-scout", hint: HINT.scoutHead });
  assert.match(decideHead({ ...input, scoutedSinceChange: true }).reason, /already looked/);
  assert.match(decideHead({ ...input, scoutNodePending: true }).reason, /Scout node/);
  assert.equal(decideHead({ ...input, autoProposeEnabled: false }).agent, "feature-scout");
  assert.equal(decideHead({ ...input, autoProposeEnabled: false, openCount: 2 }).reason, "open items: 2 (max 2)");
  assert.equal(decideHead({ ...input, availableBacklog: 1 }).agent, "pm");
  assert.equal(decideHead({ ...input, cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" }, hasResumablePmRun: true }).reason, "full");
  assert.equal(decideHead({ ...input, cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" }, hasResumableScoutRun: true }).agent, "feature-scout");
  assert.equal(decideHead({ ...input, cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" }, hasResumableScoutRun: true, scoutedSinceChange: true }).action, "none");
  assert.equal(decideHead({ ...input, cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" }, availableBacklog: 1, hasResumableScoutRun: true }).reason, "full");
  assert.doesNotMatch(HINT.scout, /only when harness\.json\.scout is configured/);
  assert.match(HINT.scoutHead, /scouting-log/);
});
it("only an actual feature-scout dispatch suppresses a duplicate head dispatch", () => {
  assert.equal(scoutNodePending([]), false);
  assert.equal(scoutNodePending([decideNext({ ...base, node: "feature-scout#2" })]), true);
  assert.equal(scoutNodePending([decideNext({ ...base, node: "scout" })]), true);
  assert.equal(scoutNodePending([decideNext({ ...base, node: "scout", cap: { ok: false, reason: "full", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-02T05:00:00.000Z" } })]), false);
  assert.equal(scoutNodePending([decideNext({ ...base, node: "plan" })]), false);
});

it("turning automatic scouting off waits for manual backlog input while PM and configured Scout slots keep working", () => {
  const input = { autoScoutEnabled: false, autoProposeEnabled: true, openCount: 0, availableBacklog: 0, scoutedSinceChange: false, scoutNodePending: false, cap: null };
  assert.deepEqual(decideHead(input), { action: "none", reason: AUTO_SCOUT_DISABLED_REASON });
  assert.deepEqual(decideHead({ ...input, hasResumableScoutRun: true }), { action: "none", reason: AUTO_SCOUT_DISABLED_REASON });
  assert.equal(decideHead({ ...input, availableBacklog: 1 }).agent, "pm");
  assert.equal(decideNext({ ...base, node: "feature-scout#2" }).agent, "feature-scout");
  assert.match(decideHead({ ...input, scoutNodePending: true }).reason, /Scout node/);
  assert.equal(decideHead({ ...input, autoScoutEnabled: true }).agent, "feature-scout");
});

it("selects managed verify guidance while preserving the legacy review and shared defect policy", () => {
  const managed = decideNext({ ...base, node: "verify", managedReview: true });
  const legacy = decideNext({ ...base, node: "verify", managedReview: false });
  assert.equal(legacy.hint, HINT.verify);
  assert.equal(managed.agent, legacy.agent);
  assert.doesNotMatch(managed.hint, /docs\/agents\/main-loop\/|commit the round log, then/);
  for (const term of ["resident_plan_review", "scratch", "resident_dispatch", "requiredVerificationPaths", "validation_record", "resident_plan_submit"]) {
    assert.ok(managed.hint.includes(term), term);
  }
  for (const hint of [managed.hint, legacy.hint]) {
    assert.match(hint, /three plan-verifier passes in a row report defects/i);
    assert.match(hint, /Run every listed mutant/);
  }
  assert.deepEqual(decideNext({ ...base, node: "plan", managedReview: true }), decideNext({ ...base, node: "plan" }));
});
