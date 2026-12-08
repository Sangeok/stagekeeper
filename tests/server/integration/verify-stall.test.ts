import assert from "node:assert/strict";
import { it } from "node:test";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { registerTools } from "../../../src/server/mcp/api";
import { createToolDeps } from "../../../src/server/mcp/deps";
import { createBoardService, nextFor } from "../../../src/server/pipeline/api";
import { agentNext, createNextDeps } from "../../../src/server/agents/api";
import { cleanup, connections, fixture, seedPipelineVersion, type Fixture } from "./support";

type ToolResponse = { isError?: boolean; content: { type: string; text?: string }[] };
type Handler = (input: object, context: object) => Promise<ToolResponse>;

const STOP_RESULT = "Plan verification stopped: 3 consecutive independent passes reported defects.";

async function itemAtVerify(db: PrismaClient, format: "slots-v1" | null = "slots-v1"): Promise<Fixture> {
  const f = await fixture(db, { status: "in_review", plan: "pro", planPath: "docs/plans/K-1.md", planCommit: "abc1234" });
  const version = await seedPipelineVersion(db, {
    projectId: f.projectId, version: 1, format, nodes: ["plan", "verify", "implement", "accept"], gates: ["before-implement"], createdBy: f.userId,
  });
  await db.pipelineRun.create({ data: { boardItemId: f.boardItemId, versionId: version.id, node: "verify", entryId: format ? "verify-entry" : null } });
  return f;
}

function agentTool(db: PrismaClient, f: Fixture) {
  const handlers: Record<string, Handler> = {};
  const server = { registerTool: (name: string, metadata: unknown, handler: Handler) => { void metadata; handlers[name] = handler; } };
  registerTools(server as unknown as Parameters<typeof registerTools>[0], createToolDeps(db));
  const context = { http: { authInfo: { extra: { userId: f.userId, tokenId: "agent" } } } };
  return (name: string, input: object) => handlers[name]({ project: f.id, ...input }, context);
}

async function readyKeys(db: PrismaClient, f: Fixture): Promise<string[]> {
  const overview = await createToolDeps(db).pipelineNext(f.projectId, undefined);
  assert.ok(overview.ok, JSON.stringify(overview));
  const items = (overview.item as { items: { key: string; action: string }[] }).items;
  return items.filter(item => item.action === "dispatch" || item.action === "accept").map(item => item.key);
}

const row = (db: PrismaClient, f: Fixture) => db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } });
const cursor = (db: PrismaClient, f: Fixture) => db.pipelineRun.findFirstOrThrow({ where: { boardItemId: f.boardItemId }, orderBy: { createdAt: "desc" } });
const human = (f: Fixture, at: Date) => ({ actor: "human" as const, actorRef: f.userId, channel: "web" as const, expectedUpdatedAt: at });

it("resumes the original verifier through its report receipt before recording the clean verdict", async () => {
  const pool = connections(1); const [db] = pool.all;
  const f = await itemAtVerify(db);
  try {
    const call = agentTool(db, f);
    const advice = async () => {
      const response = await call("pipeline_next", { key: f.key });
      assert.ok(!response.isError);
      return JSON.parse(response.content[0].text!) as Awaited<ReturnType<typeof nextFor>>;
    };
    await db.project.update({ where: { id: f.projectId }, data: { language: f.projectId } });
    await db.template.create({ data: { lang: f.projectId, path: "agents/plan-verifier.md",
      body: "# Review\n## step:verify   requires: in_review\nReview the plan.\nnext: report\n## step:report   requires: in_review\nReturn the verdict.\nnext: done\n" } });
    await db.transitionEvent.create({ data: { boardItemId: f.boardItemId, note: "plan", actor: "agent", at: new Date(Date.now() - 2000) } });
    const first = await advice();
    assert.ok(first.action === "dispatch" && first.entry);
    assert.deepEqual(first.planVerification, { state: "review", planCommit: "abc1234" });
    const deps = createNextDeps(db), scope = { projectId: f.projectId, tokenId: "agent" };
    const binding = { key: f.key, agent: "plan-verifier", entry: first.entry };
    const opened = await agentNext(deps, scope, binding);
    assert.ok(opened.ok && !opened.item.done && opened.item.step === "verify");
    const verifierRunId = opened.item.receipt.runId;
    const early = await advice();
    assert.ok(early.action === "dispatch");
    assert.deepEqual(early.planVerification, { state: "resume", planCommit: "abc1234", verifierRunId, step: "verify" });
    const resumed = await agentNext(deps, scope, { ...binding, agentRunId: verifierRunId });
    assert.ok(resumed.ok && !resumed.item.done);
    assert.deepEqual(resumed.item.receipt, opened.item.receipt);
    const report = await agentNext(deps, scope, { ...binding, receipt: resumed.item.receipt, outcome: "ok" });
    assert.ok(report.ok && !report.item.done && report.item.step === "report");
    const pending = await advice();
    assert.ok(pending.action === "dispatch");
    assert.deepEqual(pending.planVerification, { ...early.planVerification, step: "report" });
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId, note: "validation" } }), 0);
    const done = await agentNext(deps, scope, { ...binding, receipt: report.item.receipt, outcome: "ok" });
    assert.ok(done.ok && done.item.done);
    const finished = await advice();
    assert.ok(finished.action === "dispatch");
    assert.deepEqual(finished.planVerification, { state: "recorded", planCommit: "abc1234", verifierRunId });
    const recorded = await call("validation_record", { key: f.key, text: "Clean independent pass.", verifierRunId: finished.planVerification.verifierRunId });
    assert.ok(!recorded.isError);
    assert.equal((await cursor(db, f)).node, "before-implement");
    assert.equal(await db.agentRun.count({ where: { projectId: f.projectId, agent: "plan-verifier" } }), 1);
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId, note: "validation" } }), 1);
  } finally {
    await db.template.deleteMany({ where: { lang: f.projectId } });
    await cleanup(db, f.userId);
    await pool.disconnect();
  }
});

