import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { it } from "node:test";
import { MODEL_ROUTING_PROTOCOL } from "@harness/shared/execution/model-selection.mjs";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { agentNext, createNextDeps } from "../../../src/server/agents/api";
import { allowModelRetry, createBoardService, modelCommand, nextFor, withModelTool } from "../../../src/server/pipeline/api";
import { installationFor, publishTemplateRelease } from "../../../src/server/templates/api";
import { afterWorkspaceRead, checkpoint, cleanup, connections, fixture, seedPipelineVersion, waitForDatabaseLock, type Fixture } from "./support";
import { releaseAudit, releaseRows, withReleaseDatabase } from "./template-release-support";

const actor = "qa-verifier";
const targetCommit = "a".repeat(40);
const reportCommit = "b".repeat(40);
type Verdict = "pass" | "fail" | "blocked";

async function qaEntry(db: PrismaClient, f: Fixture, pin?: { templateReleaseId: string; templateLanguage: string; templatePinnedAt: Date; templatePinOrigin: string }) {
  const version = await seedPipelineVersion(db, { projectId: f.projectId, version: 1, nodes: ["implement", "qa", "accept"], gates: [], format: "slots-v1", createdBy: "test" });
  const entryId = randomUUID();
  const pipeline = await db.pipelineRun.create({ data: { ...pin, boardItemId: f.boardItemId, versionId: version.id, node: "qa", entryId } });
  await db.boardItem.update({ where: { id: f.boardItemId }, data: { currentRunId: pipeline.id } });
  const dev = await db.agentRun.create({ data: {
    ...pin, projectId: f.projectId, agent: "dev", key: f.key, tokenId: "test", stepId: "report", closedAt: new Date(),
    pipelineRunId: pipeline.id, pipelineEntryId: "implementation-entry",
    steps: { create: { stepId: "report", outcome: "ok", accepted: true } },
  } });
  await db.report.create({ data: { boardItemId: f.boardItemId, actor: "dev", agentRunId: dev.id, path: `docs/agents/dev/${f.key}.md`, commit: targetCommit } });
  return { runId: pipeline.id, entryId, slotId: "qa" };
}

function submission(f: Fixture, runId: string, verdict: Verdict) {
  return {
    key: f.key, actor, runId, path: `docs/agents/qa-verifier/${f.key}.md`, commit: reportCommit,
    qa: { verdict, targetCommit, baseUrl: "http://127.0.0.1:3000", scenarios: [
      { id: "reload", status: verdict, expected: "Value persists", actual: `Observed ${verdict}`, evidence: ["QA recorded its observation"] },
    ] },
  };
}

async function state(db: PrismaClient, f: Fixture) {
  return {
    board: await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId }, include: { run: true } }),
    reports: await db.report.findMany({ where: { boardItemId: f.boardItemId, actor }, orderBy: { id: "asc" } }),
    events: await db.transitionEvent.findMany({ where: { boardItemId: f.boardItemId }, orderBy: { id: "asc" } }),
    roles: await db.agentRun.findMany({ where: { projectId: f.projectId, agent: actor }, orderBy: { id: "asc" }, include: { steps: { orderBy: { id: "asc" } } } }),
    usage: await db.user.findUniqueOrThrow({ where: { id: f.userId }, select: { usageRunCount: true, usageWindowStartedAt: true } }),
  };
}

async function withOpenReport(verdict: Verdict, exercise: (context: {
  db: PrismaClient; peer: PrismaClient; observer: PrismaClient; f: Fixture; input: ReturnType<typeof submission>;
}) => Promise<void>) {
  const { all: [db, peer, observer], disconnect } = connections(3);
  let f: Fixture | undefined;
  try {
    f = await fixture(db, { status: "done", plan: "pro" });
    const entry = await qaEntry(db, f);
    const role = await db.agentRun.create({ data: {
      projectId: f.projectId, agent: actor, key: f.key, tokenId: "test", pipelineRunId: entry.runId, pipelineEntryId: entry.entryId,
      stepId: { pass: "report", fail: "failed-report", blocked: "blocked-report" }[verdict],
      steps: { create: { stepId: "verify", outcome: { pass: "ok", fail: "failed", blocked: "blocked" }[verdict], accepted: true } },
    } });
    await exercise({ db, peer, observer, f, input: submission(f, role.id, verdict) });
  } finally {
    try { await cleanup(db, f?.userId); } finally { await disconnect(); }
  }
}

