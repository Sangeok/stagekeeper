import assert from "node:assert/strict";
import { it } from "node:test";
import { POST as mcp } from "../../../src/app/api/mcp/route";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { createBoardService, qaSubmissionFor } from "../../../src/server/pipeline/api";
import { newToken } from "../../../src/server/tokens/api";
import { cleanup, connections, fixture, seedPipelineVersion, type Fixture } from "./support";

const targetCommit = "a".repeat(40);
const reportCommit = "b".repeat(40);
const reportSteps = { pass: "report", fail: "failed-report", blocked: "blocked-report" } as const;
type Verdict = keyof typeof reportSteps;
type QaState = "unsubmitted" | "submitted" | "closed" | "conflict" | "stale";

async function createToken(db: PrismaClient, userId: string) {
  const token = newToken();
  await db.userToken.create({ data: { userId, hash: token.hash, label: "QA submission query test" } });
  return token.plain;
}

async function callBoardGet(token: string, args: object) {
  const response = await mcp(new Request("https://example.test/api/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "board_get", arguments: args } }),
  }));
  assert.equal(response.status, 200);
  const body = await response.text();
  const messages = response.headers.get("content-type")?.includes("text/event-stream")
    ? body.split(/\r?\n/).filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)))
    : [JSON.parse(body)];
  const result = messages.find(message => message.id === 1)?.result;
  assert.ok(result?.content[0]?.text);
  return { isError: result.isError === true, text: result.content[0].text as string };
}

async function qaAssignment(db: PrismaClient, f: Fixture, verdict: Verdict) {
  const version = await seedPipelineVersion(db, {
    projectId: f.projectId, version: 1, nodes: ["plan", "implement", "qa", "accept"], gates: ["before-accept"],
    format: "slots-v1", createdBy: "test",
  });
  const pipeline = await db.pipelineRun.create({
    data: { boardItemId: f.boardItemId, versionId: version.id, node: "implement", entryId: "implementation-entry" },
  });
  const developer = await db.agentRun.create({
    data: {
      projectId: f.projectId, agent: "dev", key: f.key, tokenId: "implementation", stepId: "report", closedAt: new Date(),
      pipelineRunId: pipeline.id, pipelineEntryId: pipeline.entryId,
      steps: { create: [{ stepId: "verify", outcome: "ok", accepted: true }, { stepId: "report", outcome: "ok", accepted: true }] },
    },
  });
  const implementation = await db.report.create({
    data: { boardItemId: f.boardItemId, actor: "dev", agentRunId: developer.id, path: `docs/agents/dev/${f.key}.md`, commit: targetCommit },
  });
  const board = createBoardService(db);
  await board.advancePipeline(f.projectId, f.key);
  const entered = await db.pipelineRun.findUniqueOrThrow({ where: { id: pipeline.id } });
  assert.equal(entered.node, "qa");
  assert.ok(entered.entryId);
  const entry = { runId: entered.id, entryId: entered.entryId, slotId: "qa" as const };
  const role = await qaRole(db, f, entry, verdict);
  const qa = {
    verdict, targetCommit, baseUrl: verdict === "blocked" ? null : "http://127.0.0.1:3000",
    scenarios: [{ id: "reload", status: verdict, expected: "saved value", actual: "test observation", evidence: ["fixture observation"] }],
  };
  const submission = { key: f.key, actor: "qa-verifier", path: `docs/agents/qa-verifier/${f.key}.md`, commit: reportCommit, runId: role.id, qa };
  return { board, entry, role, submission, implementation, args: { project: f.id, key: f.key, qaSubmission: { agentRunId: role.id, entry } } };
}

function qaRole(db: PrismaClient, f: Fixture, entry: { runId: string; entryId: string }, verdict: Verdict, openedAt?: Date) {
  return db.agentRun.create({
    data: {
      projectId: f.projectId, key: f.key, agent: "qa-verifier", tokenId: "qa-role", stepId: reportSteps[verdict], openedAt,
      pipelineRunId: entry.runId, pipelineEntryId: entry.entryId,
      steps: { create: { stepId: "verify", outcome: { pass: "ok", fail: "failed", blocked: "blocked" }[verdict], accepted: true } },
    },
  });
}

function finishRole(db: PrismaClient, agentRunId: string, verdict: Verdict) {
  return db.agentRun.update({
    where: { id: agentRunId },
    data: { closedAt: new Date(), steps: { create: { stepId: reportSteps[verdict], outcome: "ok", accepted: true } } },
  });
}

