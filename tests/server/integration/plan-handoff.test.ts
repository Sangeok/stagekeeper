import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { it, type TestContext } from "node:test";
import { z } from "zod";
import { RUNTIME_MARKER } from "../../../packages/shared/execution/client-runtime.mjs";
import { COMMON_DOCS } from "../../../packages/shared/templates/codex-bundle.mjs";
import { POST as mcp } from "../../../src/app/api/mcp/route";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { createBoardService, planHandoffFor } from "../../../src/server/pipeline/api";
import { newToken } from "../../../src/server/tokens/api";
import { afterBoardList, checkpoint, cleanup, connections, fixture, seedPipelineVersion, waitForDatabaseLock, type Fixture } from "./support";

const commitSha = "a".repeat(40);
const stale = { planHandoff: { state: "stale" } };
const refused = { ok: false, reason: "Plan handoff is stale." };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const step = z.object({
  done: z.literal(false), step: z.literal("plan"), agentRunId: z.string(),
  receipt: z.object({ runId: z.string(), stepId: z.literal("plan"), revision: z.number().int() }),
});

async function rpc(token: string, method: string, params: object = {}) {
  const response = await mcp(new Request("https://example.test/api/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
  assert.equal(response.status, 200);
  const body = await response.text();
  const messages = response.headers.get("content-type")?.includes("text/event-stream")
    ? body.split(/\r?\n/).filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)))
    : [JSON.parse(body)];
  const reply = messages.find(message => message.id === 1);
  assert.ok(reply);
  return reply;
}

async function call(token: string, name: string, args: object) {
  const { result, error } = await rpc(token, "tools/call", { name, arguments: args });
  if (error) return { error: true, value: error };
  assert.ok(result?.content[0]?.text);
  const text = result.content[0].text as string;
  return { error: result.isError === true, value: text.startsWith("{") ? JSON.parse(text) : text };
}

async function createToken(db: PrismaClient, userId: string) {
  const token = newToken();
  const row = await db.userToken.create({ data: { userId, hash: token.hash, label: "plan handoff fixture" } });
  return { plain: token.plain, id: row.id };
}

async function makeFixture(t: TestContext, { codex = false, connectionsCount = 1 }: { codex?: boolean; connectionsCount?: number } = {}) {
  const pool = connections(connectionsCount);
  const [db] = pool.all;
  const f = await fixture(db, { status: "planning", plan: "max" });
  const lang = `plan-handoff-${f.id}`;
  t.after(async () => {
    try {
      await db.template.deleteMany({ where: { lang } });
      await cleanup(db, f.userId);
    } finally { await pool.disconnect(); }
  });
  const token = await createToken(db, f.userId);
  const time = new Date(Date.now() - 5_000);
  await db.boardItem.update({ where: { id: f.boardItemId }, data: { updatedAt: time } });
  const version = await seedPipelineVersion(db, {
    projectId: f.projectId, version: 1, nodes: ["plan", "verify", "implement", "accept"], gates: ["before-implement"],
    format: "slots-v1", createdBy: "fixture",
  });
  const pipeline = await db.pipelineRun.create({
    data: { boardItemId: f.boardItemId, versionId: version.id, node: "plan", entryId: randomUUID(), enteredAt: time },
  });
  await db.boardItem.update({ where: { id: f.boardItemId }, data: { currentRunId: pipeline.id, updatedAt: time } });
  assert.ok(pipeline.entryId);
  const entry = { runId: pipeline.id, entryId: pipeline.entryId, slotId: "plan" as const };
  const path = `docs/plans/${f.key}.md`;
  const ordinary = { project: f.id, key: f.key };
  let roleId: string;
  let receipt: z.infer<typeof step>["receipt"] | undefined;
  if (codex) {
    await db.project.update({ where: { id: f.projectId }, data: { language: lang } });
    const roleTemplate = `${RUNTIME_MARKER}\n## step:plan requires: planning\nDraft plan.\nnext: done\n`;
    await db.template.createMany({ data: [
      ...["dev", "pm", "feature-scout", "doc-auditor", "plan-verifier", "qa-verifier", "impl-verifier"]
        .map(agent => ({ lang, path: `agents/${agent}.md`, body: roleTemplate })),
      ...COMMON_DOCS.map(path => ({ lang, path, body: "Fixture documentation." })),
      { lang, path: "CLAUDE.runbook.md", body: "Fixture Claude runbook." },
      { lang, path: "CODEX.runbook.md", body: `${RUNTIME_MARKER}\nFixture Codex runbook.\n` },
    ] });
    const agentArgs = { ...ordinary, entry, agent: "dev", client: "codex" };
    const opened = step.parse((await call(token.plain, "agent_next", agentArgs)).value);
    const handedOff = step.parse((await call(token.plain, "agent_next", {
      ...agentArgs, agentRunId: opened.agentRunId, receipt: opened.receipt, outcome: "handoff", note: ` ${path} `,
    })).value);
    assert.equal(handedOff.agentRunId, opened.agentRunId);
    assert.equal(handedOff.receipt.revision, opened.receipt.revision + 1);
    roleId = handedOff.agentRunId;
    receipt = handedOff.receipt;
  } else {
    const role = await db.agentRun.create({ data: {
      projectId: f.projectId, agent: "dev", key: f.key, tokenId: token.id, stepId: "plan", revision: 1,
      pipelineRunId: entry.runId, pipelineEntryId: entry.entryId,
      steps: { create: { stepId: "plan", outcome: "handoff", note: path, accepted: true, receiptRevision: 0 } },
    } });
    roleId = role.id;
  }
  const planHandoff = { agent: "dev", agentRunId: roleId, entry, version: version.version, templateReleaseId: null, noteSha256: digest(path) };
  return { db, all: pool.all, f, token, path, ordinary, planHandoff, receipt, version };
}

