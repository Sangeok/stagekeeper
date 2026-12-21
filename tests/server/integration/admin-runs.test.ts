import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { POST } from "../../../src/app/api/admin/v1/[...operation]/route";
import { connections, fixture, seedPipelineVersion } from "./support";

const permissions = ["members.list", "members.read", "members.projects", "projects.read", "members.milestones", "pipelines.read"];
const path = "/api/admin/v1/members/runs";
const origin = "http://127.0.0.1:3901";
const hash = (input: string) => createHash("sha256").update(input).digest("hex");

async function admin(t: TestContext) {
  const pool = connections(1);
  const [db] = pool.all;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const operatorId = randomInt(600000000, 700000000);
  const session = randomBytes(32).toString("base64url");
  const users: string[] = [];
  const requests: string[] = [];
  const saved = process.env;
  process.env = {
    ...saved,
    VERCEL_ENV: undefined,
    ADMIN_REALM: "local",
    ADMIN_SERVICE_ORIGIN: origin,
    ADMIN_VERIFY_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
  t.after(async () => {
    process.env = saved;
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: requests } } });
      await db.adminNonce.deleteMany({ where: { id: { in: requests } } });
      await db.adminOperator.deleteMany({ where: { githubId: operatorId } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await pool.disconnect();
    }
  });
  await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions } });
  await db.adminSession.create({
    data: { digest: hash(session), operatorId, verified: true, expiresAt: new Date(Date.now() + 300000), touchedAt: new Date() },
  });
  function request(input: unknown, token = session) {
    const body = JSON.stringify(input);
    const nonce = randomUUID();
    const time = String(Date.now());
    requests.push(nonce);
    const message = ["stagekeeper-admin-v1", "local", origin, "POST", path, time, nonce, hash(token), hash(body)].join("\n");
    return new Request(origin + path, {
      method: "POST", body,
      headers: {
        host: new URL(origin).host,
        "x-admin-proof": sign(null, Buffer.from(message), privateKey).toString("base64url"),
        "x-admin-nonce": nonce,
        "x-admin-time": time,
        "x-admin-session": token,
      },
    });
  }
  async function project(status = "done") {
    const created = await fixture(db, { status, plan: "pro" });
    users.push(created.userId);
    return { ...created, input: { memberRef: created.userId, supportId: created.projectId, reasonCode: "execution_support" } };
  }
  return {
    db, operatorId, session, request, project,
    permit: (next: string[]) => db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions: next } }),
    send: (input: unknown) => POST(request(input)),
  };
}

async function expectClosed(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
}

it("audits each signed project read and fails closed for invalid scope, revocation or audit failure", async t => {
  const operator = await admin(t);
  const { db, operatorId, session, permit, request, send } = operator;
  const first = await operator.project();
  const other = await operator.project();
  const { input } = first;
  const changed = request(input);
  changed.headers.set("x-admin-session", "");
  await expectClosed(await POST(changed), 403);
  await expectClosed(await POST(request(input, "")), 401);

  for (const permission of permissions) {
    await permit(permissions.filter(value => value !== permission));
    await expectClosed(await send(input), 403);
  }
  await permit(permissions);
  for (const invalid of [
    { memberRef: input.memberRef, supportId: input.supportId },
    { ...input, reasonCode: "connection_support" },
    { ...input, page: 0 },
    { ...input, page: 1.5 },
    { ...input, page: 1000001 },
    { ...input, supportId: "outside/scope" },
    { ...input, pageSize: 20 },
  ]) await expectClosed(await send(invalid), 400);
  await expectClosed(await send({ ...input, supportId: other.projectId }), 404);
  await expectClosed(await send({ ...input, memberRef: other.userId }), 404);
  await expectClosed(await send({ ...input, supportId: randomUUID() }), 404);

  const initial = request(input);
  const replay = initial.clone();
  const success = await POST(initial);
  assert.equal(success.status, 200);
  const { asOf, ...summary } = await success.json();
  assert.equal(new Date(asOf).toISOString(), asOf);
  assert.deepEqual(summary, {
    version: 1, memberRef: first.userId, supportId: first.projectId, automationPaused: false,
    runner: { status: "unknown", signalAt: null }, total: 0, page: 1, pageSize: 20, items: [],
  });
  await expectClosed(await POST(replay), 403);
  const next = await send({ ...input, reasonCode: "onboarding_support", page: 1000000 });
  assert.equal(next.status, 200);
  assert.equal((await next.json()).page, 1);

  const conflict = request(input);
  const nonce = conflict.headers.get("x-admin-nonce")!;
  await db.adminAccessLog.create({ data: { requestId: nonce, action: "fixture", status: 200 } });
  await expectClosed(await POST(conflict), 503);
  assert.equal(await db.adminNonce.count({ where: { id: nonce } }), 0);
  await permit(permissions.slice(0, -1));
  await expectClosed(await send(input), 403);

  const audits = await db.adminAccessLog.findMany({ where: { operatorId, action: "members/runs" } });
  assert.deepEqual(audits.filter(row => row.status === 200).map(row => [row.subject, row.reason]).sort(), [
    [first.projectId, "execution_support"], [first.projectId, "onboarding_support"],
  ]);
  assert.equal(audits.filter(row => row.status === 403).length, permissions.length + 1);
  assert.equal(audits.filter(row => row.status === 404).length, 3);
  assert.ok(audits.filter(row => row.status !== 200).every(row => row.subject === null));
  assert(!JSON.stringify(audits).includes(session));
  assert(!JSON.stringify(audits).includes(other.projectId));
});