async function domainState(db: PrismaClient, { userId, projectId, boardItemId }: Fixture) {
  return Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { usageWindowStartedAt: true, usageRunCount: true } }),
    db.project.findUniqueOrThrow({ where: { id: projectId } }),
    db.backlogItem.findMany({ where: { projectId }, orderBy: { id: "asc" } }),
    db.boardItem.findMany({ where: { projectId }, orderBy: { id: "asc" } }),
    db.pipeline.findMany({ where: { projectId }, orderBy: { id: "asc" }, include: {
      versions: { orderBy: { id: "asc" } }, definitions: { orderBy: { id: "asc" } },
    } }),
    db.pipelineRun.findMany({ where: { boardItem: { projectId } }, orderBy: { id: "asc" } }),
    db.pipelineWorkRun.findMany({ where: { projectId }, orderBy: { id: "asc" } }),
    db.agentRun.findMany({ where: { projectId }, orderBy: { id: "asc" }, include: { steps: { orderBy: { id: "asc" } } } }),
    db.report.findMany({ where: { boardItemId }, orderBy: { id: "asc" } }),
    db.transitionEvent.findMany({ where: { boardItemId }, orderBy: { id: "asc" } }),
    db.modelAttempt.findMany({ where: { projectId }, orderBy: { id: "asc" } }),
  ]);
}

async function checkState(db: PrismaClient, f: Fixture, token: string, args: object, state: QaState) {
  const before = await domainState(db, f);
  const expected = { isError: false, text: JSON.stringify({ qaSubmission: { state } }) };
  assert.deepEqual(await callBoardGet(token, args), expected);
  assert.deepEqual(await callBoardGet(token, args), expected);
  assert.deepEqual(await domainState(db, f), before);
}

for (const verdict of ["pass", "fail", "blocked"] as const) {
  it(`observes QA ${verdict} submission and closure without writing to the item or role ledger`, async () => {
    const { all: [db], disconnect } = connections(1);
    let f: Fixture | undefined;
    try {
      f = await fixture(db, { status: "implementing", plan: "max" });
      const token = await createToken(db, f.userId);
      const { board, entry, role, submission, args } = await qaAssignment(db, f, verdict);
      await checkState(db, f, token, args, "unsubmitted");
      assert.ok((await board.submitReport(f.projectId, submission, "test")).ok);
      await checkState(db, f, token, args, "submitted");
      await finishRole(db, role.id, verdict);
      await checkState(db, f, token, args, "closed");
      assert.equal((await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } })).acceptedAt, null);

      await board.advancePipeline(f.projectId, f.key);
      const run = await db.pipelineRun.findUniqueOrThrow({ where: { id: entry.runId } });
      assert.equal(run.node, verdict === "pass" ? "before-accept" : "qa");
      await checkState(db, f, token, args, "closed");
      if (verdict === "pass") {
        assert.ok(run.entryId);
        const item = await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } });
        assert.ok((await board.gate(f.projectId, { key: f.key, gate: "before-accept", gateEntry: { runId: run.id, entryId: run.entryId } },
          { actor: "human", actorRef: f.userId, channel: "web", expectedUpdatedAt: item.updatedAt })).ok);
        assert.ok((await board.submitReport(f.projectId, { key: f.key, actor: "main-loop", path: `docs/agents/main-loop/${f.key}.md`, commit: "c".repeat(40) }, "test")).ok);
        const completed = await db.pipelineRun.findUniqueOrThrow({ where: { id: run.id } });
        assert.ok(completed.closedAt);
        assert.ok((await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } })).acceptedAt);
        await checkState(db, f, token, args, "closed");

        const completedEvent = await db.transitionEvent.findFirstOrThrow({ where: { boardItemId: f.boardItemId, note: `pipeline-completed:${run.id}` } });
        await db.transitionEvent.update({ where: { id: completedEvent.id }, data: { at: new Date(completed.enteredAt.getTime() - 1) } });
        await checkState(db, f, token, args, "closed");
      }
    } finally {
      try { await cleanup(db, f?.userId); } finally { await disconnect(); }
    }
  });
}