function domainState(db: PrismaClient, f: Fixture) {
  return Promise.all([
    db.user.findUniqueOrThrow({ where: { id: f.userId }, select: { usageWindowStartedAt: true, usageRunCount: true } }),
    db.backlogItem.findUniqueOrThrow({ where: { id: f.backlogItemId } }),
    db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId }, include: {
      pipelineRuns: { orderBy: { id: "asc" } }, events: { orderBy: { id: "asc" } }, reports: { orderBy: { id: "asc" } },
    } }),
    db.agentRun.findMany({ where: { projectId: f.projectId }, orderBy: { id: "asc" }, include: { steps: { orderBy: { id: "asc" } } } }),
  ]);
}

async function stampFor({ db, f, planHandoff }: Awaited<ReturnType<typeof makeFixture>>) {
  const result = await planHandoffFor(db, f.projectId, f.key, planHandoff);
  assert.ok(result.ok && result.item.planHandoff.state === "current");
  return result.item.planHandoff.stamp;
}

it("lists both MCP contracts and submits a live Codex handoff once before recording its original terminal receipt", async t => {
  const data = await makeFixture(t, { codex: true });
  const { db, f, token, path, ordinary, planHandoff, receipt } = data;
  const { result } = await rpc(token.plain, "tools/list");
  const tools = z.array(z.object({ name: z.string(), inputSchema: z.object({ properties: z.record(z.string(), z.unknown()) }) })).parse(result.tools);
  assert.ok(tools.find(tool => tool.name === "board_get")?.inputSchema.properties.planHandoff);
  assert.ok(tools.find(tool => tool.name === "plan_submit")?.inputSchema.properties.commit);

  const before = await domainState(db, f);
  const args = { ...ordinary, planHandoff };
  const stamp = await stampFor(data);
  assert.match(stamp, /^[0-9a-f]{64}$/);
  const current = { error: false, value: { planHandoff: { state: "current", stamp } } };
  assert.deepEqual(await call(token.plain, "board_get", args), current);
  assert.deepEqual(await call(token.plain, "board_get", args), current);
  assert.deepEqual(await domainState(db, f), before);

  const commit = { sha: commitSha, planHandoff: { ...planHandoff, stamp } };
  const submit = { ...ordinary, path, commit, type: "fix" };
  assert.equal(z.object({ commit: z.string() }).safeParse(submit).success, false);
  for (const request of [
    { ...submit, path: "docs/plans/wrong.md" },
    { ...submit, commit: { ...commit, planHandoff: { ...commit.planHandoff, stamp: "0".repeat(64) } } },
    { ...submit, commit: commitSha, planHandoff: commit.planHandoff },
    { ...submit, planHandoff: commit.planHandoff },
    { ...submit, commit: { sha: commitSha } },
    { ...submit, commit: { ...commit, sha: "bad-commit" } },
    { ...submit, commit: { ...commit, extra: true } },
  ]) assert.equal((await call(token.plain, "plan_submit", request)).error, true);
  assert.deepEqual(await domainState(db, f), before);

  const saved = await call(token.plain, "plan_submit", submit);
  assert.equal(saved.error, false);
  assert.equal(saved.value.planPath, path);
  assert.equal(saved.value.planCommit, commitSha);
  assert.equal(saved.value.status, "in_review");
  assert.deepEqual(await call(token.plain, "board_get", args), { error: false, value: stale });
  assert.equal((await call(token.plain, "plan_submit", submit)).error, true);
  assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId, note: "plan" } }), 1);

  const finished = await call(token.plain, "agent_next", {
    ...ordinary, client: "codex", agent: "dev", entry: planHandoff.entry, agentRunId: planHandoff.agentRunId, receipt, outcome: "ok",
  });
  assert.equal(finished.error, false);
  assert.equal(finished.value.done, true);
  assert.equal(finished.value.agentRunId, planHandoff.agentRunId);
  assert.deepEqual(finished.value.entry, planHandoff.entry);
  assert.equal(await db.agentRunStep.count({ where: { runId: planHandoff.agentRunId, outcome: "ok", accepted: true } }), 1);
});

