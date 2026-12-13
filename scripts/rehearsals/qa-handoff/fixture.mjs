import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { validateTestDatabaseUrl } from "../../lib/test-database.mjs";

export const qaAgent = "qa-verifier";
export const fixtureBranch = "harness/macos-a-z";
const developer = "app-dev";
const graph = ["plan", "implement", "qa", "accept"];
const verdicts = new Map([
  ["pass", { outcome: "ok", step: "report", actual: "The synthetic page returned the expected value." }],
  ["fail", { outcome: "failed", step: "failed-report", actual: "The synthetic page returned a different value." }],
  ["blocked", { outcome: "blocked", step: "blocked-report", actual: "The synthetic test environment was unavailable." }],
]);
const loopback = new Set(["127.0.0.1", "[::1]"]);
const syntheticNote = "Synthetic QA handoff rehearsal. No browser observations were collected.";

export function requireFact(test, reason) {
  if (!test) throw new Error(reason);
}

export function validateRequest({ repo, work, packageRoot, databaseUrl, key, server, verdict, models, signal }) {
  requireFact([repo, work, packageRoot].every(value => typeof value === "string" && path.isAbsolute(value))
    && path.resolve(repo) === path.join(path.resolve(work), "repo"), "QA rehearsal requires its own checkout");
  validateTestDatabaseUrl(databaseUrl);
  const database = new URL(databaseUrl);
  requireFact((loopback.has(database.hostname) || database.hostname === "localhost") && !database.search && !database.hash, "QA rehearsal database must be loopback");
  const target = new URL(server);
  requireFact(target.protocol === "http:" && loopback.has(target.hostname) && server === target.origin, "QA rehearsal server must be a loopback HTTP origin");
  requireFact(typeof key === "string" && /^[A-Za-z0-9_-]+$/.test(key), "QA rehearsal requires one safe item key");
  requireFact(verdicts.has(verdict) && typeof models === "boolean" && signal instanceof AbortSignal, "QA rehearsal mode and verdict required");
  signal.throwIfAborted();
}

async function startWork(db, context, input) {
  const { createBoardService, preparePipelineRun } = await import("../../../src/server/pipeline/api.ts");
  const { projectId, userId, key } = context;
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId },
    include: { runner: true, workspaces: true, _count: { select: { board: true, backlog: true, runs: true, workRuns: true } } } });
  requireFact(project.ownerUserId === userId && input.config.project.slug === project.slug && project.repoOwner === "stagekeeper-e2e"
    && project.defaultPipelineId && !project.runner && project.workspaces.length === 1 && project.workspaces[0].agent === developer
    && project._count.board === 0 && project._count.backlog === 1 && project._count.runs === 0 && project._count.workRuns === 0,
  "QA rehearsal requires an unused synthetic project");
  const ready = await preparePipelineRun(db, projectId, userId, project.defaultPipelineId);
  requireFact(ready.ok && isDeepStrictEqual(ready.item.nodes, graph)
    && ready.item.gates.length === 0 && !ready.item.modelPreview && ready.item.targets.length === 1,
  "Unexpected QA rehearsal pipeline definition");
  const [target] = ready.item.targets;
  requireFact(target.kind === "backlog" && target.key === key && !target.reason, "QA rehearsal backlog is unavailable");
  const started = await createBoardService(db, { client: "codex", installation: input.installation, requireInstallation: true }).startPipeline(projectId, userId, {
    pipelineId: project.defaultPipelineId, graphKey: ready.item.graphKey, targetId: target.id, targetKind: "backlog", agent: developer, expectedUpdatedAt: null,
  });
  requireFact(started.ok && started.item.key === key, "QA rehearsal pipeline start refused");
  return started.item.runId;
}

function writeArtifact(file, relative, contents) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, contents, { flag: "wx", mode: 0o600 });
  return { path: relative, hash: createHash("sha256").update(contents).digest("hex") };
}