for (const verdict of ["pass", "fail", "blocked"] as const) it(`resubmitting a saved QA ${verdict} from another connection returns its original result without a write`, async () => {
  await withOpenReport(verdict, async ({ db, peer, f, input }) => {
    const before = await state(db, f);
    const saved = await createBoardService(db).submitReport(f.projectId, input, "test");
    assert.ok(saved.ok);
    const afterSave = await state(db, f);
    assert.deepEqual(afterSave.reports.map(report => report.id), [saved.item.id]);
    assert.equal(afterSave.events.length, before.events.length + 1);
    assert.deepEqual(afterSave.usage, before.usage);

    const qa = { ...input.qa, baseUrl: input.qa.baseUrl + "/", scenarios: input.qa.scenarios.map(scenario => ({ ...scenario, actual: ` ${scenario.actual} ` })) };
    assert.deepEqual(await createBoardService(peer).submitReport(f.projectId, { ...input, qa }, "test"), saved);
    assert.deepEqual(await state(db, f), afterSave);
  });
});

for (const differentEvidence of [false, true]) it(`concurrent QA submissions with ${differentEvidence ? "different" : "identical"} evidence save one report and event`, async () => {
  await withOpenReport("pass", async ({ db, peer, observer, f, input }) => {
    const before = await state(db, f);
    const gate = checkpoint();
    const first = createBoardService(afterWorkspaceRead(db, gate.hook)).submitReport(f.projectId, input, "test");
    const pending = [first];
    try {
      await gate.entered();
      const qa = differentEvidence ? { ...input.qa, scenarios: input.qa.scenarios.map(scenario => ({ ...scenario, evidence: ["Different recorded observation"] })) } : input.qa;
      pending.push(createBoardService(peer).submitReport(f.projectId, { ...input, qa }, "test"));
      await waitForDatabaseLock(observer);
    } finally {
      gate.release();
      await Promise.allSettled(pending);
    }
    const [saved, second] = await Promise.all(pending);
    assert.ok(saved.ok);
    if (differentEvidence) {
      assert.deepEqual(second, { ok: false, reason: "Conflicting QA submission for this AgentRun" });
    } else {
      assert.deepEqual(second, saved);
    }
    const after = await state(db, f);
    assert.deepEqual(after.reports.map(report => report.id), [saved.item.id]);
    assert.equal(after.events.length, before.events.length + 1);
    assert.deepEqual(after.usage, before.usage);
  });
});

it("a changed report commit, invalid QA binding, or closed role cannot reuse a stored QA submission", async () => {
  await withOpenReport("pass", async ({ db, peer, f, input }) => {
    const saved = await createBoardService(db).submitReport(f.projectId, input, "test");
    assert.ok(saved.ok);
    const board = createBoardService(peer);
    const before = await state(db, f);
    assert.deepEqual(await board.submitReport(f.projectId, { ...input, commit: "c".repeat(40) }, "test"),
      { ok: false, reason: "Conflicting QA submission for this AgentRun" });
    for (const invalid of [
      { ...input, path: `docs/agents/dev/${f.key}.md` },
      { ...input, runId: randomUUID() },
      { ...input, qa: { ...input.qa, targetCommit: "d".repeat(40) } },
      submission(f, input.runId, "fail"),
    ]) assert.equal((await board.submitReport(f.projectId, invalid, "test")).ok, false);
    assert.deepEqual(await state(db, f), before);

    await db.agentRun.update({ where: { id: input.runId }, data: { closedAt: new Date() } });
    const closed = await state(db, f);
    assert.equal((await board.submitReport(f.projectId, input, "test")).ok, false);
    assert.deepEqual(await state(db, f), closed);
  });
});

