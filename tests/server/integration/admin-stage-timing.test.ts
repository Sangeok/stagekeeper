import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it, type TestContext } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../../../src/generated/prisma/client";
import { approveWorkGate, createBoardService } from "../../../src/server/pipeline/api";
import { connections, fixture, seedPipelineVersion, testDatabaseUrl } from "./support";

type Transaction = Prisma.TransactionClient;
const database = decodeURIComponent(new URL(testDatabaseUrl()).pathname.slice(1));
const capturesHere = ["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"].includes(database);
const captureTest = { skip: capturesHere ? false : "Stage observation requires an approved synthetic database." };
const nodes = ["discover-work#2", "assign-work", "plan", "verify", "implement", "accept", "doc-auditor#2"];
const gates = ["before-assign-work", "before-plan", "before-doc-auditor#2"];
const enable = (tx: Transaction) => tx.$executeRaw`SET LOCAL stagekeeper.capture_pipeline = 'on'`;

async function setup(t: TestContext, status = "proposed") {
  const pool = connections(1);
  const [db] = pool.all;
  const f = await fixture(db, { status, plan: "pro" });
  t.after(async () => {
    try {
      await db.user.deleteMany({ where: { id: f.userId } });
    } finally {
      await pool.disconnect();
    }
  });
  const version = await seedPipelineVersion(db, {
    projectId: f.projectId, version: 1, nodes, gates, createdBy: f.userId, format: "slots-v1",
  });
  const item = (tx: Transaction, node: string, entryId: string | null, versionId = version.id) =>
    tx.pipelineRun.create({ data: { boardItemId: f.boardItemId, versionId, node, entryId } });
  const work = (tx: Transaction, node: string, entryId: string) =>
    tx.pipelineWorkRun.create({ data: { projectId: f.projectId, versionId: version.id, node, entryId, inputKey: "fixture" } });
  const current = (tx: Transaction, itemRunId: string) =>
    tx.boardItem.update({ where: { id: f.boardItemId }, data: { currentRunId: itemRunId, updatedAt: f.updatedAt } });
  const approval = (tx: Transaction, actorId = f.userId) =>
    tx.transitionEvent.create({ data: {
      boardItemId: f.boardItemId, actor: "human", actorId, channel: "web", from: "proposed", to: "planning",
    } });
  const completion = (tx: Transaction, runId: string) =>
    tx.transitionEvent.create({ data: {
      boardItemId: f.boardItemId, actor: "pipeline", actorId: runId, from: "done", to: "done", note: `pipeline-completed:${runId}`,
    } });
  return { db, f, version, item, work, current, approval, completion };
}

async function stages(tx: Transaction, where: Prisma.PipelineStageObservationWhereInput) {
  const rows = await tx.pipelineStageObservation.findMany({
    where, select: { entryId: true, stage: true, gate: true, outcome: true, startedAt: true, endedAt: true },
  });
  return Object.fromEntries(rows.map(row => [row.entryId, row]));
}