it("keeps ordinary board and plan calls, validates handoff queries and applies project and request access", async t => {
  const { db, f, token, path, ordinary, planHandoff } = await makeFixture(t);
  const other = await fixture(db);
  t.after(async () => {
    try { await cleanup(db, other.userId); } finally { await db.$disconnect(); }
  });
  const outsider = await createToken(db, other.userId);
  const args = { ...ordinary, planHandoff };
  for (const bad of [
    { ...args, qaSubmission: { agentRunId: "qa", entry: { ...planHandoff.entry, slotId: "qa" } } },
    { ...args, planHandoff: { ...planHandoff, extra: true } },
    { ...args, planHandoff: { ...planHandoff, entry: { ...planHandoff.entry, extra: true } } },
    { ...args, planHandoff: { ...planHandoff, entry: { ...planHandoff.entry, slotId: "verify" } } },
    { ...args, planHandoff: { ...planHandoff, noteSha256: "A".repeat(64) } },
  ]) assert.equal((await call(token.plain, "board_get", bad)).error, true);
  assert.deepEqual(await call(outsider.plain, "board_get", args), { error: true, value: { error: "not the owner of this project" } });
  assert.deepEqual(await call(outsider.plain, "board_get", { ...args, project: other.id }), { error: false, value: stale });

  const ordinaryBoard = await call(token.plain, "board_get", ordinary);
  assert.equal(ordinaryBoard.error, false);
  assert.equal(ordinaryBoard.value.id, f.boardItemId);
  assert.ok(Array.isArray(ordinaryBoard.value.events));
  assert.equal("planHandoff" in ordinaryBoard.value, false);
  await db.project.update({ where: { id: f.projectId }, data: { available: false } });
  assert.match((await call(token.plain, "board_get", args)).value.error, /not selected for use/i);
  await db.project.update({ where: { id: f.projectId }, data: { available: true } });

  assert.equal((await call(token.plain, "plan_submit", { ...ordinary, path, commit: commitSha })).value.planCommit, commitSha);
  const revision = "b".repeat(40);
  assert.equal((await call(token.plain, "plan_submit", { ...ordinary, path, commit: revision })).value.planCommit, revision);
  assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId, note: "plan" } }), 2);
  await db.requestRateWindow.update({ where: { scope_subjectId: { scope: "project", subjectId: f.projectId } }, data: { count: 300 } });
  const limited = await call(token.plain, "board_get", args);
  assert.equal(limited.error, true);
  assert.equal(limited.value.code, "RATE_LIMITED");
});

