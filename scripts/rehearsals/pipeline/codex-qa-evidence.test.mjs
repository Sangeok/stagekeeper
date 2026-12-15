import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { approveCodexQaGate } from "./codex-qa-evidence.mjs";

const commit = "a".repeat(40), tag = "1".repeat(32);
const baseUrl = "http://127.0.0.1:45442";
const cases = [["normal", "one-two"], ["whitespace", "empty"], ["zero", "RangeError"], ["fraction", "RangeError"]];

function snapshot(id, value) {
  const status = value === "empty" ? "    - status" : `    - status [ref=e10]: ${value}`;
  const marker = `QA ${tag} ${id} ${value}`;
  return [
    "- generic [active] [ref=e1]:",
    '  - heading "Slug preview" [level=1] [ref=e2]',
    `  - paragraph [ref=e3]: "Build: ${commit}"`,
    '  - button "Preview" [active] [ref=e8]',
    "  - paragraph [ref=e9]:",
    '    - text: "Result:"',
    status,
    `  - paragraph [ref=e11]: ${id === "fraction" ? `"${marker}"` : marker}`,
    "",
  ].join(id === "fraction" ? "\r\n" : "\n");
}

function fixture(t) {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "stagekeeper-codex-qa-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const artifactsDir = path.join(root, "browser");
  mkdirSync(artifactsDir);
  const paths = {};
  const scenarios = cases.map(([id, value], index) => {
    const basename = `page-2026-12-15T06-00-0${index}-000Z.yml`;
    paths[id] = path.join(artifactsDir, basename);
    writeFileSync(paths[id], snapshot(id, value));
    return { id, status: "pass", expected: value, actual: value, evidence: ["independent browser observation", `qa.artifactsDir/${basename}`] };
  });
  const qaReport = { boardItemId: "board", actor: "qa-verifier", qa: { verdict: "pass", baseUrl, targetCommit: commit, scenarios } };
  const completeStep = stepId => ({ stepId, outcome: "ok", accepted: true });
  const qaRun = {
    closedAt: new Date(2), pipelineEntryId: "qa-entry", stepId: "report",
    steps: [completeStep("verify"), completeStep("report")], reports: [qaReport],
  };
  const implementation = {
    commit, agentRun: { closedAt: new Date(1), pipelineEntryId: "impl-entry", stepId: "report", steps: [completeStep("report")] },
  };
  const board = {
    id: "board", agent: "app-dev", updatedAt: new Date(3), acceptedAt: null, project: { ownerUserId: "owner" },
    run: { id: "run", boardItemId: "board", entryId: "gate-entry", node: "before-accept", closedAt: null },
  };
  const next = { key: "QA-1", action: "wait", on: "gate", gate: "before-accept", gateEntry: { runId: "run", entryId: "gate-entry" } };
  const approvalCalls = [], reads = [];
  const state = { board, qaRuns: [qaRun], implementation };
  const options = { projectId: "project", userId: "owner", key: "QA-1", next, baseUrl, runTag: tag, artifactsDir,
    service: { gate: async (...args) => { approvalCalls.push(args); return { ok: true }; } },
    db: {
      boardItem: { findFirst: async ({ where }) => { reads.push(where); return state.board; } },
      agentRun: { findMany: async ({ where }) => { reads.push(where); return state.qaRuns; } },
      report: { findFirst: async ({ where }) => { reads.push(where); return state.implementation; } },
    },
  };
  function changeSnapshot(id, change) {
    writeFileSync(paths[id], change(readFileSync(paths[id], "utf8")));
  }
  return { options, board, qaRun, qaReport, scenarios, implementation, state, approvalCalls, reads, paths, changeSnapshot, root };
}

it("approves the checked owner, board time and current gate entry after four distinct matching snapshots", async t => {
  const data = fixture(t);
  data.scenarios.reverse();
  data.changeSnapshot("normal", text => text.replace("- generic [active]", "- generic"));

  await approveCodexQaGate(data.options);

  assert.deepEqual(data.approvalCalls, [[
    "project", { key: "QA-1", gate: "before-accept", gateEntry: { runId: "run", entryId: "gate-entry" } },
    { actor: "human", actorRef: "owner", channel: "web", expectedUpdatedAt: data.board.updatedAt },
  ]]);
  assert.deepEqual(data.reads, [
    { projectId: "project", discardedAt: null, backlogItem: { key: "QA-1" } },
    { projectId: "project", key: "QA-1", pipelineRunId: "run", agent: "qa-verifier" },
    { boardItemId: "board", actor: "app-dev", agentRun: { projectId: "project", key: "QA-1", pipelineRunId: "run", agent: "app-dev" } },
  ]);
});

