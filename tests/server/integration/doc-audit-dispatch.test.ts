import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import type { PrismaClient } from "@/generated/prisma/client";
import { agentNext, createNextDeps } from "@/server/agents/api";
import { createBoardService, nextFor } from "@/server/pipeline/api";
import { installationFor, publishTemplateRelease } from "@/server/templates/api";
import { fixture, seedPipelineVersion } from "./support";
import { releaseAudit, releaseRows, withReleaseDatabase } from "./template-release-support";

async function prepareAudit(db: PrismaClient, slots: string[]) {
  const rows = releaseRows();
  const published = await publishTemplateRelease(db, {
    requestId: randomUUID(), rows, audit: releaseAudit,
    source: { kind: "git", repository: "Sangeok/harness-templates", commit: "c".repeat(40) },
  });
  assert.ok(published.ok);
  const release = await db.templateRelease.findUniqueOrThrow({ where: { id: published.item.releaseId } });
  await db.templateChannel.update({ where: { id: "default" }, data: {
    mode: "versioned", legacyWritesBlocked: true, activeReleaseId: release.id, revision: 1,
  } });
  const installation = installationFor({ releaseId: release.id, rows, language: "en", plan: "pro", client: "claude", contractHash: release.contractHash });
  const item = await fixture(db, { status: "done", plan: "pro", agent: "app-dev" });
  const { projectId, key, boardItemId, userId } = item;
  const version = await seedPipelineVersion(db, { projectId, version: 1, format: "slots-v1",
    nodes: ["plan", "implement", "accept", ...slots], gates: [], createdBy: "fixture" });
  const parent = await db.pipelineRun.create({ data: {
    boardItemId, versionId: version.id, node: slots[0], entryId: randomUUID(),
    templateReleaseId: release.id, templateLanguage: "en", templatePinnedAt: new Date(), templatePinOrigin: "run-start",
  } });
  await db.boardItem.update({ where: { id: boardItemId }, data: { currentRunId: parent.id, acceptedAt: new Date() } });
  const context = { installation, requireInstallation: true };
  const board = createBoardService(db, context);
  const next = async () => {
    await board.advancePipeline(projectId, key);
    return nextFor(db, projectId, key, context);
  };
  const read = async () => {
    const dispatch = await next();
    assert.ok(dispatch.action === "dispatch" && dispatch.entry);
    return { agent: dispatch.agent, entry: dispatch.entry, installation };
  };
  const call = (connection: PrismaClient, input: Parameters<typeof agentNext>[2]) =>
    agentNext(createNextDeps(connection), { projectId, tokenId: "fixture" }, input);
  const snapshot = async () => ({
    usage: (await db.user.findUniqueOrThrow({ where: { id: userId } })).usageRunCount,
    runs: await db.agentRun.findMany({ where: { projectId }, include: { steps: true }, orderBy: { id: "asc" } }),
    parent: await db.pipelineRun.findUniqueOrThrow({ where: { id: parent.id } }),
    completed: await db.transitionEvent.count({ where: { boardItemId, note: "pipeline-completed:" + parent.id } }),
  });
  return { read, call, next, snapshot, key, installation };
}

it("shares concurrent audit reads and never charges a second run between audit completion and pipeline advance", async () => {
  await withReleaseDatabase(async ([db, peer]) => {
    const f = await prepareAudit(db, ["doc-audit"]);
    const request = await f.read();
    const [first, second] = await Promise.all([f.call(db, request), f.call(peer, request)]);
    assert.ok(first.ok && !first.item.done && second.ok && !second.item.done);
    assert.deepEqual(first.item.receipt, second.item.receipt);
    const result = { ...request, receipt: first.item.receipt, outcome: "ok" as const };
    const answers = await Promise.all([f.call(db, result), f.call(peer, result)]);
    assert.equal(answers.filter(answer => answer.ok && answer.item.done).length, 1);
    const before = await f.snapshot();
    assert.equal(before.usage, 1);
    assert.equal(before.runs.length, 1);
    assert.ok(before.runs[0].closedAt);
    assert.equal(before.runs[0].steps.length, 1);
    assert.equal(before.runs[0].steps[0].accepted, true);
    assert.equal(before.parent.closedAt, null);
    const late = await Promise.all([f.call(peer, request), f.call(db, request)]);
    assert.deepEqual(await f.snapshot(), before);
    for (const answer of late) {
      assert.ok(!answer.ok);
      assert.match(answer.reason, /pipeline_next/);
    }
    assert.equal((await f.next()).action, "done");
    assert.equal((await f.call(db, request)).ok, false);
    const after = await f.snapshot();
    assert.equal(after.completed, 1);
    assert.equal(after.usage, 1);
    assert.deepEqual(after.runs, before.runs);
  });
});

