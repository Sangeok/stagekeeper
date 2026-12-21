import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import path from "node:path";

const expectedResults = new Map([
  ["normal", "one-two"],
  ["whitespace", "empty"],
  ["zero", "RangeError"],
  ["fraction", "RangeError"],
]);
const artifactPrefix = "qa.artifactsDir/";
const snapshotName = /^page-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.yml$/;
const maximumSnapshotBytes = 64 * 1024;
const buildCommit = /^[a-f0-9]{40}$/;
const runTagPattern = /^[a-f0-9]{32}$/;

function snapshotBasename(evidence) {
  if (!Array.isArray(evidence) || evidence.some(value => typeof value !== "string")) {
    throw new Error("codex-qa-artifact-reference");
  }
  const artifacts = evidence.filter(value => value.startsWith(artifactPrefix));
  const basename = artifacts[0]?.slice(artifactPrefix.length);
  if (artifacts.length !== 1 || !snapshotName.test(basename) || basename !== path.basename(basename)) {
    throw new Error("codex-qa-artifact-reference");
  }
  return basename;
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function readableSnapshot(stat) {
  return stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= maximumSnapshotBytes;
}

function readSnapshot(artifactsDir, basename) {
  const failure = () => new Error("codex-qa-artifact-file");
  try {
    const directory = lstatSync(artifactsDir);
    if (!directory.isDirectory() || realpathSync.native(artifactsDir) !== artifactsDir) throw failure();
    const filename = path.join(artifactsDir, basename);
    const listed = lstatSync(filename);
    if (!readableSnapshot(listed)) throw failure();

    const handle = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = fstatSync(handle);
      if (!sameFile(opened, listed) || !readableSnapshot(opened)) throw failure();

      const bytes = Buffer.alloc(opened.size + 1);
      let size = 0;
      while (size < bytes.length) {
        const read = readSync(handle, bytes, size, bytes.length - size, null);
        if (read === 0) break;
        size += read;
      }
      const after = fstatSync(handle);
      const current = lstatSync(filename);
      if (size !== opened.size || size !== after.size || opened.mtimeMs !== after.mtimeMs
        || opened.ctimeMs !== after.ctimeMs || !readableSnapshot(after) || !readableSnapshot(current)
        || !sameFile(after, current) || !sameFile(directory, lstatSync(artifactsDir))
        || realpathSync.native(artifactsDir) !== artifactsDir) throw failure();
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    } finally {
      closeSync(handle);
    }
  } catch {
    throw failure();
  }
}