it("paginates typed execution references and keeps linked completion, acceptance and runner signals within scope", async t => {
  const operator = await admin(t);
  const { db, send } = operator;
  const first = await operator.project();
  const other = await operator.project();
  const { input, userId, projectId, boardItemId, key } = first;
  const secret = "synthetic-value-to-exclude";
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60000);
  const version = await seedPipelineVersion(db, {
    projectId, version: 1, nodes: ["discover-work", "assign-work", "implement", "accept", "doc-auditor#2"],
    gates: ["before-accept"], format: "slots-v1", createdBy: userId,
  });
  const foreignVersion = await seedPipelineVersion(db, {
    projectId: other.projectId, version: 1, nodes: ["implement"], gates: [], createdBy: other.userId,
  });
  const ref = "fixture-run-" + randomUUID();
  const prior = await db.pipelineRun.create({
    data: { boardItemId, versionId: version.id, node: "accept", entryId: "closed-entry", createdAt: ago(39), enteredAt: ago(31), closedAt: ago(30) },
  });
  const work = await db.pipelineWorkRun.create({
    data: {
      id: ref, projectId, versionId: version.id, node: "assign-work", entryId: "assign", inputKey: secret,
      createdAt: ago(10), assignedBoardItemId: boardItemId, closedAt: ago(7),
    },
  });
  const current = await db.pipelineRun.create({
    data: { id: ref, boardItemId, versionId: version.id, node: "before-accept", sourceWorkRunId: work.id, entryId: "gate", createdAt: ago(8), enteredAt: ago(6), modelOwnerClient: "codex" },
  });
  const interrupted = await db.pipelineRun.create({
    data: { boardItemId, versionId: version.id, node: "doc-auditor#2", modelWorkRunId: work.id, entryId: "other-entry", createdAt: ago(40), enteredAt: ago(25), closedAt: ago(20) },
  });
  await db.pipelineRun.create({ data: { boardItemId, versionId: foreignVersion.id, node: "implement", createdAt: ago(1) } });
  await db.boardItem.update({ where: { id: boardItemId }, data: { currentRunId: current.id, acceptedAt: ago(33) } });
  await db.pipelineRun.createMany({
    data: Array.from({ length: 18 }, (_, index) => ({
      id: "fixture-closed-" + String(index).padStart(2, "0") + "-" + ref,
      boardItemId, versionId: version.id, node: secret, createdAt: ago(70), enteredAt: ago(65), closedAt: ago(60),
    })),
  });
  await db.transitionEvent.createMany({
    data: [
      { boardItemId, actor: "pipeline", actorId: prior.id, note: "pipeline-completed:" + prior.id, at: ago(29) },
      { boardItemId, actor: "pipeline", actorId: interrupted.id, note: "pipeline-completed:" + interrupted.id, at: ago(26) },
      { boardItemId, actor: "pipeline", actorId: current.id, note: "pipeline-completed:" + current.id, at: ago(5) },
      { boardItemId: other.boardItemId, actor: "pipeline", actorId: interrupted.id, note: "pipeline-completed:" + interrupted.id, at: ago(19) },
    ],
  });
  const accept = await db.agentRun.create({
    data: { projectId, agent: "main-loop", key, tokenId: secret, stepId: "report", pipelineRunId: prior.id, pipelineEntryId: "accept", openedAt: ago(38), closedAt: ago(32) },
  });
  await db.report.createMany({
    data: [
      { boardItemId, actor: "main-loop", path: secret, commit: secret, at: ago(33), agentRunId: accept.id, isAcceptance: true },
      { boardItemId, actor: "main-loop", path: secret, commit: secret, at: ago(5), isAcceptance: true },
    ],
  });
  await db.agentRun.create({
    data: {
      projectId, agent: "work-assigner", tokenId: secret, stepId: "report", workRunId: work.id, workEntryId: "assign",
      openedAt: ago(9), closedAt: ago(7), steps: { create: { stepId: "report", outcome: "ok", accepted: true, note: secret, at: ago(8) } },
    },
  });
  await db.project.update({ where: { id: projectId }, data: {
    name: secret, workAutomationPaused: true,
    runner: { create: { session: secret, tokenId: secret, host: secret, mode: "session", state: "working", startedAt: ago(80), seenAt: ago(70), lastLog: secret } },
  } });
  await db.user.update({ where: { id: userId }, data: { usageWindowStartedAt: ago(15), usageRunCount: 100 } });

  const product = async () => ({
    user: await db.user.findUniqueOrThrow({ where: { id: userId } }),
    project: await db.project.findUniqueOrThrow({ where: { id: projectId }, include: { runner: true } }),
    board: await db.boardItem.findUniqueOrThrow({ where: { id: boardItemId }, include: {
      events: { orderBy: { id: "asc" } }, acceptanceFailures: { orderBy: { id: "asc" } }, reports: { orderBy: { id: "asc" } },
      pipelineRuns: { orderBy: { id: "asc" } },
    } }),
    work: await db.pipelineWorkRun.findMany({ where: { projectId }, orderBy: { id: "asc" } }),
    agents: await db.agentRun.findMany({ where: { projectId }, include: { steps: { orderBy: { id: "asc" } } }, orderBy: { id: "asc" } }),
  });
  const before = await product();
  const response = await send(input);
  assert.equal(response.status, 200);
  const raw = await response.text();
  assert(!raw.includes(secret));
  const result = JSON.parse(raw);
  assert.equal(result.automationPaused, true);
  assert.deepEqual(result.runner, { status: "live", signalAt: ago(8).toISOString() });
  assert.deepEqual([result.total, result.page, result.pageSize, result.items.length], [22, 1, 20, 20]);
  assert.deepEqual(result.items[0], {
    kind: "item", ref, stage: "acceptance", state: "waiting", reason: "gate", acceptance: "unknown",
    startedAt: ago(8).toISOString(), enteredAt: ago(6).toISOString(), closedAt: null, lastActivityAt: ago(6).toISOString(),
    origin: "automatic", client: "codex",
  });
  assert.deepEqual(result.items[1], {
    kind: "work", ref, stage: "assignment", state: "closed", reason: "none", acceptance: "not_applicable",
    startedAt: ago(10).toISOString(), enteredAt: null, closedAt: ago(7).toISOString(), lastActivityAt: ago(7).toISOString(),
    origin: "unknown", client: "unknown",
  });
  const completed = result.items[2];
  assert.equal(completed.ref, prior.id);
  assert.equal(completed.state, "completed");
  assert.equal(completed.acceptance, "confirmed");
  assert.equal(completed.enteredAt, null);
  assert.equal(completed.lastActivityAt, ago(29).toISOString());
  const stopped = result.items[3];
  assert.equal(stopped.ref, interrupted.id);
  assert.equal(stopped.state, "closed");
  assert.equal(stopped.stage, "audit");
  assert.equal(stopped.acceptance, "unknown");
  assert.equal(stopped.origin, "unknown");
  assert.equal(stopped.client, "unknown");
  assert.equal(result.items[4].stage, "other");
  const last = await (await send({ ...input, page: 99 })).json();
  assert.equal(last.page, 2);
  assert.equal(last.items.length, 2);
  assert(last.items[0].ref.startsWith("fixture-closed-16-"));
  assert(last.items[1].ref.startsWith("fixture-closed-17-"));
  assert.deepEqual(await product(), before);

  await db.boardItem.update({ where: { id: boardItemId }, data: { status: "on_hold" } });
  const held = (await (await send(input)).json()).items[0];
  assert.deepEqual([held.state, held.reason], ["held", "hold"]);
  await db.runner.update({ where: { projectId }, data: {
    mode: "resident", state: "idle", seenAt: ago(4), idleSince: ago(20), branch: "fixture", permission: "allowlist",
  } });
  assert.deepEqual((await (await send(input)).json()).runner, { status: "live", signalAt: ago(4).toISOString() });
  await db.runner.update({ where: { projectId }, data: { state: "stopped", stopReason: "stuck" } });
  assert.deepEqual((await (await send(input)).json()).runner, { status: "stopped", signalAt: ago(4).toISOString() });
});