it("rejects outdated identity, replaced handoff evidence, ambiguous roles and a same-key reassignment", async t => {
  const data = await makeFixture(t);
  const { db, f, path, planHandoff } = data;
  const stamp = await stampFor(data);
  const read = (input: Parameters<typeof planHandoffFor>[3] = planHandoff) => planHandoffFor(db, f.projectId, f.key, input);
  const submit = (proof = { ...planHandoff, stamp }) => createBoardService(db).submitPlan(f.projectId,
    { key: f.key, path, commit: commitSha, type: "fix", planHandoff: proof }, "fixture");
  const expectStale = { ok: true, item: stale };
  for (const wrong of [
    { ...planHandoff, agent: "other" }, { ...planHandoff, version: 2 }, { ...planHandoff, templateReleaseId: "other-release" },
    { ...planHandoff, noteSha256: digest("other note") },
    { ...planHandoff, entry: { ...planHandoff.entry, entryId: "previous-entry" } },
  ]) assert.deepEqual(await read(wrong), expectStale);

  const role = await db.agentRun.findUniqueOrThrow({ where: { id: planHandoff.agentRunId }, include: { steps: true } });
  const nextAt = new Date(role.steps[0].at.getTime() + 1);
  await db.agentRunStep.create({ data: { runId: role.id, stepId: "plan", outcome: "ok", accepted: false, at: nextAt } });
  assert.equal(await stampFor(data), stamp);
  await db.agentRun.update({ where: { id: role.id }, data: { revision: 2, steps: {
    create: { stepId: "plan", outcome: "handoff", note: path, accepted: null, at: nextAt },
  } } });
  assert.notEqual(await stampFor(data), stamp);
  const beforeRejected = await domainState(db, f);
  assert.deepEqual(await submit(), refused);
  assert.deepEqual(await domainState(db, f), beforeRejected);

  const replacement = await db.agentRun.create({ data: {
    projectId: f.projectId, agent: role.agent, key: f.key, tokenId: role.tokenId, stepId: "plan",
    pipelineRunId: role.pipelineRunId, pipelineEntryId: role.pipelineEntryId,
    steps: { create: { stepId: "plan", outcome: "handoff", accepted: null, note: path } },
  } });
  assert.deepEqual(await read(), expectStale);
  const replacementQuery = { ...planHandoff, agentRunId: replacement.id };
  assert.deepEqual(await read(replacementQuery), expectStale);
  await db.agentRun.update({ where: { id: role.id }, data: { closedAt: new Date() } });
  assert.deepEqual(await read(), expectStale);
  const replacementStamp = await stampFor({ ...data, planHandoff: replacementQuery });
  assert.notEqual(replacementStamp, stamp);
  assert.deepEqual(await submit({ ...replacementQuery, stamp }), refused);
  assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } }), 0);
  assert.equal((await db.backlogItem.findUniqueOrThrow({ where: { id: f.backlogItemId } })).type, null);
});

it("matches canonical relative and absolute plan notes while rejecting stale time, removed items and legacy formats", async t => {
  const data = await makeFixture(t);
  const { db, f, path, planHandoff, version } = data;
  const record = await db.agentRunStep.findFirstOrThrow({ where: { runId: planHandoff.agentRunId } });
  const queryNote = (note: string) => planHandoffFor(db, f.projectId, f.key, { ...planHandoff, noteSha256: digest(note) });
  for (const note of [`/owned/repo/${path}`, `C:/owned/repo/${path}`]) {
    await db.agentRunStep.update({ where: { id: record.id }, data: { note: ` ${note} ` } });
    const result = await queryNote(note);
    assert.ok(result.ok && result.item.planHandoff.state === "current");
  }
  for (const note of [
    "docs/plans/other.md", `/owned/repo/../${path}`, `C:owned/${path}`, `//server/share/${path}`,
    `\\\\?\\C:\\owned\\${path.replaceAll("/", "\\")}`, `C:/owned/NUL.log/${path}`, `C:/owned/../${path}`,
    `C:/owned/invalid\n/${path}`,
  ]) {
    await db.agentRunStep.update({ where: { id: record.id }, data: { note } });
    assert.deepEqual(await queryNote(note), { ok: true, item: stale });
  }
  await db.agentRunStep.update({ where: { id: record.id }, data: { note: path } });
  await db.backlogItem.update({ where: { id: f.backlogItemId }, data: { removedAt: record.at } });
  assert.deepEqual(await queryNote(path), { ok: true, item: stale });
  await db.backlogItem.update({ where: { id: f.backlogItemId }, data: { removedAt: null } });

  const board = await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } });
  await db.boardItem.update({ where: { id: board.id }, data: { updatedAt: record.at } });
  assert.deepEqual(await queryNote(path), { ok: true, item: stale });
  await db.boardItem.update({ where: { id: board.id }, data: { updatedAt: board.updatedAt } });
  await db.pipelineVersion.update({ where: { id: version.id }, data: { format: null } });
  assert.deepEqual(await queryNote(path), { ok: true, item: stale });
});

