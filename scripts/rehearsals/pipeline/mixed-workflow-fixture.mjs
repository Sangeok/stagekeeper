import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { ROLE_TOOLS, ROLE_FILE_TOOLS } from "../../../plugin/runtime/codex-agent.mjs";
import { QA_BROWSER_TOOLS } from "../../../plugin/runtime/qa/config.mjs";
import { RUNTIME_MARKER } from "../../../packages/shared/execution/client-runtime.mjs";
import { COMMON_DOCS } from "../../../packages/shared/templates/codex-bundle.mjs";
import { publishTemplateRelease } from "../../../src/server/templates/api.ts";
import { createBoardService, savePipelineDefinition, saveProjectModels, preparePipelineRun, startProjectWork } from "../../../src/server/pipeline/api.ts";
import { newToken } from "../../../src/server/tokens/api.ts";
import { createRepository, git, osLabel } from "../support/repository-fixture.ts";

export const codexModel = "gpt-6.1-terra";
export const claudeAlias = "opus";
const requirement = 'Export the named string message = "ready" from message.mjs. Create test/message.test.mjs using node:test and assert the exact string. Run npm test.';
const roleSteps = {
  "feature-scout": "## step:report\nRead README.md and add exactly one backlog feature with that Source, area \".\" and your receipt.runId. Complete agent_next.\nnext: done",
  pm: "## step:start\nFollow the assignment contract to select and register one eligible candidate. After board_propose succeeds, finish this step with its receipt.\nnext: report\n## step:report\nSummarize the registered assignment and finish with the report receipt.\nnext: done",
  dev: "## step:plan requires: planning\nWrite docs/plans/<KEY>.md to satisfy README.md. Include the exact module path message.mjs, test path test/message.test.mjs, expected named export, import from ../message.mjs and npm test. Request commit handoff with only the relative plan path. After commit use plan_submit and finish.\nnext: done\n## step:implement requires: implementing\nImplement the approved plan, matching its paths exactly.\nnext: verify\n## step:verify requires: implementing\nRun npm test in a snapshot and record the outcome.\nnext: report\n## step:report requires: implementing\nWrite docs/agents/app-dev/<KEY>.md. Ask for commit handoff with only that path. Submit the committed report and finish.\nnext: done",
  "plan-verifier": "## step:verify requires: in_review\nIndependently verify the committed plan against the README requirement, exact implementation/test paths, and selected verification paths. Check the promised test would detect an incorrect export. Complete with agent_next.\nnext: report\n## step:report\nReport only verified findings and close the step with agent_next.\nnext: done",
};
const runbook = "Read pipeline_next and the board. Work only on the current entry; use resident_dispatch for roles. For verification perform the main loop's own review, then dispatch the independent plan-verifier and record the clean result or handle defects. For final acceptance compare to the approved plan, inspect the committed changes, run npm test in a snapshot, confirm the developer and independent evidence, and verify the recorded implementation commit. Commit docs/agents/main-loop/<KEY>.md and submit the final report. The fixture owner opens the approval gate.";

function fixtureRows() {
  const rows = ["CLAUDE.runbook.md", "CODEX.runbook.md"].map(path => ({ path, body: RUNTIME_MARKER + "\n" + runbook + "\n" }));
  for (const path of COMMON_DOCS) rows.push({ path, body: path.endsWith("verification-paths.md")
    ? "Verification path 1: compare the plan with the README and the exact module and test paths. Check that a wrong value would fail the test." : "Keep the committed plan and role evidence." });
  for (const [agent, domain] of Object.entries(ROLE_TOOLS)) {
    if (["work-discoverer", "work-assigner"].includes(agent)) continue;
    const tools = [...ROLE_FILE_TOOLS[agent], ...domain.map(tool => "mcp__harness__" + tool)];
    if (agent === "qa-verifier") tools.push(...QA_BROWSER_TOOLS.map(tool => "mcp__harness_qa_browser__" + tool));
    const name = agent === "dev" ? "{{ws.agent}}" : agent;
    rows.push({ path: "agents/" + agent + ".md", body: [
      "---", "name: " + name, "description: Stagekeeper E2E role", "tools: " + tools.join(", "), "---", RUNTIME_MARKER,
      "Follow agent_next using the supplied role, entry, key and receipts.", roleSteps[agent] ?? "## step:report\nReport the evidence.\nnext: done", "",
    ].join("\n") });
  }
  return rows.map(row => ({ ...row, lang: "en" }));
}