export async function prepareFixture(db, context, input, installed, call) {
  const { repo, key, verdict } = context;
  const { dispatchBinding, commitResidentArtifacts, residentGit, safeTarget, verifierTarget } = installed;
  const git = (...args) => residentGit(repo, args, { timeout: 10000 });
  const { outcome, step, actual } = verdicts.get(verdict);
  const qaOrigin = new URL(input.config.qa?.baseUrl);
  requireFact(qaOrigin.protocol === "http:" && loopback.has(qaOrigin.hostname) && input.config.qa.baseUrl === qaOrigin.origin,
    "Synthetic QA observation requires a loopback fixture origin");
  const planPath = `docs/plans/${key}.md`;
  const implementationPath = `docs/agents/${developer}/${key}.md`;
  const reportPath = `docs/agents/${qaAgent}/${key}.md`;
  const write = (relative, contents) => writeArtifact(safeTarget(repo, relative), relative, contents);
  const next = () => call("pipeline_next", { key });
  const boardGet = () => call("board_get", { key });
  const runId = await startWork(db, context, input);

  async function openRole(node, agent, stepId) {
    const advice = await next();
    requireFact(advice.action === "dispatch" && advice.node === node && advice.agent === agent
      && advice.key === key && advice.entry?.runId === runId && advice.entry.slotId === node && !advice.modelTarget,
    "Unexpected QA rehearsal dispatch");
    const binding = dispatchBinding(advice, input.config.workspaces);
    const scope = { agent, key, entry: advice.entry };
    const first = await call("agent_next", scope);
    requireFact(first.step === stepId && first.agentRunId === first.receipt?.runId, "Unexpected initial rehearsal step");
    const advance = (current, result, note) => call("agent_next", { ...scope, agentRunId: first.agentRunId,
      stepId: current.step, receipt: current.receipt, outcome: result, ...(note !== undefined && { note }) });
    return { binding, first, advance };
  }

  async function handoff(role, current, relative, files) {
    const receipt = await role.advance(current, "handoff", relative);
    const pending = await next();
    requireFact(receipt.step === current.step && receipt.receipt.revision === current.receipt.revision + 1
      && pending.action === "wait" && pending.on === "handoff" && pending.note === relative
      && pending.resume?.agentRunId === receipt.agentRunId, "Fixture handoff did not bind the active report");
    const board = await boardGet();
    const committed = commitResidentArtifacts({ root: repo, branch: fixtureBranch, key, next: pending, board,
      workspaces: input.config.workspaces, files });
    requireFact(committed.path === relative && committed.commit === git("rev-parse", "HEAD"), "Fixture artifact commit was not recorded");
    return { receipt, pending, board, committed };
  }

  const plan = await openRole("plan", developer, "plan");
  const planArtifact = write(planPath, [
    "# Synthetic approved implementation plan", "", "Prepare a disposable QA report handoff fixture.",
    "Add qa-handoff-fixture.txt with a fixed synthetic application marker.", "The following report rehearsal uses synthetic evidence for the chosen verdict.", "",
  ].join("\n"));
  const planned = await handoff(plan, plan.first, planPath, [planArtifact]);
  const planCommit = planned.committed.commit;
  await call("plan_submit", { key, path: planPath, commit: planCommit });

  const implement = await openRole("implement", developer, "implement");
  const appArtifact = write("qa-handoff-fixture.txt", "Synthetic QA fixture application marker.\n");
  const implementationArtifact = write(implementationPath, "# Synthetic implementation report\n\nAdded the approved fixture marker.\n");
  const verify = await implement.advance(implement.first, "ok", "Created the synthetic implementation fixture.");
  requireFact(verify.step === "verify", "Synthetic implementation did not reach verification");
  requireFact(git("status", "--short").includes("qa-handoff-fixture.txt"), "Synthetic implementation marker missing");
  const implemented = await implement.advance(verify, "ok", "Observed the synthetic fixture marker.");
  requireFact(implemented.step === "report", "Synthetic implementation did not reach report");
  const implementation = await handoff(implement, implemented, implementationPath, [appArtifact, implementationArtifact]);
  const targetCommit = implementation.committed.commit;
  const implementationReport = await call("report_submit", {
    key, actor: developer, path: implementationPath, commit: targetCommit, runId: implementation.receipt.agentRunId,
  });
  requireFact((await implement.advance(implementation.receipt, "ok", "Recorded the synthetic implementation.")).done, "Synthetic implementation did not close");
  requireFact(targetCommit !== planCommit && implementationReport.commit === targetCommit, "Implementation report commit does not match the fixture");

  const qa = await openRole("qa", qaAgent, "start");
  const verification = await qa.advance(qa.first, "ok", syntheticNote);
  requireFact(verification.step === "verify", "Synthetic QA did not reach verification");
  const report = await qa.advance(verification, outcome, syntheticNote);
  requireFact(report.step === step, "Synthetic QA reached a different report step");
  const evidence = { verdict, targetCommit, baseUrl: verdict === "blocked" ? null : qaOrigin.origin,
    scenarios: [{ id: "synthetic-fixture", status: verdict, expected: "The synthetic page returns the fixture value.",
      actual, evidence: [syntheticNote] }] };
  const contents = `# Synthetic QA report handoff\n\n${syntheticNote}\n\nCopy the complete qa object unchanged into report_submit.\n\n\`\`\`json\n${JSON.stringify(evidence, null, 2)}\n\`\`\`\n`;
  const reportArtifact = write(reportPath, contents);
  const prepared = await handoff(qa, report, reportPath, [reportArtifact]);
  const { board, committed, receipt } = prepared;
  const expected = verifierTarget(repo, board, key);
  requireFact(expected.targetCommit === targetCommit && expected.planCommit === planCommit
    && committed.commit !== targetCommit && git("diff", "--name-only", targetCommit, committed.commit) === reportPath
    && git("status", "--porcelain=v1", "--untracked-files=all") === "", "Synthetic QA artifact changed the implementation or plan");
  const binding = { ...qa.binding, planPath, planCommit, qaBriefing: { targetCommit, testBuildIdentity: syntheticNote } };
  const initial = await call("board_get", { key, qaSubmission: { entry: binding.entry, agentRunId: receipt.agentRunId } });
  requireFact(initial.qaSubmission?.state === "unsubmitted", "Synthetic QA report was already submitted");
  return { ...prepared, binding, evidence, step, outcome, implementationReport, baseline: await snapshot(db, context, board.id) };
}