for (const [name, modify] of [
  ["missing advice entry", ({ options }) => { delete options.next.gateEntry; }],
  ["advice for a different item", ({ options }) => { options.next.key = "previous"; }],
  ["advice for a prior run", ({ options }) => { options.next.gateEntry.runId = "previous"; }],
  ["advice for an old gate entry", ({ options }) => { options.next.gateEntry.entryId = "previous"; }],
  ["an already accepted board", ({ board }) => { board.acceptedAt = new Date(); }],
  ["an unowned board", ({ options }) => { options.userId = "foreign-owner"; }],
  ["a closed pipeline", ({ board }) => { board.run.closedAt = new Date(); }],
  ["a moved gate", ({ board }) => { board.run.node = "accept"; }],
]) {
  it(`does not approve ${name}`, async t => {
    const data = fixture(t);
    modify(data);
    await assert.rejects(approveCodexQaGate(data.options), { message: "codex-qa-gate-entry" });
    assert.deepEqual(data.approvalCalls, []);
  });
}

for (const [name, modify, reason] of [
  ["a missing current QA run", ({ state }) => { state.qaRuns = []; }, "run"],
  ["an unreadable QA run result", ({ state }) => { state.qaRuns = null; }, "run"],
  ["two QA runs", ({ state, qaRun }) => { state.qaRuns.push(qaRun); }, "run"],
  ["an open QA run", ({ qaRun }) => { qaRun.closedAt = null; }, "run"],
  ["missing verification", ({ qaRun }) => { qaRun.steps.shift(); }, "run"],
  ["unaccepted report terminal", ({ qaRun }) => { qaRun.steps[1].accepted = false; }, "run"],
  ["a failed accepted step", ({ qaRun }) => { qaRun.steps.push({ stepId: "verify", outcome: "failed", accepted: true }); }, "run"],
  ["multiple reports", ({ qaRun, qaReport }) => { qaRun.reports.push(qaReport); }, "run"],
  ["an unreadable QA report", ({ qaRun }) => { qaRun.reports[0] = null; }, "run"],
  ["a report from another board", ({ qaReport }) => { qaReport.boardItemId = "other-board"; }, "run"],
  ["a report from another actor", ({ qaReport }) => { qaReport.actor = "app-dev"; }, "run"],
  ["the gate entry reused as the QA entry", ({ qaRun }) => { qaRun.pipelineEntryId = "gate-entry"; }, "run"],
  ["a missing current implementation", ({ state }) => { state.implementation = null; }, "implementation"],
  ["an implementation closed after QA", ({ implementation }) => { implementation.agentRun.closedAt = new Date(3); }, "implementation"],
  ["a missing implementation report terminal", ({ implementation }) => { implementation.agentRun.steps = []; }, "implementation"],
  ["a stale implementation target", ({ qaReport }) => { qaReport.qa.targetCommit = "b".repeat(40); }, "report"],
  ["a different test page", ({ qaReport }) => { qaReport.qa.baseUrl += "/other"; }, "report"],
  ["a blocked report", ({ qaReport }) => { qaReport.qa.verdict = "blocked"; }, "report"],
  ["partial coverage", ({ scenarios }) => { scenarios.splice(1); }, "scenarios"],
  ["duplicate coverage", ({ scenarios }) => { scenarios[1] = scenarios[0]; }, "scenarios"],
  ["a replacement scenario", ({ scenarios }) => { scenarios[1].id = "invented-case"; }, "scenarios"],
  ["a failed case", ({ scenarios }) => { scenarios[0].status = "fail"; }, "scenarios"],
  ["a changed expectation", ({ scenarios }) => { scenarios[0].expected = "wrong"; }, "scenarios"],
  ["a contradictory result", ({ scenarios }) => { scenarios[1].actual = "old value remained"; }, "scenarios"],
]) {
  it(`rejects ${name} without a gate write`, async t => {
    const data = fixture(t);
    modify(data);
    await assert.rejects(approveCodexQaGate(data.options), { message: `codex-qa-${reason}` });
    assert.deepEqual(data.approvalCalls, []);
  });
}

for (const [name, modify] of [
  ["free prose in place of the reference", ({ scenarios, paths }) => { scenarios[0].evidence = [`See ${paths.normal}`]; }],
  ["an absolute path in place of the reference", ({ scenarios, paths }) => { scenarios[0].evidence = [paths.normal]; }],
  ["a traversing artifact reference", ({ scenarios }) => { scenarios[0].evidence[1] = scenarios[0].evidence[1].replace("/", "/../"); }],
  ["an unexpected basename", ({ scenarios }) => { scenarios[0].evidence[1] = "qa.artifactsDir/private.yml"; }],
  ["multiple artifact references in one scenario", ({ scenarios }) => { scenarios[0].evidence.push(scenarios[1].evidence[1]); }],
  ["the same artifact in two scenarios", ({ scenarios }) => { scenarios[1].evidence[1] = scenarios[0].evidence[1]; }],
]) {
  it(`refuses ${name}`, async t => {
    const data = fixture(t);
    modify(data);
    await assert.rejects(approveCodexQaGate(data.options), { message: "codex-qa-artifact-reference" });
    assert.deepEqual(data.approvalCalls, []);
  });
}