export async function createMixedFixture(db, directory) {
  const scenario = "mixed-" + randomUUID().slice(0, 8), slug = scenario + "-" + osLabel();
  const root = createRepository(directory, scenario);
  const workspace = { id: "app", path: ".", agent: "app-dev", verify: ["npm test"] };
  writeFileSync(join(root, "harness.json"), JSON.stringify({ version: 1, language: "en", project: {
    owner: "stagekeeper-e2e", repo: slug, branch: "main", slug, name: slug,
  }, workspaces: [workspace] }));
  writeFileSync(join(root, "README.md"), requirement + "\n");
  git(root, ["add", "harness.json", "README.md"]); git(root, ["commit", "-qm", "Record the mixed-client requirement"]);
  const candidate = await publishTemplateRelease(db, { requestId: scenario, rows: fixtureRows(), source: {
    kind: "git", repository: "Sangeok/harness-templates", commit: "e".repeat(40),
  }, audit: { actor: "fixture", environment: "test", targetProfileId: "isolated", targetIdentityHash: "a".repeat(64), codeSha: "b".repeat(40), workflowRun: scenario } });
  if (!candidate.ok) throw new Error("Fixture template publication failed.");
  await db.templateChannel.update({ where: { id: "default" }, data: { mode: "versioned", legacyWritesBlocked: true, activeReleaseId: candidate.item.releaseId, revision: 1 } });
  const user = await db.user.create({ data: { login: slug, githubId: 9000101, subscription: { create: { plan: "max" } } } });
  const token = newToken();
  await db.userToken.create({ data: { userId: user.id, label: scenario, hash: token.hash } });
  const project = await db.project.create({ data: { slug, name: slug, repoOwner: "stagekeeper-e2e", repo: slug, branch: "main", language: "en",
    ownerUserId: user.id, workAutomationPaused: true,
    workspaces: { create: { wsId: workspace.id, path: workspace.path, agent: workspace.agent, verify: workspace.verify } } } });
  return { root, projectId: project.id, userId: user.id, token: token.plain };
}

async function prepareFixturePipeline(db, fixture, steps) {
  const { projectId, userId } = fixture;
  const defaults = await saveProjectModels(db, projectId, userId, 0, { codex: codexModel, claude: null });
  if (!defaults.ok) throw Error("Unable to save the Terra model default.");
  const slots = Object.fromEntries(steps.map(step => [step, randomUUID()]));
  const modelPolicy = { version: 1, slots, workflow: { client: "codex", model: null }, overrides: { [slots.verify]: { client: "claude", model: claudeAlias } } };
  const saved = await savePipelineDefinition(db, { projectId, userId, pipelineId: null, name: "Mixed models",
    expectedVersion: 0, definition: { steps, gates: ["before-implement"], modelPolicy } });
  if (saved.status !== "success") throw Error("Unable to save the mixed workflow.");
  const preview = await preparePipelineRun(db, projectId, userId, saved.pipelineId);
  if (!preview.ok) throw Error("Unable to prepare the mixed workflow.");
  return { pipelineId: saved.pipelineId, graphKey: preview.item.graphKey };
}

export async function startMixedFixture(db, fixture) {
  const { pipelineId, graphKey } = await prepareFixturePipeline(db, fixture, ["feature-scout", "assign-work", "plan", "verify", "implement", "accept"]);
  const started = await startProjectWork(db, fixture.projectId, fixture.userId, pipelineId, graphKey);
  if (!started.ok) throw Error("Unable to start the mixed workflow.");
}

export async function checkAssignmentFixtureResult(db, fixture, activeRun, summary, key) {
  const items = await db.boardItem.findMany({ where: { projectId: fixture.projectId }, include: { run: true, backlogItem: true } });
  assert.equal(items.length, 1);
  const [item] = items;
  const work = await db.pipelineWorkRun.findUniqueOrThrow({ where: { id: activeRun.id } });
  assert.equal(work.assignedBoardItemId, item.id);
  assert.equal(item.run.modelWorkRunId, work.id);
  assert.equal(item.run.node, "plan");
  assert.equal(item.backlogItem.key, key);
  assert.equal(item.agent, "app-dev");
  assert.deepEqual(item.selectionDecision.evidence, [{ key, quote: item.backlogItem.source }]);
  const roles = await db.agentRun.findMany({ where: { workRunId: work.id, workEntryId: activeRun.entryId, agent: "work-assigner" },
    include: { steps: { orderBy: { at: "asc" } } } });
  assert.equal(roles.length, 1);
  assert.ok(roles[0].closedAt);
  assert.deepEqual(roles[0].steps.map(step => [step.stepId, step.outcome, step.accepted]), [["start", "ok", true], ["report", "ok", true]]);
  assert.deepEqual(summary.attempts.filter(row => row.actor === "work-assigner").map(row => [row.state, row.observedModel]), [["done", codexModel]]);
  return { key, assignedItems: items.length, next: item.run.node };
}