it("prefers current-entry handoff and verification evidence over caps, old evidence and missing reports", async t => {
  const operator = await admin(t);
  const { db, send } = operator;
  const { input, projectId, userId, boardItemId, key } = await operator.project();
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60000);
  const version = await seedPipelineVersion(db, {
    projectId, version: 1, nodes: ["impl-verify", "qa", "accept"], gates: [],
    format: "slots-v1", createdBy: userId,
  });
  const run = await db.pipelineRun.create({
    data: { boardItemId, versionId: version.id, node: "qa", createdAt: ago(40), enteredAt: ago(10), entryId: "current-qa", startedBy: userId },
  });
  await db.boardItem.update({ where: { id: boardItemId }, data: { currentRunId: run.id, updatedAt: ago(9) } });
  const old = await db.agentRun.create({
    data: { projectId, agent: "qa-verifier", key, tokenId: "fixture", stepId: "failed-report",
      pipelineRunId: run.id, pipelineEntryId: "previous-qa", openedAt: ago(30), closedAt: ago(25) },
  });
  const wrongItem = await db.agentRun.create({
    data: { projectId, agent: "qa-verifier", key: "foreign-task", tokenId: "fixture", stepId: "failed-report",
      pipelineRunId: run.id, pipelineEntryId: "current-qa", openedAt: ago(9), closedAt: ago(7) },
  });
  await db.report.createMany({
    data: [
      { boardItemId, actor: "qa-verifier", agentRunId: old.id, path: "fixture", commit: "fixture", qa: { fixture: true }, at: ago(26) },
      { boardItemId, actor: "qa-verifier", agentRunId: wrongItem.id, path: "fixture", commit: "fixture", qa: { fixture: true }, at: ago(8) },
    ],
  });
  async function status(expected: string[], stage: string) {
    const response = await send(input);
    assert.equal(response.status, 200);
    const { items } = await response.json();
    assert.equal(items.length, 1);
    const row = items[0];
    assert.equal(row.stage, stage);
    assert.equal(row.origin, "web");
    assert.deepEqual([row.state, row.reason, row.acceptance], expected);
  }
  await status(["waiting", "unknown", "unknown"], "qa");
  await db.user.update({ where: { id: userId }, data: { usageWindowStartedAt: ago(12), usageRunCount: 100 } });
  await status(["waiting", "limit", "unknown"], "qa");
  const resumed = await db.agentRun.create({
    data: {
      projectId, agent: "qa-verifier", key, tokenId: "fixture", stepId: "verify",
      pipelineRunId: run.id, pipelineEntryId: "current-qa", openedAt: ago(8),
    },
  });
  await status(["active", "none", "unknown"], "qa");
  await db.agentRunStep.createMany({ data: [
    { runId: resumed.id, stepId: "verify", outcome: "handoff", accepted: true, at: ago(7) },
    { runId: resumed.id, stepId: "verify", outcome: "ok", accepted: false, at: ago(6) },
  ] });
  await status(["waiting", "handoff", "unknown"], "qa");
  await db.agentRun.update({ where: { id: resumed.id }, data: { closedAt: ago(5), stepId: "failed-report" } });
  await db.report.create({ data: { boardItemId, actor: "qa-verifier", agentRunId: resumed.id, path: "fixture", commit: "fixture", qa: { fixture: true }, at: ago(6) } });
  await status(["waiting", "qa", "unknown"], "qa");

  await db.pipelineRun.update({ where: { id: run.id }, data: { node: "impl-verify", entryId: "impl-entry", enteredAt: ago(5) } });
  const verification = await db.agentRun.create({
    data: { projectId, agent: "impl-verifier", key, tokenId: "fixture", stepId: "blocked-report",
      pipelineRunId: run.id, pipelineEntryId: "impl-entry", openedAt: ago(4), closedAt: ago(2) },
  });
  await db.report.create({ data: { boardItemId, actor: "impl-verifier", agentRunId: verification.id, path: "fixture", commit: "fixture", at: ago(3) } });
  await status(["waiting", "implementationCheck", "unknown"], "implementationCheck");

  await db.pipelineRun.update({ where: { id: run.id }, data: { node: "accept", entryId: "accept-entry", enteredAt: ago(3) } });
  await db.acceptanceFailure.create({ data: { boardItemId, checks: [1], note: "fixture", at: ago(4) } });
  await status(["waiting", "acceptance", "unknown"], "acceptance");
  const failure = await db.acceptanceFailure.create({ data: { boardItemId, checks: [2], note: "fixture", at: ago(2) } });
  await status(["waiting", "acceptance", "failed"], "acceptance");
  await db.acceptanceFailure.update({ where: { id: failure.id }, data: { clearedAt: ago(1) } });
  await status(["waiting", "acceptance", "unknown"], "acceptance");
});