it("preserves the ordinary board response and rejects malformed or out-of-scope QA lookups", async () => {
  const { all: [db], disconnect } = connections(1);
  let f: Fixture | undefined;
  let other: Fixture | undefined;
  try {
    f = await fixture(db, { status: "implementing", plan: "max" });
    other = await fixture(db, { status: "done" });
    const ownerToken = await createToken(db, f.userId);
    const otherToken = await createToken(db, other.userId);
    const { args, implementation } = await qaAssignment(db, f, "pass");
    const anotherItem = await db.backlogItem.create({ data: { projectId: f.projectId, key: "K-2", title: "unrelated item", area: "web", source: "test" } });
    await db.boardItem.create({ data: { projectId: f.projectId, backlogItemId: anotherItem.id, agent: "dev", status: "done", reason: "unrelated item" } });
    const ordinaryArgs = { project: f.id, key: f.key };
    const ordinary = await callBoardGet(ownerToken, ordinaryArgs);
    const ordinaryBody = JSON.parse(ordinary.text);
    assert.equal(ordinary.isError, false);
    assert.equal(ordinaryBody.id, f.boardItemId);
    assert.equal(ordinaryBody.status, "done");
    assert.deepEqual(ordinaryBody.reports.map((report: { id: string }) => report.id), [implementation.id]);
    assert.equal("qaSubmission" in ordinaryBody, false);
    assert.ok(Array.isArray(ordinaryBody.events));

    const budget = { scope_subjectId: { scope: "project", subjectId: f.projectId } };
    const used = (await db.requestRateWindow.findUniqueOrThrow({ where: budget })).count;
    await checkState(db, f, ownerToken, args, "unsubmitted");
    assert.equal((await db.requestRateWindow.findUniqueOrThrow({ where: budget })).count, used + 2);
    assert.deepEqual(await callBoardGet(ownerToken, ordinaryArgs), ordinary);

    const { qaSubmission } = args;
    for (const malformed of [
      null, {}, { ...qaSubmission, agentRunId: "" }, { ...qaSubmission, extra: "unexpected" },
      { ...qaSubmission, entry: { ...qaSubmission.entry, slotId: "implement" } },
      { ...qaSubmission, entry: { ...qaSubmission.entry, entryId: "" } },
      { ...qaSubmission, entry: { ...qaSubmission.entry, extra: "unexpected" } },
    ]) {
      assert.equal((await callBoardGet(ownerToken, { ...ordinaryArgs, qaSubmission: malformed })).isError, true);
    }
    const refusal = await callBoardGet(otherToken, args);
    assert.equal(refusal.isError, true);
    assert.equal(JSON.parse(refusal.text).error, "not the owner of this project");
    await checkState(db, other, otherToken, { ...args, project: other.id }, "stale");
    await checkState(db, f, ownerToken, { ...args, key: anotherItem.key }, "stale");
    await checkState(db, f, ownerToken, { ...args, key: "K-missing" }, "stale");
    await checkState(db, f, ownerToken, { ...ordinaryArgs, qaSubmission: { ...qaSubmission, agentRunId: "missing-role" } }, "stale");
    await checkState(db, f, ownerToken, { ...ordinaryArgs, qaSubmission: { ...qaSubmission, entry: { ...qaSubmission.entry, entryId: "wrong-entry" } } }, "stale");

    await db.project.update({ where: { id: f.projectId }, data: { available: false } });
    const locked = await callBoardGet(ownerToken, args);
    assert.equal(locked.isError, true);
    assert.match(JSON.parse(locked.text).error, /not selected for use/i);
    await db.project.update({ where: { id: f.projectId }, data: { available: true } });

    await db.requestRateWindow.update({ where: budget, data: { count: 300 } });
    const before = await domainState(db, f);
    const limited = await callBoardGet(ownerToken, args);
    assert.equal(limited.isError, true);
    assert.equal(JSON.parse(limited.text).code, "RATE_LIMITED");
    assert.deepEqual(await domainState(db, f), before);
  } finally {
    try { await cleanup(db, f?.userId); await cleanup(db, other?.userId); } finally { await disconnect(); }
  }
});

it("detects duplicated, malformed and mismatched QA reports and terminal evidence", async () => {
  const { all: [db], disconnect } = connections(1);
  let f: Fixture | undefined;
  try {
    f = await fixture(db, { status: "implementing", plan: "max" });
    const token = await createToken(db, f.userId);
    const { board, role, submission, args } = await qaAssignment(db, f, "pass");
    const stored = await board.submitReport(f.projectId, submission, "test");
    assert.ok(stored.ok);
    const row = stored.item;
    const duplicate = await db.report.create({
      data: { boardItemId: f.boardItemId, agentRunId: role.id, actor: row.actor, path: row.path, commit: row.commit, isAcceptance: false, qa: submission.qa },
    });
    await checkState(db, f, token, args, "conflict");
    await db.report.delete({ where: { id: duplicate.id } });

    for (const badData of [
      { qa: { verdict: "pass" } }, { qa: { ...submission.qa, targetCommit: "d".repeat(40) } },
      { actor: "main-loop" }, { path: "docs/agents/qa-verifier/other.md" }, { isAcceptance: true },
    ]) {
      await db.report.update({ where: { id: row.id }, data: badData });
      await checkState(db, f, token, args, "conflict");
      await db.report.update({ where: { id: row.id }, data: { qa: submission.qa, actor: row.actor, path: row.path, isAcceptance: false } });
    }

    await db.agentRun.update({
      where: { id: role.id },
      data: { closedAt: new Date(), steps: { create: { stepId: "report", outcome: "ok", accepted: false } } },
    });
    await checkState(db, f, token, args, "conflict");
    await finishRole(db, role.id, "pass");
    await checkState(db, f, token, args, "closed");
  } finally {
    try { await cleanup(db, f?.userId); } finally { await disconnect(); }
  }
});