export async function startPlanningFixture(db, fixture, key) {
  const { projectId, userId } = fixture;
  const pipeline = await prepareFixturePipeline(db, fixture, ["plan", "verify", "implement", "accept"]);
  const backlog = await db.backlogItem.create({ data: { projectId, key, title: "Provide the ready message", area: ".", source: "README.md", type: "feat" } });
  const board = createBoardService(db, { client: "codex", modelAware: true });
  const started = await board.startPipeline(projectId, userId, { ...pipeline, targetKind: "backlog", targetId: backlog.id, agent: "app-dev", expectedUpdatedAt: null });
  if (!started.ok) throw Error("Unable to start the item fixture: " + started.reason);
}

export async function submitVerifyFixturePlan(db, fixture, key) {
  const { root, projectId } = fixture;
  await startPlanningFixture(db, fixture, key);
  const planPath = "docs/plans/" + key + ".md";
  mkdirSync(join(root, "docs/plans"), { recursive: true });
  writeFileSync(join(root, planPath), requirement + "\n");
  git(root, ["add", planPath]);
  git(root, ["commit", "-qm", "Submit the fixture plan"]);
  const planCommit = git(root, ["rev-parse", "HEAD"]);
  const board = createBoardService(db, { client: "codex", modelAware: true });
  const submitted = await board.submitPlan(projectId, { key, path: planPath, commit: planCommit }, "app-dev");
  if (!submitted.ok) throw Error("Unable to submit the fixture plan: " + submitted.reason);
  return planCommit;
}

export async function approveFixtureImplementation(db, fixture, board, claude) {
  const { key } = board.backlogItem;
  assert.equal(board.run.node, "before-implement");
  assert.ok(board.planCommit && board.validation && board.status === "in_review");
  const plan = git(fixture.root, ["show", board.planCommit + ":docs/plans/" + key + ".md"]);
  assert.ok(plan.includes("test/message.test.mjs") && plan.includes("message.mjs"));
  const verdict = await db.modelAttempt.findFirst({ where: { runId: board.run.id, actor: "plan-verifier", state: "done", client: "claude", observedModel: claude } });
  assert.ok(verdict);
  const result = await createBoardService(db).gate(fixture.projectId, { key, gate: board.run.node, planCommit: board.planCommit,
    gateEntry: { runId: board.run.id, entryId: board.run.entryId } }, { actor: "human", actorRef: fixture.userId, channel: "web", expectedUpdatedAt: board.updatedAt });
  assert.ok(result.ok);
}