it("preexisting duplicate QA reports are preserved without a third report or event", async () => {
  await withOpenReport("pass", async ({ db, peer, f, input }) => {
    const board = createBoardService(db);
    assert.equal((await board.submitReport(f.projectId, input, "test")).ok, true);
    await db.report.create({ data: { boardItemId: f.boardItemId, agentRunId: input.runId, actor, path: input.path, commit: input.commit, qa: input.qa, isAcceptance: false } });
    const before = await state(db, f);
    assert.equal(before.reports.length, 2);

    assert.deepEqual(await createBoardService(peer).submitReport(f.projectId, input, "test"),
      { ok: false, reason: "Multiple QA reports exist for this AgentRun" });
    assert.deepEqual(await state(db, f), before);
  });
});

it("a stored acceptance flag cannot be replayed as a QA submission", async () => {
  await withOpenReport("pass", async ({ db, peer, f, input }) => {
    const existing = await db.report.create({ data: {
      boardItemId: f.boardItemId, agentRunId: input.runId, actor, path: input.path, commit: input.commit, qa: input.qa, isAcceptance: true,
    } });
    const board = createBoardService(peer);
    for (const isAcceptance of [true, null]) {
      await db.report.update({ where: { id: existing.id }, data: { isAcceptance } });
      const before = await state(db, f);
      assert.deepEqual(await board.submitReport(f.projectId, input, "test"),
        { ok: false, reason: "Conflicting QA submission for this AgentRun" });
      assert.deepEqual(await state(db, f), before);
    }
  });
});