it("requires both the synthetic database and session opt-in, with no backfill of unchanged cursors", async t => {
  const { db, item, work } = await setup(t);
  const initial = await item(db, "before-plan", "unobserved");
  const unobservedWork = await work(db, "discover-work#2", "unobserved");
  const scope = { OR: [{ itemRunId: initial.id }, { workRunId: unobservedWork.id }] };
  assert.deepEqual(await stages(db, scope), {});

  await db.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL stagekeeper.capture_pipeline = 'off'`;
    await tx.pipelineRun.update({ where: { id: initial.id }, data: { node: "plan", entryId: "still-unobserved" } });
  });
  assert.deepEqual(await stages(db, scope), {});

  await db.$transaction(async tx => {
    await enable(tx);
    await tx.pipelineRun.update({ where: { id: initial.id }, data: { node: "plan" } });
    await tx.pipelineWorkRun.update({ where: { id: unobservedWork.id }, data: { node: "discover-work#2" } });
    await tx.pipelineWorkRun.update({ where: { id: unobservedWork.id }, data: { closedAt: new Date() } });
    const legacy = await item(tx, "plan", null);
    const empty = await work(tx, "discover-work#2", "");
    assert.deepEqual(await stages(tx, { OR: [{ itemRunId: legacy.id }, { workRunId: empty.id }] }), {});
    assert.deepEqual(await stages(tx, scope), {});

    await tx.pipelineRun.update({ where: { id: initial.id }, data: { node: "verify", entryId: "first-observed" } });
    assert.deepEqual(Object.keys(await stages(tx, scope)), capturesHere ? ["first-observed"] : []);
  });
  await db.pipelineRun.update({ where: { id: initial.id }, data: { node: "implement", entryId: "off-again" } });
  assert.deepEqual(Object.keys(await stages(db, scope)), capturesHere ? ["first-observed"] : []);
});

it("records actual item and work approvals, normal advancement and normal item completion", captureTest, async t => {
  const { db, f, item, work, current } = await setup(t);
  const captured = new PrismaClient({
    adapter: new PrismaPg({ connectionString: testDatabaseUrl(), options: "-c stagekeeper.capture_pipeline=on" }),
  });
  t.after(() => captured.$disconnect());
  const [itemRun, workRun] = await db.$transaction(async tx => {
    await enable(tx);
    const itemRun = await item(tx, "before-plan", "plan-gate");
    await current(tx, itemRun.id);
    const workRun = await work(tx, "before-assign-work", "assign-gate");
    return [itemRun, workRun];
  });
  const board = createBoardService(captured);
  const caller = { actor: "human", actorRef: f.userId, channel: "web", expectedUpdatedAt: f.updatedAt } as const;
  assert.equal((await board.gate(f.projectId, {
    key: f.key, gate: "before-plan", gateEntry: { runId: itemRun.id, entryId: "stale" },
  }, caller)).ok, false);
  assert.equal((await stages(db, { itemRunId: itemRun.id }))["plan-gate"].outcome, "open");
  const approved = await board.gate(f.projectId, {
    key: f.key, gate: "before-plan", gateEntry: { runId: itemRun.id, entryId: "plan-gate" },
  }, caller);
  assert.equal(approved.ok, true, approved.ok ? undefined : approved.reason);
  const approvedWork = await approveWorkGate(captured, f.projectId, f.userId, {
    runId: workRun.id, entryId: "assign-gate", slotId: "before-assign-work",
  });
  assert.equal(approvedWork.ok, true, approvedWork.ok ? undefined : approvedWork.reason);
  const entered = await db.pipelineRun.findUniqueOrThrow({ where: { id: itemRun.id } });
  assert.equal(entered.node, "plan");
  assert.ok(entered.entryId);
  const plan = await board.submitPlan(f.projectId, { key: f.key, path: "fixture-plan", commit: "a".repeat(40) }, "fixture-agent");
  assert.equal(plan.ok, true);
  const [itemStages, workStages] = await Promise.all([
    stages(db, { itemRunId: itemRun.id }), stages(db, { workRunId: workRun.id }),
  ]);
  assert.equal(itemStages["plan-gate"].outcome, "approved");
  assert.equal(itemStages["plan-gate"].gate, true);
  assert.equal(itemStages[entered.entryId].outcome, "advanced");
  assert.equal(itemStages[entered.entryId].gate, false);
  assert.equal(workStages["assign-gate"].outcome, "approved");
  assert.equal(workStages["assign-gate"].stage, "assignment");

  const last = await captured.$transaction(async tx => {
    await tx.boardItem.update({ where: { id: f.boardItemId }, data: { status: "done" } });
    const last = await item(tx, "doc-auditor#2", "last-audit");
    await current(tx, last.id);
    await tx.agentRun.create({ data: {
      projectId: f.projectId, agent: "doc-auditor", tokenId: "fixture", stepId: "fixture",
      pipelineRunId: last.id, pipelineEntryId: "last-audit", closedAt: new Date(),
    } });
    return last;
  });
  await board.advancePipeline(f.projectId, f.key);
  const audit = (await stages(db, { itemRunId: last.id }))["last-audit"];
  assert.equal(audit.stage, "audit");
  assert.equal(audit.outcome, "closed");
  assert.ok(audit.endedAt && audit.endedAt >= audit.startedAt);
});

it("keeps unapproved, held, replaced and unconfirmed exits out of approval and completed samples", captureTest, async t => {
  const { db, f, version, item, work, current, approval, completion } = await setup(t);
  await db.$transaction(async tx => {
    await enable(tx);
    const run = await item(tx, "before-plan", "without-proof");
    await current(tx, run.id);
    const move = (node: string, entryId: string, versionId = version.id) =>
      tx.pipelineRun.update({ where: { id: run.id }, data: { node, entryId, versionId } });
    await approval(tx, "another-actor");
    await move("plan", "after-unapproved");
    await move("before-plan", "before-hold");
    await approval(tx);
    await tx.boardItem.update({ where: { id: f.boardItemId }, data: { status: "on_hold" } });
    await move("before-plan", "during-hold");
    await tx.boardItem.update({ where: { id: f.boardItemId }, data: { status: "proposed" } });
    await move("before-plan", "after-hold");
    await approval(tx);
    const replacement = await tx.pipelineVersion.create({ data: {
      projectId: f.projectId, pipelineId: version.pipelineId, version: 2, nodes, gates,
      createdBy: f.userId, format: "slots-v1",
    } });
    await move("plan", "after-replacement", replacement.id);

    const stopped = await item(tx, "doc-auditor#2", "terminal-stop");
    await current(tx, stopped.id);
    await tx.pipelineRun.update({ where: { id: stopped.id }, data: { closedAt: new Date() } });
    await completion(tx, run.id);
    const observed = await stages(tx, { itemRunId: run.id });
    assert.equal(observed["without-proof"].outcome, "interrupted");
    assert.equal(observed["before-hold"].outcome, "interrupted");
    assert.equal(observed["during-hold"], undefined);
    assert.equal(observed["after-hold"].outcome, "interrupted");
    assert.equal(observed["after-replacement"].outcome, "open");
    assert.equal((await stages(tx, { itemRunId: stopped.id }))["terminal-stop"].outcome, "interrupted");

    const workRun = await work(tx, "before-assign-work", "work-gate");
    await tx.pipelineWorkRun.update({ where: { id: workRun.id }, data: {
      node: "assign-work", entryId: "work-step", approvals: [{ node: "before-assign-work", entryId: "old-gate" }],
    } });
    await tx.pipelineWorkRun.update({ where: { id: workRun.id }, data: { closedAt: new Date(), waitReason: "Stopped by the owner." } });
    const workStages = await stages(tx, { workRunId: workRun.id });
    assert.equal(workStages["work-gate"].outcome, "interrupted");
    assert.equal(workStages["work-step"].outcome, "interrupted");
  });
});

it("preserves unique entries, normalizes cursor names and removes both run types with their owner", captureTest, async t => {
  const { db, f, item, work } = await setup(t);
  const sharedEntry = randomUUID();
  const [itemRun, workRun] = await db.$transaction(async tx => {
    await enable(tx);
    await tx.$executeRaw`SET LOCAL TIME ZONE 'Pacific/Auckland'`;
    const [before] = await tx.$queryRaw<{ utc: string }[]>`
      SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS utc`;
    const itemRun = await item(tx, "plan", sharedEntry);
    const workRun = await work(tx, "discover-work#2", sharedEntry);
    const [after] = await tx.$queryRaw<{ utc: string }[]>`
      SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS utc`;
    const move = (node: string, entryId: string) =>
      tx.pipelineRun.update({ where: { id: itemRun.id }, data: { node, entryId } });
    await move("verify", "verification");
    await move("plan", sharedEntry);
    await move("PRIVATE_SLOT_FIXTURE", "other");
    const byEntry = await stages(tx, { itemRunId: itemRun.id });
    assert.equal(Object.keys(byEntry).length, 3);
    assert.equal(byEntry[sharedEntry].outcome, "advanced");
    assert.equal(byEntry.other.stage, "other");
    assert.ok(byEntry[sharedEntry].startedAt.getTime() >= Date.parse(before.utc) - 1);
    assert.ok(byEntry[sharedEntry].startedAt.getTime() <= Date.parse(after.utc) + 1);
    assert.equal((await stages(tx, { workRunId: workRun.id }))[sharedEntry].stage, "discovery");
    return [itemRun, workRun];
  });
  await db.pipelineRun.delete({ where: { id: itemRun.id } });
  assert.deepEqual(await stages(db, { itemRunId: itemRun.id }), {});
  assert.equal(Object.keys(await stages(db, { workRunId: workRun.id })).length, 1);
  await db.user.delete({ where: { id: f.userId } });
  assert.deepEqual(await stages(db, { workRunId: workRun.id }), {});
});

it("isolates an observation write error and rolls back observations with source writes", captureTest, async t => {
  const { db, item } = await setup(t);
  const run = await db.$transaction(async tx => {
    await enable(tx);
    return item(tx, "plan", "original-plan");
  });
  await db.$transaction(async tx => {
    await enable(tx);
    await tx.$executeRaw`ALTER TABLE "PipelineStageObservation"
      ADD CONSTRAINT test_pipeline_observation_write_error CHECK (stage <> 'verification') NOT VALID`;
    const changed = await tx.pipelineRun.update({
      where: { id: run.id }, data: { node: "verify", entryId: "failed-observation" },
    });
    assert.equal(changed.entryId, "failed-observation");
    await tx.$executeRaw`ALTER TABLE "PipelineStageObservation" DROP CONSTRAINT test_pipeline_observation_write_error`;
  });
  assert.equal((await db.pipelineRun.findUniqueOrThrow({ where: { id: run.id } })).entryId, "failed-observation");
  const guarded = await stages(db, { itemRunId: run.id });
  assert.deepEqual(Object.keys(guarded), ["original-plan"]);
  assert.equal(guarded["original-plan"].outcome, "open");

  const rollback = new Error("roll back timing fixture");
  await assert.rejects(db.$transaction(async tx => {
    await enable(tx);
    await tx.pipelineRun.update({ where: { id: run.id }, data: { node: "implement", entryId: "rolled-back" } });
    assert.equal((await stages(tx, { itemRunId: run.id }))["rolled-back"].outcome, "open");
    throw rollback;
  }), error => error === rollback);
  assert.equal((await db.pipelineRun.findUniqueOrThrow({ where: { id: run.id } })).entryId, "failed-observation");
  assert.equal((await stages(db, { itemRunId: run.id }))["rolled-back"], undefined);
});

it("prunes observations older than 90 days without changing source runs", captureTest, async t => {
  const { db, item } = await setup(t);
  const run = await item(db, "plan", "retention");
  const rollback = new Error("roll back retention fixture");
  await assert.rejects(db.$transaction(async tx => {
    await tx.$executeRaw`
      INSERT INTO "PipelineStageObservation" ("itemRunId", "entryId", "stage", "gate", "startedAt", "outcome")
      SELECT ${run.id}, entry, 'plan', false, (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - age, 'open'
      FROM (VALUES ('older', INTERVAL '90 days 1 second'), ('newer', INTERVAL '89 days 23:59:59')) AS fixture(entry, age)
    `;
    const [result] = await tx.$queryRaw<{ removed: bigint }[]>`SELECT prune_pipeline_stage_observations() AS removed`;
    assert.ok(result.removed >= BigInt(1));
    assert.deepEqual(Object.keys(await stages(tx, { itemRunId: run.id })), ["newer"]);
    assert.equal((await tx.pipelineRun.findUniqueOrThrow({ where: { id: run.id } })).entryId, "retention");
    throw rollback;
  }), error => error === rollback);
  assert.deepEqual(await stages(db, { itemRunId: run.id }), {});
});