for (const [name, replaceFile] of [
  ["a missing file", () => {}],
  ["a directory", ({ paths }) => { mkdirSync(paths.normal); }],
  ["a symlink", ({ paths }) => { symlinkSync(paths.whitespace, paths.normal, "file"); }],
  ["a hard link", ({ paths }) => { linkSync(paths.whitespace, paths.normal); }],
  ["oversized content", ({ paths }) => { writeFileSync(paths.normal, Buffer.alloc(64 * 1024 + 1)); }],
  ["invalid UTF-8 content", ({ paths }) => { writeFileSync(paths.normal, Buffer.from([0xc0, 0xaf])); }],
]) {
  it(`refuses an artifact backed by ${name} without exposing its path`, async t => {
    const data = fixture(t);
    rmSync(data.paths.normal);
    replaceFile(data);
    await assert.rejects(approveCodexQaGate(data.options), { message: "codex-qa-artifact-file" });
    assert.deepEqual(data.approvalCalls, []);
  });
}

it("refuses a linked artifact directory", async t => {
  const data = fixture(t);
  const alias = path.join(data.root, "alias");
  symlinkSync(data.options.artifactsDir, alias, "junction");
  data.options.artifactsDir = alias;
  await assert.rejects(approveCodexQaGate(data.options), { message: "codex-qa-artifact-file" });
  assert.deepEqual(data.approvalCalls, []);
});

for (const [name, id, change] of [
  ["an earlier run tag", "normal", text => text.replace(tag, "2".repeat(32))],
  ["an earlier build", "normal", text => text.replace(commit, "b".repeat(40))],
  ["a missing click", "normal", text => text.replace(/^.*QA .*\n/m, "")],
  ["a marker in prose", "normal", text => text.replace("QA ", "Saw QA ")],
  ["a marker in a fake attribute", "normal", text => text.replace("paragraph [ref=e11]", "textbox [ref=e11]")],
  ["a marker nested in a different element", "normal", text => text.replace(/^  - paragraph \[ref=e11\]/m, "    - paragraph [ref=e11]")],
  ["a duplicate marker", "normal", text => text + `  - paragraph [ref=e12]: QA ${tag} normal one-two\n`],
  ["a duplicate build", "normal", text => text + `  - paragraph [ref=e12]: "Build: ${commit}"\n`],
  ["an extra root", "normal", text => text.replace("  - paragraph [ref=e11]", "- generic [ref=e12]:\n  - paragraph [ref=e11]")],
  ["a marker for a different case", "zero", text => text.replace(" zero RangeError", " fraction RangeError")],
  ["a marker and status that disagree", "normal", text => text.replace("status [ref=e10]: one-two", "status [ref=e10]: wrong")],
  ["an empty result without its node", "whitespace", text => text.replace("    - status\n", "")],
  ["an empty marker with old output", "whitespace", text => text.replace("    - status", "    - status [ref=e10]: one-two")],
  ["text appended to the empty status node", "whitespace", text => text.replace("    - status", '    - status\n      - text: "one-two"')],
  ["text appended to the empty result paragraph", "whitespace", text => text.replace("    - status", '    - status\n    - text: "one-two"')],
  ["competing status nodes", "whitespace", text => text.replace("    - status", "    - status\n    - status [ref=e10]: one-two")],
]) {
  it(`refuses ${name} even on a passing report`, async t => {
    const data = fixture(t);
    data.changeSnapshot(id, change);
    await assert.rejects(approveCodexQaGate(data.options), { message: "codex-qa-artifact-content" });
    assert.deepEqual(data.approvalCalls, []);
  });
}

it("does not return a rejected stale gate approval as success or expose the service reason", async t => {
  const data = fixture(t);
  const attempts = [];
  data.options.service.gate = async (...args) => { attempts.push(args); return { ok: false, reason: "private stale details" }; };
  await assert.rejects(approveCodexQaGate(data.options), { message: "codex-qa-gate-approval" });
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0][2].expectedUpdatedAt, data.board.updatedAt);
});

it("does not expose a failed ledger read", async t => {
  const data = fixture(t);
  data.options.db.report.findFirst = async () => { throw new Error("private ledger detail"); };
  await assert.rejects(approveCodexQaGate(data.options), { message: "codex-qa-ledger-read" });
  assert.deepEqual(data.approvalCalls, []);
});

it("refuses a gate call that returns no approval result", async t => {
  const data = fixture(t);
  data.options.service.gate = async () => null;
  await assert.rejects(approveCodexQaGate(data.options), { message: "codex-qa-gate-approval" });
});