it("managed QA calls retain their authorization and receipts while sharing one report across calls and attempts", async t => {
  const previous = process.env.STAGEKEEPER_MODEL_ROUTING;
  process.env.STAGEKEEPER_MODEL_ROUTING = "on";
  t.after(() => {
    if (previous === undefined) delete process.env.STAGEKEEPER_MODEL_ROUTING;
    else process.env.STAGEKEEPER_MODEL_ROUTING = previous;
  });
  await withOpenReport("pass", async ({ db, peer, f, input }) => {
    const { pipelineRunId, pipelineEntryId } = await db.agentRun.findUniqueOrThrow({ where: { id: input.runId } });
    assert.ok(pipelineRunId && pipelineEntryId);
    const host = "fixture-host";
    const model = "fixture-model";
    await db.modelCatalog.create({ data: { projectId: f.projectId, host, client: "codex", models: [model] } });
    await db.pipelineRun.update({ where: { id: pipelineRunId }, data: {
      modelSnapshot: { protocol: MODEL_ROUTING_PROTOCOL, defaults: { claude: null, codex: model }, routing: null },
    } });
    const scope = { projectId: f.projectId, tokenId: "test" };
    const control = {
      protocol: MODEL_ROUTING_PROTOCOL, session: randomUUID(), host, client: "codex", mode: "foreground", kind: "item",
      entry: { runId: pipelineRunId, entryId: pipelineEntryId, slotId: "qa" },
    } as const;
    const command = (args: Omit<Parameters<typeof modelCommand>[3], keyof typeof control>) =>
      modelCommand(db, f.projectId, scope.tokenId, { ...control, ...args });
    const grant = () => ({ id: randomUUID(), secret: randomBytes(32).toString("hex") });
    const activate = async (role: string, proof: ReturnType<typeof grant>, parent?: ReturnType<typeof grant>) => {
      const reserved = await command({ action: "reserve", actor: role, proof, parent, requestId: randomUUID() });
      assert.ok(reserved.ok, !reserved.ok ? reserved.reason : undefined);
      const active = await command({ action: "activate", actor: role, proof, observedModel: model });
      assert.ok(active.ok, !active.ok ? active.reason : undefined);
    };
    const submit = (client: PrismaClient, payload: ReturnType<typeof submission>, modelProof?: ReturnType<typeof grant> & { callId: string }) =>
      withModelTool(scope, "report_submit", { ...payload, modelProof }, () => createBoardService(client).submitReport(f.projectId, payload, "test"));
    assert.deepEqual(await submit(db, input), { ok: false, reason: "A current model execution grant is required." });
    const parent = grant();
    const child = grant();
    await activate("main-loop", parent);
    await activate(actor, child, parent);
    const call = { ...child, callId: randomUUID() };
    const first = await submit(db, input, call);
    assert.ok(first.ok);
    const saved = await state(db, f);
    const replay = await submit(peer, input, call);
    assert.ok(replay.ok);
    assert.equal(replay.item.id, first.item.id);
    assert.deepEqual(await submit(peer, { ...input, commit: "c".repeat(40) }, call),
      { ok: false, reason: "Operation identity was reused for different input." });
    assert.equal(await db.modelWriteReceipt.count({ where: { attemptId: child.id } }), 1);

    assert.deepEqual(await submit(peer, input, { ...call, callId: randomUUID() }), first);
    assert.equal(await db.modelWriteReceipt.count({ where: { attemptId: child.id } }), 2);
    await db.modelAttempt.update({ where: { id: child.id }, data: { expiresAt: new Date(0) } });
    assert.deepEqual(await submit(peer, input, { ...call, callId: randomUUID() }),
      { ok: false, reason: "The model grant no longer matches this step." });
    const expiredReplay = await submit(peer, input, call);
    assert.ok(expiredReplay.ok);
    assert.equal(expiredReplay.item.id, first.item.id);

    assert.ok((await command({ action: "finish", actor, proof: child, state: "failed" })).ok);
    const failed = await db.modelAttempt.findUniqueOrThrow({ where: { id: child.id } });
    assert.ok((await allowModelRetry(db, f.projectId, f.userId, child.id, failed.revision, null)).ok);
    const retried = grant();
    await activate(actor, retried, parent);
    assert.deepEqual(await submit(peer, input, { ...retried, callId: call.callId }), first);
    assert.equal(await db.modelWriteReceipt.count({ where: { attemptId: { in: [child.id, retried.id] } } }), 3);
    assert.deepEqual(await state(db, f), saved);
  });
});

const qaTemplate = `<!-- harness-runtime:harness-runtime-v1 -->
## step:verify   requires: done
Record the QA observation.
next: report
on failed: failed-report
on blocked: blocked-report
## step:report   requires: done
Record the passing evidence.
next: done
## step:failed-report   requires: done
Record the failing evidence.
next: done
## step:blocked-report   requires: done
Record the blocked evidence.
next: done
`;

async function templateChannel(db: PrismaClient, channel: "legacy" | "versioned") {
  if (channel === "legacy") {
    await db.template.create({ data: { lang: "en", path: "agents/qa-verifier.md", body: qaTemplate } });
    return {};
  }
  const rows = releaseRows().map(row => row.path === "agents/qa-verifier.md" ? { ...row, body: qaTemplate } : row);
  const release = await publishTemplateRelease(db, { requestId: randomUUID(), rows, audit: releaseAudit,
    source: { kind: "git", repository: "Sangeok/harness-templates", commit: "e".repeat(40) } });
  assert.ok(release.ok);
  const stored = await db.templateRelease.findUniqueOrThrow({ where: { id: release.item.releaseId } });
  await db.templateChannel.update({ where: { id: "default" }, data: { mode: "versioned", legacyWritesBlocked: true, activeReleaseId: stored.id, revision: 1 } });
  return {
    pin: { templateReleaseId: stored.id, templateLanguage: "en", templatePinnedAt: new Date(), templatePinOrigin: "run-start" },
    installation: installationFor({ releaseId: stored.id, rows, language: "en", plan: "pro", client: "claude", contractHash: stored.contractHash }),
  };
}