it("a bound handback excludes open, interrupted, foreign-entry and superseded verifier evidence", async () => {
  const pool = connections(1); const [db] = pool.all;
  const f = await itemAtVerify(db);
  try {
    const pipeline = await cursor(db, f);
    const start = Date.now() - 60000;
    const at = (offset: number) => new Date(start + offset);
    const submit = (verifierRunId: string) => createBoardService(db).recordValidation(f.projectId, { key: f.key, text: "Clean", verifierRunId }, "main-loop");
    const reviewer = await db.agentRun.create({ data: { projectId: f.projectId, agent: "plan-verifier", key: f.key, tokenId: "agent",
      pipelineRunId: pipeline.id, pipelineEntryId: pipeline.entryId, openedAt: at(100), stepId: "report",
      steps: { create: { stepId: "verify", outcome: "ok", accepted: true, at: at(200) } } } });
    assert.equal((await submit(reviewer.id)).ok, false);
    await db.agentRun.update({ where: { id: reviewer.id }, data: { closedAt: at(400) } });
    assert.equal((await submit(reviewer.id)).ok, false);
    await db.agentRunStep.create({ data: { runId: reviewer.id, stepId: "report", outcome: "ok", accepted: false, at: at(300) } });
    assert.equal((await submit(reviewer.id)).ok, false);
    await db.agentRunStep.create({ data: { runId: reviewer.id, stepId: "report", outcome: "ok", accepted: true, at: at(350) } });
    assert.equal((await submit("wrong-run")).ok, false);
    await db.agentRun.update({ where: { id: reviewer.id }, data: { pipelineEntryId: "previous-entry" } });
    assert.equal((await submit(reviewer.id)).ok, false);
    await db.agentRun.update({ where: { id: reviewer.id }, data: { pipelineEntryId: pipeline.entryId } });
    await db.transitionEvent.create({ data: { boardItemId: f.boardItemId, note: "plan", actor: "agent", at: at(500) } });
    const latest = await nextFor(db, f.projectId, f.key);
    assert.ok(latest.action === "dispatch");
    assert.equal(latest.planVerification?.state, "review");
    assert.equal((await submit(reviewer.id)).ok, false);
    assert.equal((await row(db, f)).validation, null);
  } finally {
    await cleanup(db, f.userId);
    await pool.disconnect();
  }
});

it("retains legacy validation without a verifier ID while new callers wait for the report", async () => {
  const pool = connections(1); const [db] = pool.all;
  const f = await itemAtVerify(db, null);
  try {
    const reviewer = await db.agentRun.create({ data: { projectId: f.projectId, key: f.key, agent: "plan-verifier", tokenId: "agent",
      stepId: "report", steps: { create: { stepId: "verify", outcome: "ok", accepted: null } } } });
    const next = await nextFor(db, f.projectId, f.key);
    assert.ok(next.action === "dispatch");
    assert.deepEqual(next.planVerification, { state: "resume", planCommit: "abc1234", verifierRunId: reviewer.id, step: "report" });
    const call = agentTool(db, f);
    const input = { key: f.key, text: "Clean independent pass." };
    assert.equal((await call("validation_record", { ...input, verifierRunId: reviewer.id })).isError, true);
    assert.ok(!(await call("validation_record", input)).isError);
  } finally {
    await cleanup(db, f.userId);
    await pool.disconnect();
  }
});

