import assert from "node:assert/strict";
import { createBoardService } from "../../src/server/pipeline/api.ts";

const key = "FEAT-12";

function readBoard(client, id) {
  return client.boardItem.findUniqueOrThrow({ where: { id }, select: {
    status: true, updatedAt: true, currentRunId: true,
    run: { select: { id: true, entryId: true, node: true, versionId: true, templateReleaseId: true,
      agentRuns: { select: { id: true, agent: true, pipelineEntryId: true, templateReleaseId: true } } } },
    events: { where: { from: "proposed", to: "planning" }, select: { id: true } },
    _count: { select: { pipelineRuns: true } },
  } });
}

export async function openWaitingItem({ db, projectId, next }) {
  const { id } = await db(client => client.boardItem.create({
    data: { project: { connect: { id: projectId } }, agent: "app-dev", status: "proposed", reason: "Waiting for plan approval",
      backlogItem: { create: { projectId, key, title: "Update the clock display", area: "app", source: "distribution fixture" } } },
    select: { id: true },
  }));
  const wait = next(key);
  assert.deepEqual([wait.key, wait.action, wait.on, wait.gate], [key, "wait", "gate", "before-plan"]);
  const board = await db(client => readBoard(client, id));
  assert.ok(board.run?.entryId && board.run.templateReleaseId);
  assert.deepEqual(wait.gateEntry, { runId: board.run.id, entryId: board.run.entryId });
  assert.equal(wait.templateRelease.id, board.run.templateReleaseId);
  assert.deepEqual([board.status, board.currentRunId, board.run.node, board._count.pipelineRuns], ["proposed", board.run.id, "before-plan", 1]);
  assert.deepEqual(board.run.agentRuns, []);
  assert.deepEqual(board.events, []);
  return { id, key, projectId, board, wait };
}

export async function verifyApprovedResume({ db, userId, checkpoint, next, readRole }) {
  const { id, projectId, board, wait } = checkpoint;
  const resumed = next(key);
  assert.deepEqual(resumed, wait);
  assert.deepEqual(await db(client => readBoard(client, id)), board);

  const approve = () => db(client => createBoardService(client).gate(projectId,
    { key, gate: "before-plan", gateEntry: resumed.gateEntry },
    { actor: "human", actorRef: userId, channel: "web", expectedUpdatedAt: board.updatedAt }));
  const approval = await approve();
  assert.ok(approval.ok, approval.reason);
  const replay = await approve();
  assert.equal(replay.ok, false);
  assert.match(replay.reason, /stale gate entry/);
  const plan = next(key);
  assert.deepEqual([plan.key, plan.action, plan.node, plan.agent], [key, "dispatch", "plan", "app-dev"]);
  assert.equal(plan.entry.runId, board.currentRunId);
  assert.ok(plan.entry.entryId && plan.entry.entryId !== wait.gateEntry.entryId);
  assert.equal(plan.templateRelease.id, board.run.templateReleaseId);

  const first = readRole(plan);
  assert.equal(first.done, false);
  assert.equal(first.receipt.stepId, "plan");
  const repeated = next(key);
  assert.equal(repeated.action, "dispatch");
  assert.deepEqual(repeated.entry, plan.entry);
  assert.deepEqual(readRole(repeated).receipt, first.receipt);

  const after = await db(client => readBoard(client, id));
  assert.deepEqual([after.currentRunId, after._count.pipelineRuns, after.run.versionId, after.run.templateReleaseId],
    [board.currentRunId, 1, board.run.versionId, board.run.templateReleaseId]);
  assert.deepEqual([after.status, after.run.node, after.run.entryId, after.events.length], ["planning", "plan", plan.entry.entryId, 1]);
  assert.deepEqual(after.run.agentRuns, [{ id: first.receipt.runId, agent: plan.agent, pipelineEntryId: plan.entry.entryId,
    templateReleaseId: board.run.templateReleaseId }]);
  return { key, runId: after.currentRunId, gateEntryId: wait.gateEntry.entryId, planEntryId: plan.entry.entryId,
    templateReleaseId: after.run.templateReleaseId, transitions: after.events.length, agentRuns: after.run.agentRuns.length };
}