it("revokes a stamp when a different current item gains a live planning handoff", async t => {
  const data = await makeFixture(t);
  const { db, f, path, planHandoff, version } = data;
  const stamp = await stampFor(data);
  const backlog = await db.backlogItem.create({ data: { projectId: f.projectId, key: "K-2", title: "Other plan", area: "web", source: "fixture" } });
  const board = await db.boardItem.create({ data: { projectId: f.projectId, backlogItemId: backlog.id, agent: "dev", status: "planning", reason: "fixture" } });
  const pipeline = await db.pipelineRun.create({ data: { boardItemId: board.id, versionId: version.id, node: "plan", entryId: randomUUID() } });
  await db.boardItem.update({ where: { id: board.id }, data: { currentRunId: pipeline.id, updatedAt: board.updatedAt } });
  const role = await db.agentRun.create({ data: {
    projectId: f.projectId, agent: "dev", key: backlog.key, tokenId: "other-role", stepId: "plan",
    pipelineRunId: pipeline.id, pipelineEntryId: pipeline.entryId,
  } });
  assert.equal(await stampFor(data), stamp);
  await db.agentRunStep.create({ data: { runId: role.id, stepId: "plan", outcome: "handoff", note: "docs/plans/K-2.md", at: new Date(board.updatedAt.getTime() + 1) } });

  const before = await domainState(db, f);
  assert.deepEqual(await planHandoffFor(db, f.projectId, f.key, planHandoff), { ok: true, item: stale });
  assert.deepEqual(await createBoardService(db).submitPlan(f.projectId, {
    key: f.key, path, commit: commitSha, type: "fix", planHandoff: { ...planHandoff, stamp },
  }, "fixture"), refused);
  assert.deepEqual(await domainState(db, f), before);
});

it("requires the supplied model proof to match the original role and rejects reuse of its successful operation ID", async t => {
  const data = await makeFixture(t);
  const { db, f, token, path, ordinary, planHandoff } = data;
  const previous = process.env.STAGEKEEPER_MODEL_ROUTING;
  process.env.STAGEKEEPER_MODEL_ROUTING = "on";
  t.after(() => {
    if (previous === undefined) delete process.env.STAGEKEEPER_MODEL_ROUTING;
    else process.env.STAGEKEEPER_MODEL_ROUTING = previous;
  });
  const stamp = await stampFor(data);
  const modelProof = { id: randomUUID(), secret: digest(randomUUID()), callId: randomUUID() };
  await db.modelAttempt.create({ data: {
    id: modelProof.id, projectId: f.projectId, tokenId: token.id, requestId: randomUUID(), proofHash: digest(modelProof.secret),
    session: randomUUID(), host: "fixture", ownerClient: "codex", ownerMode: "foreground", client: "codex", runKind: "item",
    actor: "main-loop", runId: planHandoff.entry.runId, entryId: planHandoff.entry.entryId, slot: "plan", itemKey: f.key,
    round: "fixture", state: "running", expiresAt: new Date(Date.now() + 60_000),
  } });
  const submit = { ...ordinary, path, commit: { sha: commitSha, planHandoff: { ...planHandoff, stamp } }, modelProof };

  assert.deepEqual(await call(token.plain, "plan_submit", submit), { error: true, value: { error: refused.reason } });
  await db.modelAttempt.update({ where: { id: modelProof.id }, data: { actor: planHandoff.agent } });
  const saved = await call(token.plain, "plan_submit", submit);
  assert.equal(saved.error, false);
  assert.equal(saved.value.planCommit, commitSha);
  assert.equal(await db.modelWriteReceipt.count({ where: { attemptId: modelProof.id, callId: modelProof.callId } }), 1);
  assert.deepEqual(await call(token.plain, "plan_submit", submit), { error: true, value: { error: refused.reason } });
  assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId, note: "plan" } }), 1);
});

it("serializes two conditional submissions against the same live stamp", async t => {
  const data = await makeFixture(t, { connectionsCount: 3 });
  const { all: [db, second, monitor], f, path, planHandoff } = data;
  const stamp = await stampFor(data);
  const barrier = checkpoint();
  const submit = { key: f.key, path, commit: commitSha, planHandoff: { ...planHandoff, stamp } };
  const first = createBoardService(afterBoardList(db, barrier.hook)).submitPlan(f.projectId, submit, "first");
  let contender: ReturnType<ReturnType<typeof createBoardService>["submitPlan"]> | undefined;
  try {
    await barrier.entered();
    contender = createBoardService(second).submitPlan(f.projectId, { ...submit, commit: "b".repeat(40) }, "second");
    await waitForDatabaseLock(monitor);
  } finally {
    barrier.release();
    await Promise.all([first, contender]);
  }
  assert.ok((await first).ok);
  assert.deepEqual(await contender, refused);
  assert.equal((await db.boardItem.findUniqueOrThrow({ where: { id: f.boardItemId } })).planCommit, commitSha);
  assert.deepEqual(await db.transitionEvent.findMany({
    where: { boardItemId: f.boardItemId, note: "plan" }, select: { actorId: true },
  }), [{ actorId: "first" }]);
});