it("the main loop parks an item stuck at verify on hold, which leaves the ready set and waits for the owner", async () => {
  const pool = connections(1); const [db] = pool.all; let f: Fixture | undefined;
  try {
    f = await itemAtVerify(db);
    const call = agentTool(db, f);
    const stuck = await nextFor(db, f.projectId, f.key);
    assert.equal(stuck.action, "dispatch");
    assert.equal(stuck.action === "dispatch" ? stuck.agent : null, "plan-verifier");
    assert.deepEqual(await readyKeys(db, f), [f.key]);
    const events = await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } });

    const missingResult = await call("board_transition", { key: f.key, to: "on_hold" });
    const leaveReview = await call("board_transition", { key: f.key, to: "planning", result: STOP_RESULT });
    assert.equal(missingResult.isError, true);
    assert.equal(leaveReview.isError, true);
    assert.equal((await row(db, f)).status, "in_review");
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } }), events);

    const parked = await call("board_transition", { key: f.key, to: "on_hold", result: STOP_RESULT });
    assert.notEqual(parked.isError, true, parked.content[0]?.text);
    const held = await row(db, f);
    assert.equal(held.status, "on_hold");
    assert.equal(held.results.at(-1), STOP_RESULT);
    assert.equal(held.planCommit, "abc1234");
    const event = await db.transitionEvent.findFirstOrThrow({ where: { boardItemId: f.boardItemId }, orderBy: { at: "desc" } });
    assert.deepEqual([event.from, event.to, event.actor], ["in_review", "on_hold", "agent"]);
    assert.deepEqual(await readyKeys(db, f), []);

    const resumed = await createBoardService(db).transition(f.projectId, { key: f.key, to: "planning" }, human(f, held.updatedAt));
    assert.ok(resumed.ok, JSON.stringify(resumed));
    assert.equal((await row(db, f)).status, "planning");
    assert.equal((await cursor(db, f)).node, "plan");
    assert.deepEqual(await readyKeys(db, f), [f.key]);
  } finally { try { await cleanup(db, f?.userId); } finally { await pool.disconnect(); } }
});

it("a role's hold makes the item's key answer wait for the owner until the owner resumes it", async () => {
  const pool = connections(1); const [db] = pool.all; let f: Fixture | undefined;
  try {
    f = await fixture(db, { status: "planning", plan: "pro" });
    const version = await seedPipelineVersion(db, {
      projectId: f.projectId, version: 1, format: "slots-v1", nodes: ["plan", "verify", "implement", "accept"], gates: ["before-implement"], createdBy: f.userId,
    });
    await db.pipelineRun.create({ data: { boardItemId: f.boardItemId, versionId: version.id, node: "plan", entryId: "plan-entry" } });
    const deps = createToolDeps(db);
    const keyAnswer = async () => {
      const answer = await deps.pipelineNext(f!.projectId, f!.key);
      assert.ok(answer.ok, JSON.stringify(answer));
      return answer.item as { action: string; on?: string; node: string | null; reason?: string };
    };
    const before = await keyAnswer();
    assert.deepEqual([before.action, before.node], ["dispatch", "plan"]);

    const parked = await agentTool(db, f)("board_transition", { key: f.key, to: "on_hold", result: "Requirements are ambiguous." });
    assert.notEqual(parked.isError, true, parked.content[0]?.text);
    const held = await keyAnswer();
    assert.deepEqual([held.action, held.on, held.node, held.reason], ["wait", "hold", "plan", "on hold — only the owner resumes it, on the web"]);
    const overview = await deps.pipelineNext(f.projectId, undefined);
    assert.ok(overview.ok, JSON.stringify(overview));
    assert.deepEqual((overview.item as { items: { key: string }[] }).items.map(item => item.key), []);

    const resumed = await createBoardService(db).transition(f.projectId, { key: f.key, to: "planning" }, human(f, (await row(db, f)).updatedAt));
    assert.ok(resumed.ok, JSON.stringify(resumed));
    const again = await keyAnswer();
    assert.deepEqual([again.action, again.node], ["dispatch", "plan"]);
  } finally { try { await cleanup(db, f?.userId); } finally { await pool.disconnect(); } }
});

for (const action of ["hold", "send back", "discard"] as const) it(`the owner can ${action} an item stuck at verify from the web`, async () => {
  const pool = connections(1); const [db] = pool.all; let f: Fixture | undefined;
  try {
    f = await itemAtVerify(db);
    const board = createBoardService(db);
    const before = await row(db, f);
    assert.deepEqual(await readyKeys(db, f), [f.key]);

    const outcome = action === "discard"
      ? await board.discard(f.projectId, { key: f.key, userId: f.userId, expectedUpdatedAt: before.updatedAt })
      : await board.transition(f.projectId, action === "hold" ? { key: f.key, to: "on_hold", result: "Parked by the owner" } : { key: f.key, to: "planning" }, human(f, before.updatedAt));

    assert.ok(outcome.ok, JSON.stringify(outcome));
    const after = await row(db, f);
    if (action === "hold") {
      assert.equal(after.status, "on_hold");
      assert.deepEqual(await readyKeys(db, f), []);
    } else if (action === "send back") {
      assert.equal(after.status, "planning");
      assert.equal((await cursor(db, f)).node, "plan");
      assert.deepEqual(await readyKeys(db, f), [f.key]);
    } else {
      assert.ok(after.discardedAt);
      assert.ok((await cursor(db, f)).closedAt);
      assert.deepEqual(await readyKeys(db, f), []);
    }
    const event = await db.transitionEvent.findFirstOrThrow({ where: { boardItemId: f.boardItemId }, orderBy: { at: "desc" } });
    assert.deepEqual([event.actor, event.channel], ["human", "web"]);
  } finally { try { await cleanup(db, f?.userId); } finally { await pool.disconnect(); } }
});