export async function snapshot(db, { projectId, userId }, boardId) {
  const [board, agents, pipelines, usage, attempts] = await Promise.all([
    db.boardItem.findUniqueOrThrow({ where: { id: boardId }, include: { reports: true, run: true,
      events: { where: { note: "report" }, select: { id: true } }, _count: { select: { acceptanceFailures: true } } } }),
    db.agentRun.findMany({ where: { projectId }, include: { steps: true }, orderBy: { id: "asc" } }),
    db.pipelineRun.count({ where: { boardItem: { projectId } } }),
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { usageRunCount: true, usageWindowStartedAt: true } }),
    db.modelAttempt.count({ where: { projectId } }),
  ]);
  return { board, agents, pipelines, usage, attempts };
}

export function verifyBaseline({ baseline, receipt, binding, step, outcome, committed, implementationReport }) {
  const before = baseline.board;
  const oldRun = baseline.agents.find(value => value.id === receipt.agentRunId);
  requireFact(baseline.pipelines === 1 && before.status === "done" && before.run?.node === "qa" && before.run?.entryId === binding.entry.entryId
    && before.run?.id === binding.entry.runId && before.reports.length === 1 && before.reports[0].id === implementationReport.id && before.events.length === 1
    && baseline.agents.length === 3 && baseline.agents.filter(row => row.agent === developer && row.closedAt).length === 2
    && baseline.agents.filter(row => row.agent === qaAgent).length === 1 && baseline.usage.usageRunCount === 3 && baseline.attempts === 0
    && before.planPath === binding.planPath && before.planCommit === binding.planCommit && before.acceptedAt === null && before._count.acceptanceFailures === 0 && before.reports[0].isAcceptance === false
    && oldRun?.pipelineRunId === binding.entry.runId && oldRun.pipelineEntryId === binding.entry.entryId
    && oldRun.templateReleaseId === before.run.templateReleaseId && oldRun.refused === 0
    && oldRun.agent === qaAgent && !oldRun.closedAt && oldRun.stepId === step && oldRun.revision === receipt.receipt.revision
    && oldRun.steps.length === 3
    && oldRun.steps.some(item => item.stepId === "verify" && item.outcome === outcome && item.accepted === true)
    && oldRun.steps.some(item => item.stepId === step && item.outcome === "handoff" && item.accepted === true
      && item.note === committed.path && item.receiptRevision === oldRun.revision - 1),
  "Unfinished QA handoff baseline could not be confirmed");
  return oldRun;
}