for (const channel of ["legacy", "versioned"] as const) {
  for (const verdict of ["fail", "blocked"] as const) it(`${channel} QA ${verdict} rejects stale and empty resume IDs and allows a fresh role`, async () => {
    await withReleaseDatabase(async ([db, peer]) => {
      const { pin, installation } = await templateChannel(db, channel);
      const f = await fixture(db, { status: "done", plan: "pro" });
      const entry = await qaEntry(db, f, pin);
      const args = { key: f.key, agent: actor, entry, installation };
      const scope = { projectId: f.projectId, tokenId: "test" };
      const deps = createNextDeps(db);
      const peerDeps = createNextDeps(peer);
      const context = { installation, requireInstallation: channel === "versioned" };
      const board = createBoardService(db, context);
      const start = await agentNext(deps, scope, args);
      assert.ok(start.ok && !start.item.done && start.item.agentRunId);
      const agentRunId = start.item.agentRunId;
      assert.equal(start.item.step, "verify");
      const outcome = verdict === "fail" ? "failed" : "blocked";
      const report = await agentNext(deps, scope, { ...args, agentRunId, outcome, receipt: start.item.receipt });
      assert.ok(report.ok && !report.item.done);
      assert.equal(report.item.step, `${outcome}-report`);
      assert.deepEqual(await agentNext(peerDeps, scope, { ...args, agentRunId }), report);
      const input = submission(f, agentRunId, verdict);
      const saved = await board.submitReport(f.projectId, input, "test");
      assert.ok(saved.ok);
      const savedState = await state(db, f);
      assert.deepEqual(await createBoardService(peer, context).submitReport(f.projectId, input, "test"), saved);
      assert.deepEqual(await state(db, f), savedState);
      const close = { ...args, agentRunId, outcome: "ok" as const, receipt: report.item.receipt };
      const terminal = await agentNext(deps, scope, close);
      assert.ok(terminal.ok && terminal.item.done);
      await board.advancePipeline(f.projectId, f.key);
      const waiting = await nextFor(db, f.projectId, f.key, context);
      assert.ok(waiting.action === "wait" && waiting.on === "qa");
      const closed = await state(db, f);
      assert.equal(closed.roles.length, 1);
      assert.equal(closed.usage.usageRunCount, 1);

      assert.equal((await agentNext(peerDeps, scope, close)).ok, false);
      for (const oldId of [agentRunId, "", randomUUID()]) {
        const result = await agentNext(peerDeps, scope, { ...args, agentRunId: oldId });
        assert.ok(!result.ok, oldId === "" ? "empty resume ID" : oldId === agentRunId ? "closed role ID" : "unknown role ID");
        assert.match(result.reason, /^stale:/);
        assert.deepEqual(await state(db, f), closed);
      }

      const fresh = await agentNext(peerDeps, scope, args);
      assert.ok(fresh.ok && !fresh.item.done && fresh.item.agentRunId);
      assert.notEqual(fresh.item.agentRunId, agentRunId);
      assert.equal(fresh.item.step, "verify");
      const freshState = await state(db, f);
      assert.equal(freshState.roles.length, 2);
      assert.equal(freshState.usage.usageRunCount, 2);
      assert.equal((await agentNext(deps, scope, { ...args, agentRunId })).ok, false);
      assert.deepEqual(await state(db, f), freshState);

      const freshReport = await agentNext(peerDeps, scope, { ...args, agentRunId: fresh.item.agentRunId, outcome, receipt: fresh.item.receipt });
      assert.ok(freshReport.ok && !freshReport.item.done);
      const retried = await board.submitReport(f.projectId, { ...input, runId: fresh.item.agentRunId }, "test");
      assert.ok(retried.ok);
      assert.notEqual(retried.item.id, saved.item.id);
      const afterRetry = await state(db, f);
      assert.equal(afterRetry.reports.length, 2);
      assert.equal(afterRetry.events.length, closed.events.length + 1);
      assert.deepEqual(afterRetry.usage, freshState.usage);
    });
  });
}