function verifySnapshot(snapshot, commit, tag, id, expected) {
  const lines = snapshot.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const paragraph = /^  - paragraph(?: \[active\])? \[ref=[a-z0-9]+\](?::(?: (.*))?)?$/;
  const resultLabel = '    - text: "Result:"';
  const resultStatus = expected === "empty" ? /^    - status$/ : new RegExp(`^    - status(?: \\[active\\])? \\[ref=[a-z0-9]+\\]: ${expected}$`);
  const values = lines.map(line => paragraph.exec(line)?.[1]).filter(value => value !== undefined);
  const builds = values.filter(value => /^"?Build: /.test(value));
  const markers = values.filter(value => /^"?QA /.test(value));
  const marker = `QA ${tag} ${id} ${expected}`;
  const statuses = lines.filter(line => /^\s*- status(?:\s|:|$)/.test(line));
  const result = lines.indexOf(resultLabel);
  const afterResult = lines[result + 2];

  if (!/^- generic(?: \[active\])? \[ref=[a-z0-9]+\]:$/.test(lines[0])
    || lines.slice(1).some(line => !line.startsWith("  "))
    || builds.length !== 1 || builds[0] !== `"Build: ${commit}"`
    || markers.length !== 1 || (markers[0] !== marker && markers[0] !== `"${marker}"`)
    || result < 2 || lines.lastIndexOf(resultLabel) !== result
    || !/^  - paragraph(?: \[active\])? \[ref=[a-z0-9]+\]:$/.test(lines[result - 1])
    || statuses.length !== 1 || !resultStatus.test(lines[result + 1])
    || (afterResult !== undefined && !afterResult.startsWith("  - "))) {
    throw new Error("codex-qa-artifact-content");
  }
}

function verifyScenarios(report, commit, { baseUrl, runTag, artifactsDir }) {
  if (!buildCommit.test(commit) || !runTagPattern.test(runTag)
    || report?.targetCommit !== commit || report.baseUrl !== baseUrl || report.verdict !== "pass") {
    throw new Error("codex-qa-report");
  }
  const scenarios = report.scenarios;
  if (!Array.isArray(scenarios) || scenarios.length !== expectedResults.size
    || new Set(scenarios.map(scenario => scenario?.id)).size !== expectedResults.size) {
    throw new Error("codex-qa-scenarios");
  }
  const used = new Set();
  for (const scenario of scenarios) {
    const expected = expectedResults.get(scenario?.id);
    if (!expected || scenario.status !== "pass" || scenario.expected !== expected || scenario.actual !== expected) {
      throw new Error("codex-qa-scenarios");
    }
    const basename = snapshotBasename(scenario.evidence);
    if (used.has(basename)) throw new Error("codex-qa-artifact-reference");
    used.add(basename);
    verifySnapshot(readSnapshot(artifactsDir, basename), commit, runTag, scenario.id, expected);
  }
}

function hasSucceeded(run, stepIds) {
  return run?.closedAt instanceof Date && run.stepId === "report" && Array.isArray(run.steps)
    && !run.steps.some(step => step.accepted && ["failed", "blocked"].includes(step.outcome))
    && stepIds.every(stepId => run.steps.some(step => step.stepId === stepId && step.accepted === true && step.outcome === "ok"));
}

async function currentBoard(db, projectId, key) {
  try {
    return await db.boardItem.findFirst({
      where: { projectId, discardedAt: null, backlogItem: { key } },
      orderBy: { proposedOn: "desc" },
      select: {
        id: true, agent: true, updatedAt: true, acceptedAt: true,
        project: { select: { ownerUserId: true } },
        run: { select: { id: true, boardItemId: true, entryId: true, node: true, closedAt: true } },
      },
    });
  } catch {
    throw new Error("codex-qa-ledger-read");
  }
}

async function currentReports(db, board, projectId, key) {
  const assignment = { projectId, key, pipelineRunId: board.run.id };
  const stages = { select: { stepId: true, outcome: true, accepted: true } };
  const role = { closedAt: true, pipelineEntryId: true, stepId: true, steps: stages };
  try {
    return await Promise.all([
      db.agentRun.findMany({
        where: { ...assignment, agent: "qa-verifier" },
        take: 2, orderBy: { openedAt: "desc" },
        select: {
          ...role,
          reports: { take: 2, select: { boardItemId: true, actor: true, qa: true } },
        },
      }),
      db.report.findFirst({
        where: { boardItemId: board.id, actor: board.agent, agentRun: { ...assignment, agent: board.agent } },
        orderBy: [{ at: "desc" }, { id: "desc" }],
        select: { commit: true, agentRun: { select: role } },
      }),
    ]);
  } catch {
    throw new Error("codex-qa-ledger-read");
  }
}

export async function approveCodexQaGate({ db, service, projectId, userId, key, next, baseUrl, runTag, artifactsDir }) {
  const gateEntry = next?.gateEntry;
  if (next?.action !== "wait" || next.on !== "gate" || next.gate !== "before-accept"
    || next.key !== key || !gateEntry?.runId || !gateEntry.entryId) {
    throw new Error("codex-qa-gate-entry");
  }
  const board = await currentBoard(db, projectId, key);
  if (!board || board.project?.ownerUserId !== userId || board.acceptedAt !== null
    || !(board.updatedAt instanceof Date) || board.run?.boardItemId !== board.id
    || board.run.node !== "before-accept" || board.run.closedAt !== null
    || board.run.id !== gateEntry.runId || board.run.entryId !== gateEntry.entryId) {
    throw new Error("codex-qa-gate-entry");
  }

  const [qaRuns, implementation] = await currentReports(db, board, projectId, key);
  const qaRun = qaRuns?.[0];
  const qaReport = qaRun?.reports?.[0];
  if (qaRuns?.length !== 1 || !hasSucceeded(qaRun, ["verify", "report"]) || !qaRun.pipelineEntryId
    || qaRun.pipelineEntryId === gateEntry.entryId || qaRun.reports?.length !== 1
    || qaReport?.boardItemId !== board.id || qaReport.actor !== "qa-verifier") {
    throw new Error("codex-qa-run");
  }
  const developer = implementation?.agentRun;
  if (!hasSucceeded(developer, ["report"]) || !developer.pipelineEntryId
    || developer.pipelineEntryId === qaRun.pipelineEntryId || developer.pipelineEntryId === gateEntry.entryId
    || developer.closedAt > qaRun.closedAt) {
    throw new Error("codex-qa-implementation");
  }
  verifyScenarios(qaReport.qa, implementation.commit, { baseUrl, runTag, artifactsDir });

  let approved;
  try {
    approved = await service.gate(projectId, { key, gate: "before-accept", gateEntry },
      { actor: "human", actorRef: userId, channel: "web", expectedUpdatedAt: board.updatedAt });
  } catch {
    throw new Error("codex-qa-gate-approval");
  }
  if (approved?.ok !== true) throw new Error("codex-qa-gate-approval");
}