export function verifyLedger(fixture, current, advice) {
  const { baseline, receipt, binding, step, evidence, committed, implementationReport } = fixture;
  const before = baseline.board, after = current.board;
  const oldRun = verifyBaseline(fixture);
  const newRun = current.agents.find(value => value.id === receipt.agentRunId);
  const agentIds = snapshot => snapshot.agents.map(row => row.id);
  const afterEvidence = newRun?.steps.filter(item => item.stepId === step && item.accepted === true && item.outcome === "ok");
  requireFact(current.pipelines === 1 && isDeepStrictEqual(agentIds(baseline), agentIds(current)) && current.attempts === baseline.attempts
    && current.usage.usageRunCount === baseline.usage.usageRunCount
    && Number(current.usage.usageWindowStartedAt) === Number(baseline.usage.usageWindowStartedAt)
    && current.agents.every(row => row.agent !== "doc-auditor"),
  "QA handoff created additional role, pipeline, or usage records");
  requireFact(after.id === before.id && before.run?.id === after.run?.id && !after.run?.closedAt && after.status === "done"
    && newRun?.closedAt && newRun.agent === qaAgent && newRun.stepId === step && newRun.revision === oldRun.revision + 1
    && newRun.refused === oldRun.refused && newRun.pipelineRunId === binding.entry.runId && newRun.pipelineEntryId === binding.entry.entryId
    && newRun.templateReleaseId === before.run.templateReleaseId && newRun.steps.length === oldRun.steps.length + 1
    && afterEvidence?.length === 1 && afterEvidence[0].receiptRevision === receipt.receipt.revision
    && oldRun.steps.every(old => newRun.steps.some(item => item.id === old.id)),
  "QA handoff did not close the exact pending step");

  const reports = after.reports.filter(row => row.actor === qaAgent);
  const [stored] = reports;
  requireFact(after.reports.length === 2 && after.reports.some(row => row.id === implementationReport.id)
    && after.events.length === 2 && after.events.filter(row => row.id === before.events[0].id).length === 1
    && reports.length === 1 && stored.agentRunId === newRun.id && stored.boardItemId === after.id && stored.path === committed.path
    && stored.commit === committed.commit && stored.commit !== evidence.targetCommit && stored.isAcceptance === false
    && isDeepStrictEqual(stored.qa, evidence), "Stored QA report or report event differs from the prepared handoff");
  requireFact(!before.acceptedAt && !after.acceptedAt && !before._count.acceptanceFailures && !after._count.acceptanceFailures
    && after.reports.every(row => row.isAcceptance === false && row.actor !== "main-loop") && advice.key === binding.key
    && (evidence.verdict === "pass" ? advice.action === "accept" && advice.node === "accept" && after.run.node === "accept"
      : advice.action === "wait" && advice.on === "qa" && advice.node === "qa" && after.run.node === "qa" && after.run.entryId === binding.entry.entryId),
  "QA verdict advanced to an unexpected pipeline state");
}