it("keeps independent audits and the next occurrence of the same role separate", async () => {
  await withReleaseDatabase(async ([db]) => {
    const f = await prepareAudit(db, ["doc-auditor", "doc-auditor#2"]);
    const first = await f.read();
    const finish = async (request: Parameters<typeof agentNext>[2]) => {
      const step = await f.call(db, request);
      assert.ok(step.ok && !step.item.done);
      const done = await f.call(db, { ...request, outcome: "ok", receipt: step.item.receipt });
      assert.ok(done.ok && done.item.done);
    };
    await finish({ agent: first.agent, installation: f.installation, execution: { kind: "standalone" } });
    assert.deepEqual(await f.read(), first);
    await finish(first);
    const second = await f.read();
    assert.equal(second.entry.slotId, "doc-auditor#2");
    assert.notEqual(second.entry.entryId, first.entry.entryId);
    assert.equal((await f.call(db, first)).ok, false);
    await finish(second);
    assert.equal((await f.next()).action, "done");
    const state = await f.snapshot();
    assert.equal(state.usage, 3);
    assert.deepEqual(new Set(state.runs.map(row => row.pipelineEntryId)), new Set([null, first.entry.entryId, second.entry.entryId]));
    assert.ok(state.runs.every(row => row.closedAt));
  });
});

it("only suggests a correction for an unstarted, current audit and preserves its assignment", async () => {
  await withReleaseDatabase(async ([db]) => {
    const f = await prepareAudit(db, ["doc-audit"]);
    const request = await f.read();
    const { entry } = request;
    const before = await f.snapshot();
    const stale = /^stale:/;
    const reject = async (args: Partial<Parameters<typeof agentNext>[2]>, reason: RegExp) => {
      const answer = await f.call(db, { ...request, ...args });
      assert.ok(!answer.ok);
      assert.match(answer.reason, reason);
    };
    await reject({ key: f.key }, /omit key/i);
    await reject({ key: "" }, /omit key/i);
    await reject({ agentRunId: entry.runId }, /omit agentRunId/i);
    await reject({ entry: { ...entry, slotId: request.agent } }, /slotId/);
    await reject({ key: "OTHER" }, stale);
    await reject({ key: f.key, entry: { ...entry, entryId: randomUUID() } }, stale);
    await reject({ key: f.key, agentRunId: entry.runId }, stale);
    assert.deepEqual(await f.snapshot(), before);
    const advice = await f.next();
    assert.ok(advice.action === "dispatch");
    assert.deepEqual(advice.agentNext, { agent: "doc-auditor", entry });
    assert.ok(advice.agentNext);
    const first = await f.call(db, { ...advice.agentNext, installation: f.installation });
    assert.ok(first.ok && !first.item.done);
    const running = await f.snapshot();
    await reject({ key: f.key }, stale);
    await reject({ key: f.key, outcome: "ok", receipt: first.item.receipt }, stale);
    assert.deepEqual(await f.snapshot(), running);
    const done = await f.call(db, { ...request, outcome: "ok", receipt: first.item.receipt });
    assert.ok(done.ok && done.item.done);
    const closed = await f.snapshot();
    await reject({ key: f.key }, stale);
    await reject({ agentRunId: entry.runId }, stale);
    assert.deepEqual(await f.snapshot(), closed);
    assert.equal((await f.next()).action, "done");
    await reject({ key: f.key }, stale);
    const state = await f.snapshot();
    assert.equal(state.usage, 1);
    assert.equal(state.completed, 1);
  });
});