export async function checkDeveloperFixtureResult(db, fixture, board, summary, scenario, previousHead) {
  const complete = scenario === "completed", wrongKey = scenario === "wrong-key";
  const { key } = board.backlogItem;
  const implementing = board.run.node === "implement";
  assert.equal(summary.outcome, complete ? "completed" : "failed");
  assert.equal(summary.reason, complete ? null : wrongKey ? "dispatch-refused" : "step-incomplete");
  assert.deepEqual(summary.dispatch, { received: complete ? 2 : Number(wrongKey), roleTurnRequests: complete ? 2 : 0,
    roleStarts: complete ? 2 : 0, firstStop: wrongKey ? { stage: "item-binding", reason: "item-mismatch" } : null });
  const roles = summary.attempts.filter(row => row.actor === board.agent);
  assert.deepEqual(roles.map(row => [row.client, row.observedModel, row.state]),
    complete ? [["codex", codexModel, "paused"], ["codex", codexModel, "done"]] : []);
  assert.equal(summary.attempts.length, 1 + roles.length);
  const after = await db.boardItem.findUniqueOrThrow({ where: { id: board.id }, include: { run: true, reports: { where: { actor: board.agent } } } });
  const runs = await db.agentRun.findMany({ where: { projectId: fixture.projectId, pipelineRunId: board.run.id, pipelineEntryId: board.run.entryId },
    include: { steps: { orderBy: { at: "asc" } } } });
  assert.equal(runs.length, Number(complete));
  assert.equal(after.run.id, board.run.id);
  const head = git(fixture.root, ["rev-parse", "HEAD"]);
  if (implementing) {
    assert.equal(board.status, "implementing");
    assert.equal(after.planCommit, previousHead);
    assert.equal(after.acceptedAt, null);
    assert.equal(after.reports.length, Number(complete));
  }
  if (complete) {
    assert.equal(runs[0].key, key);
    assert.equal(runs[0].agent, board.agent);
    assert.ok(runs[0].closedAt);
    assert.equal(git(fixture.root, ["rev-parse", "HEAD^"]), previousHead);
    const changed = git(fixture.root, ["diff", "--name-only", previousHead, head]);
    if (implementing) {
      const report = after.reports[0];
      assert.equal(report.path, `docs/agents/${board.agent}/${key}.md`);
      assert.equal(report.agentRunId, runs[0].id);
      assert.equal(report.commit, head);
      assert.deepEqual(changed.split(/\r?\n/), [report.path, "message.mjs", "test/message.test.mjs"]);
      assert.match(git(fixture.root, ["show", head + ":" + report.path]), /npm test passed/);
      assert.equal(git(fixture.root, ["show", head + ":message.mjs"]), 'export const message = "ready";');
      assert.match(git(fixture.root, ["show", head + ":test/message.test.mjs"]), /assert\.equal\(message, "ready"\)/);
      assert.deepEqual(runs[0].steps.map(step => [step.stepId, step.outcome]), [["implement", "ok"], ["verify", "ok"], ["report", "handoff"], ["report", "ok"]]);
      const approval = await db.transitionEvent.findFirstOrThrow({ where: { boardItemId: board.id, actor: "human", from: "in_review", to: "implementing" } });
      assert.ok(runs[0].openedAt >= approval.at);
      assert.equal(after.run.node, "accept");
      assert.equal(after.status, "done");
    } else {
      assert.deepEqual(runs[0].steps.map(step => step.outcome), ["handoff", "ok"]);
      assert.equal(after.planPath, `docs/plans/${key}.md`);
      assert.equal(after.planCommit, head);
      assert.equal(after.run.node, "verify");
      assert.equal(after.status, "in_review");
      assert.equal(changed, after.planPath);
      assert.equal(git(fixture.root, ["show", head + ":" + after.planPath]), requirement);
    }
  } else {
    assert.equal(after.planCommit, board.planCommit);
    assert.equal(after.run.entryId, board.run.entryId);
    assert.equal(after.run.node, board.run.node);
    assert.equal(after.status, board.status);
    assert.equal(head, previousHead);
  }
  assert.equal(git(fixture.root, ["status", "--porcelain"]), "");
  return { key, planCommit: after.planCommit, ...(implementing && { implementationCommit: after.reports[0]?.commit ?? null }), next: after.run.node };
}