it("treats expired, superseded and held QA attempts as stale and never creates an execution for an unbound item", async () => {
  const { all: [db], disconnect } = connections(1);
  let f: Fixture | undefined;
  let noRun: Fixture | undefined;
  try {
    f = await fixture(db, { status: "implementing", plan: "max" });
    noRun = await fixture(db, { status: "done" });
    const token = await createToken(db, f.userId);
    const tokenWithoutRun = await createToken(db, noRun.userId);
    const { board, entry, role, submission, args } = await qaAssignment(db, f, "fail");
    await checkState(db, noRun, tokenWithoutRun, { ...args, project: noRun.id }, "stale");

    assert.ok((await board.submitReport(f.projectId, submission, "test")).ok);
    await finishRole(db, role.id, "fail");
    const report = await db.report.findFirstOrThrow({ where: { agentRunId: role.id } });
    const old = new Date(Date.now() - 45 * 86_400_000);
    await db.agentRun.update({ where: { id: role.id }, data: { openedAt: old } });
    await db.report.update({ where: { id: report.id }, data: { at: old } });
    await checkState(db, f, token, args, "closed");
    await db.subscription.delete({ where: { userId: f.userId } });
    await checkState(db, f, token, args, "stale");

    await db.subscription.create({ data: { userId: f.userId, plan: "max" } });
    const retry = await qaRole(db, f, entry, "pass");
    const retryQuery = { ...args, qaSubmission: { ...args.qaSubmission, agentRunId: retry.id } };
    await checkState(db, f, token, args, "stale");
    await checkState(db, f, token, retryQuery, "unsubmitted");
    await db.boardItem.update({ where: { id: f.boardItemId }, data: { status: "on_hold" } });
    await checkState(db, f, token, retryQuery, "stale");
    await db.boardItem.update({ where: { id: f.boardItemId }, data: { status: "done" } });

    const replacement = await db.boardItem.create({
      data: { projectId: f.projectId, backlogItemId: f.backlogItemId, agent: "dev", status: "done", reason: "replacement", proposedOn: new Date(Date.now() + 60_000) },
    });
    await checkState(db, f, token, retryQuery, "stale");
    await db.boardItem.delete({ where: { id: replacement.id } });
    await db.pipelineRun.update({ where: { id: entry.runId }, data: { entryId: "replacement-entry" } });
    await checkState(db, f, token, retryQuery, "stale");
  } finally {
    try { await cleanup(db, f?.userId); await cleanup(db, noRun?.userId); } finally { await disconnect(); }
  }
});

it("reads one snapshot if a separate connection records the QA report during the lookup", async () => {
  const { all: [reader, writer], disconnect } = connections();
  let f: Fixture | undefined;
  try {
    f = await fixture(writer, { status: "implementing", plan: "max" });
    const { board, submission, args } = await qaAssignment(writer, f, "pass");
    const projectId = f.projectId;
    let recordedDuringRead = false;
    const observedReader = reader.$extends({ query: { boardItem: { async findFirst({ args: queryArgs, query }) {
      const result = await query(queryArgs);
      assert.ok((await board.submitReport(projectId, submission, "test")).ok);
      recordedDuringRead = true;
      return result;
    } } } }) as unknown as PrismaClient;
    const lookup = await qaSubmissionFor(observedReader, projectId, f.key, args.qaSubmission);
    assert.equal(recordedDuringRead, true);
    assert.deepEqual(lookup, { ok: true, item: { qaSubmission: { state: "unsubmitted" } } });
    assert.deepEqual(await qaSubmissionFor(reader, projectId, f.key, args.qaSubmission),
      { ok: true, item: { qaSubmission: { state: "submitted" } } });
  } finally {
    try { await cleanup(writer, f?.userId); } finally { await disconnect(); }
  }
});