it("exposes only the normalized last runner report on opt-in and keeps delayed signals distinct", async t => {
  const operator = await admin(t);
  const { db, send, permit } = operator;
  const { input, projectId } = await operator.project();
  await permit(permissions.slice(0, -1));
  await expectClosed(await send({ ...input, withDiagnostics: true }), 403);
  await permit(permissions);
  await expectClosed(await send({ ...input, withDiagnostics: false }), 400);
  await expectClosed(await send({ ...input, withDiagnostics: "true" }), 400);

  const privateValue = "synthetic-runner-private-detail";
  const recent = new Date(Date.now() - 1000);
  const stale = new Date(Date.now() - 4 * 60000);
  async function read(extended: boolean) {
    const response = await send({ ...input, ...(extended ? { withDiagnostics: true } : {}) });
    assert.equal(response.status, 200);
    const raw = await response.text();
    assert(!raw.includes(privateValue));
    return JSON.parse(raw).runner;
  }
  assert.deepEqual(await read(false), { status: "unknown", signalAt: null });
  assert.deepEqual(await read(true), { status: "unknown", signalAt: null, activity: "unknown" });

  await db.runner.create({ data: {
    projectId, mode: "session", state: "working", seenAt: recent, startedAt: recent,
    session: privateValue, tokenId: privateValue, host: privateValue, lastLog: privateValue, lastResult: privateValue,
  } });
  assert.deepEqual(await read(false), { status: "live", signalAt: recent.toISOString() });
  assert.deepEqual(await read(true), { status: "live", signalAt: recent.toISOString(), activity: "working" });
  await db.runner.update({ where: { projectId }, data: { state: "waiting", waitReason: "dirty" } });
  assert.deepEqual(await read(true), { status: "live", signalAt: recent.toISOString(), activity: "waiting" });
  await db.runner.update({ where: { projectId }, data: { state: "idle", waitReason: null } });
  assert.deepEqual(await read(true), { status: "live", signalAt: recent.toISOString(), activity: "idle" });
  await db.runner.update({ where: { projectId }, data: { seenAt: stale } });
  assert.deepEqual(await read(true), { status: "silent", signalAt: stale.toISOString(), activity: "idle" });
  await db.runner.update({ where: { projectId }, data: { state: "stopped", stopReason: "stuck" } });
  assert.deepEqual(await read(true), { status: "stopped", signalAt: stale.toISOString(), activity: "stopped" });
});