export async function checkVerifyFixtureResult(db, fixture, board, summary, scenario, planCommit, claude) {
  const activeRun = board.run;
  assert.equal(activeRun.node, "verify");
  const after = await db.boardItem.findUniqueOrThrow({ where: { id: board.id }, include: { run: true } });
  const revised = scenario === "revise", blocked = scenario === "blocked", stale = scenario === "stale-decision";
  const reviewed = scenario !== "no-review", complete = scenario === undefined || ["completed", "legacy-completed", "revise"].includes(scenario);
  const dispatchRequested = complete || scenario === "missing-paths";
  assert.equal(summary.outcome, complete || blocked ? "completed" : "failed");
  if (reviewed && !dispatchRequested && !blocked && !stale) assert.equal(summary.reason, "review-decision-missing");
  if (stale) assert.equal(summary.reason, "review-decision-refused");
  const pathCount = summary.planReview?.requiredPathCount;
  if (complete) assert.ok(Number.isInteger(pathCount) && pathCount > 0 && pathCount <= 30);
  const { afterReview, ...review } = summary.planReview;
  if (scenario !== undefined) {
    assert.equal(review.received, revised ? 2 : Number(reviewed));
    assert.equal(review.returned, review.received);
  } else assert.ok(review.returned >= 1);
  assert.equal(review.reviewedCommit, reviewed ? after.planCommit : null);
  assert.equal(review.verifierCommit, complete ? after.planCommit : null);
  assert.equal(review.reviewedBeforeDispatch, complete ? true : null);
  if (!complete) assert.equal(pathCount, null);
  if (scenario === "no-review") assert.equal(afterReview, null);
  else if (scenario === "return-only") assert.deepEqual(afterReview, []);
  else if (scenario === "command-ok" || scenario === "command-failed") {
    assert.deepEqual(afterReview, [{ tool: "role_command_exec", outcome: "returned",
      commandResult: { status: "exited", exitCode: scenario === "command-ok" ? 0 : 23, outputTruncated: false } }]);
  } else if (blocked || stale) {
    assert.deepEqual(afterReview, [{ tool: "resident_review_decide", decision: "blocked", blocker: "missing-input",
      planCommit: stale ? "0".repeat(40) : planCommit, outcome: stale ? "refused" : "held", ...(stale && { rpcCode: -32602 }) }]);
  } else if (scenario) {
    const expected = [
      { tool: "pipeline_next", outcome: "returned" },
      { tool: "role_file_read", target: "plan", outcome: "returned" },
      { tool: "role_file_read", target: "verification-paths", outcome: "returned" },
      { tool: "role_file_write", target: "scratch", outcome: "returned" },
      { tool: "role_file_read", target: "scratch", outcome: "returned" },
    ];
    if (revised) expected.push({ tool: "role_file_write", target: "scratch", outcome: "returned" },
      { tool: "resident_review_decide", decision: "revise-plan", planCommit, submittedCommit: after.planCommit, outcome: "submitted" },
      { tool: "resident_plan_review", outcome: "review" }, { tool: "resident_git", operation: "show", target: "plan", outcome: "returned" });
    if (scenario === "missing-paths" || scenario === "legacy-completed") expected.push({ tool: "resident_dispatch", outcome: complete ? "returned" : "refused", ...(!complete && { rpcCode: -32602 }) });
    else if (complete) expected.push({ tool: "resident_review_decide", decision: "request-verification", planCommit: after.planCommit, outcome: "done" });
    if (complete) expected.push({ tool: "pipeline_next", outcome: "returned" }, { tool: "validation_record", outcome: "returned" });
    assert.deepEqual(afterReview, expected);
  }
  const roles = summary.attempts.filter(row => row.actor === "plan-verifier");
  const passes = scenario === undefined ? roles.length : Number(complete);
  if (complete) assert.ok(passes >= 1);
  assert.deepEqual(summary.dispatch, { received: dispatchRequested ? Math.max(passes, 1) : 0, roleTurnRequests: passes, roleStarts: passes,
    firstStop: scenario === "missing-paths" ? { stage: "role-selection", reason: "invalid-role-briefing" } : null });
  assert.equal(roles.length, passes);
  assert.equal(summary.attempts.length, passes + 1);
  if (complete) {
    const planEvent = await db.transitionEvent.findFirstOrThrow({ where: { boardItemId: board.id, note: "plan" }, orderBy: { at: "desc" } });
    const independent = await db.modelAttempt.findFirstOrThrow({ where: { projectId: fixture.projectId,
      runId: activeRun.id, entryId: activeRun.entryId, actor: "plan-verifier", round: planEvent.id, state: "done" } });
    assert.equal(independent.round, planEvent.id);
    assert.deepEqual(summary.attempts[0], { actor: "main-loop", client: "codex", requestedModel: codexModel, observedModel: codexModel, state: "done" });
    for (const role of roles) assert.deepEqual(role, { actor: "plan-verifier", client: "claude", requestedModel: claudeAlias, observedModel: claude, state: "done" });
  }
  if (revised) {
    assert.notEqual(after.planCommit, planCommit);
    assert.equal(git(fixture.root, ["rev-parse", after.planCommit + "^"]), planCommit);
    assert.equal(git(fixture.root, ["diff", "--name-only", planCommit, after.planCommit]), after.planPath);
    assert.match(git(fixture.root, ["show", after.planCommit + ":" + after.planPath]), /Check the exported value against the README/);
  } else if (scenario !== undefined) assert.equal(after.planCommit, planCommit);
  else git(fixture.root, ["merge-base", "--is-ancestor", planCommit, after.planCommit]);
  assert.equal(after.run.node, complete ? "before-implement" : "verify");
  if (blocked) {
    assert.equal(after.status, "on_hold");
    assert.equal(after.results.at(-1), "The owner must supply the referenced acceptance input.");
    assert.equal(after.validation, null);
  } else if (!complete) {
    assert.equal(after.run.entryId, activeRun.entryId);
    assert.equal(after.status, "in_review");
    assert.deepEqual(after.results, board.results);
  }
  return { key: board.backlogItem.key, planCommit: after.planCommit, next: blocked ? "on_hold" : after.run.node };
}
