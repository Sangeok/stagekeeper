import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { POST } from "../../../src/app/api/admin/v1/[...operation]/route";
import { connections, fixture, seedPipelineVersion } from "./support";

const period = { from: "2020-06-02", until: "2020-06-05" };
const start = Date.parse("2020-06-01T15:00:00.000Z");
const at = (minutes: number) => new Date(start + minutes * 60000);
const hash = (input: string) => createHash("sha256").update(input).digest("hex");
const diagnostics = ["members.list", "members.read", "members.projects", "projects.read", "members.milestones", "pipelines.read"];

async function analytics(t: TestContext) {
  const pool = connections(1);
  const [db] = pool.all;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const operatorId = randomInt(700000000, 800000000);
  const session = randomBytes(32).toString("base64url");
  const requests: string[] = [];
  const users: string[] = [];
  const saved = process.env;
  process.env = { ...saved, VERCEL_ENV: undefined, ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
    ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: "http://127.0.0.1:3901",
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
  await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions: ["pipelines.metrics"] } });
  await db.adminSession.create({
    data: { digest: hash(session), operatorId, verified: true, expiresAt: new Date(Date.now() + 300000), touchedAt: new Date() },
  });
  function request(input: unknown = period, operation = "metrics/pipelines", token = session) {
    const path = "/api/admin/v1/" + operation;
    const origin = process.env.ADMIN_SERVICE_ORIGIN!;
    const time = String(Date.now());
    const nonce = randomUUID();
    const body = JSON.stringify(input);
    requests.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", process.env.ADMIN_REALM, origin, "POST", path, time, nonce, hash(token), hash(body),
    ].join("\n")), privateKey).toString("base64url");
    return new Request(origin + path, { method: "POST", body,
      headers: { host: new URL(origin).host, "x-admin-time": time, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": token } });
  }
  const send = (input: unknown = period, path?: string) => POST(request(input, path));
  async function project(nodes: string[], status = "done", gates: string[] = []) {
    const f = await fixture(db, { status });
    users.push(f.userId);
    const version = await seedPipelineVersion(db, { projectId: f.projectId, version: 1, nodes, gates, format: "slots-v1", createdBy: f.userId });
    return { ...f, versionId: version.id };
  }
  return { db, operatorId, request, send, project,
    permit: (permissions: string[]) => db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions } }),
  };
}

async function denied(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
}

it("isolates metrics permission, validated dates, databases and audit from individual diagnosis", async t => {
  const { db, operatorId, request, send, permit } = await analytics(t);
  const tampered = request();
  tampered.headers.set("x-admin-proof", "fixture");
  await denied(await POST(tampered), 403);
  await denied(await POST(request(period, "metrics/pipelines", "")), 401);
  await denied(await send({}, "members/search"), 403);
  await denied(await send({}, "members/runs"), 403);
  await permit(diagnostics);
  await denied(await send(), 403);
  await permit(["pipelines.metrics"]);
  for (const invalid of [
    { ...period, memberRef: "fixture" }, { ...period, reasonCode: "execution_support" }, { ...period, dimension: "role" },
    { from: "2020-06-02", until: "2020-06-02" }, { from: "2020-06-02", until: "2020-09-01" },
    { from: "2020-02-30", until: "2020-03-01" }, { from: "2099-01-01", until: "2099-01-02" },
  ]) await denied(await send(invalid), 400);
  const isolated = process.env.DATABASE_URL!;
  process.env.DATABASE_URL = isolated.replace(/stagekeeper_test_[^/?]+/, "stagekeeper_test_other");
  const wrongDatabase = await send();
  assert.equal(wrongDatabase.status, 200);
  assert.equal((await wrongDatabase.json()).state, "withheld");
  process.env.DATABASE_URL = isolated;
  process.env.ADMIN_REALM = "preview";
  process.env.ADMIN_SERVICE_ORIGIN = "https://fixture.example";
  const withheld = await send();
  assert.equal(withheld.status, 200);
  const withheldBody = await withheld.json();
  assert.deepEqual(withheldBody, { ...period, version: 1, asOf: withheldBody.asOf, timezone: "Asia/Seoul", state: "withheld", data: null });
  assert.equal(new Date(withheldBody.asOf).toISOString(), withheldBody.asOf);
  process.env.ADMIN_REALM = "local";
  process.env.ADMIN_SERVICE_ORIGIN = "http://127.0.0.1:3901";
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = "900,-2";
  await denied(await send(), 503);
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = "";
  const conflict = request();
  const nonce = conflict.headers.get("x-admin-nonce")!;
  await db.adminAccessLog.create({ data: { requestId: nonce, action: "fixture", status: 200 } });
  await denied(await POST(conflict), 503);
  assert.equal(await db.adminNonce.count({ where: { id: nonce } }), 0);
  await permit([]);
  await denied(await send(), 403);
  const audits = await db.adminAccessLog.findMany({ where: { operatorId, action: "metrics/pipelines" } });
  assert.equal(audits.filter(row => row.status === 200).length, 2);
  assert(audits.every(row => row.subject === null && row.reason === null));
});

it("aggregates ended runs once with the same completion and attribution as individual diagnosis", async t => {
  const { db, operatorId, send, project, permit } = await analytics(t);
  const signature = "synthetic-secret-for-privacy";
  const runs: { id: string; start: number; projectId: string; boardItemId: string; userId: string; versionId: string; key: string }[] = [];
  for (let index = 0; index < 8; index++) {
    const f = await project(index === 0 ? ["assign-work", "implement", "accept"] : index < 4 ? ["implement", "accept"] : ["implement"]);
    const started = index < 6 ? index * 20 : 2 * 1440 + index * 20;
    const run = await db.pipelineRun.create({ data: {
      boardItemId: f.boardItemId, versionId: f.versionId, node: "implement", entryId: "fixture-entry",
      createdAt: at(started), enteredAt: at(started + 1), closedAt: at(started + 10),
    } });
    if (index < 6) await db.transitionEvent.create({ data: {
      boardItemId: f.boardItemId, actor: "pipeline", actorId: run.id, note: "pipeline-completed:" + run.id, at: at(started + 11),
    } });
    runs.push({ ...f, id: run.id, start: started });
  }
  const first = runs[0];
  await db.transitionEvent.createMany({ data: [
    { boardItemId: first.boardItemId, actor: "pipeline", actorId: first.id, note: "pipeline-completed:" + first.id, at: at(12) },
    { boardItemId: runs[6].boardItemId, actor: "pipeline", actorId: runs[6].id, note: "pipeline-completed:" + runs[6].id, at: at(runs[6].start) },
    { boardItemId: first.boardItemId, actor: "pipeline", actorId: runs[7].id, note: "pipeline-completed:" + runs[7].id, at: at(runs[7].start + 12) },
  ] });
  const reportFor = async (target: typeof first, runId: string, started: number) => {
    const agent = await db.agentRun.create({ data: {
      projectId: target.projectId, pipelineRunId: runId, pipelineEntryId: "same-run-acceptance",
      agent: "main-loop", key: target.key, tokenId: signature,
      stepId: "report", openedAt: at(started + 2), closedAt: at(started + 8),
    } });
    await db.report.create({ data: {
      boardItemId: target.boardItemId, agentRunId: agent.id, actor: "main-loop", isAcceptance: true,
      path: signature, commit: signature, at: at(started + 5),
    } });
  };
  for (const target of runs.slice(0, 3)) await reportFor(target, target.id, target.start);
  const fourth = runs[3];
  const prior = await db.pipelineRun.create({ data: {
    boardItemId: fourth.boardItemId, versionId: fourth.versionId, node: "accept", entryId: "prior-entry",
    createdAt: at(-50), enteredAt: at(-49), closedAt: at(-40),
  } });
  await reportFor(fourth, prior.id, -50);
  await db.boardItem.update({ where: { id: fourth.boardItemId }, data: { acceptedAt: at(-45) } });
  await db.report.create({ data: {
    boardItemId: fourth.boardItemId, actor: "main-loop", isAcceptance: true, path: signature, commit: signature, at: at(65),
  } });
  const open = await project(["accept"], "on_hold", ["before-accept"]);
  const gated = await project(["accept"], "done", ["before-accept"]);
  for (const f of [open, gated]) {
    const run = await db.pipelineRun.create({ data: {
      boardItemId: f.boardItemId, versionId: f.versionId, node: "before-accept", entryId: "gate", createdAt: at(-4), enteredAt: at(-3),
    } });
    await db.boardItem.update({ where: { id: f.boardItemId }, data: { currentRunId: run.id } });
  }
  const internalId = randomInt(800000000, 900000000);
  const deleted = await project(["implement"]);
  for (const [account, githubId] of [[await project(["implement"]), operatorId], [await project(["implement"]), internalId], [deleted, null]] as const) {
    if (githubId !== null) await db.user.update({ where: { id: account.userId }, data: { githubId } });
    await db.pipelineRun.create({ data: {
      boardItemId: account.boardItemId, versionId: account.versionId, node: "implement", createdAt: at(20), enteredAt: at(21), closedAt: at(25),
    } });
  }
  await db.user.delete({ where: { id: deleted.userId } });
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = String(internalId);
  await db.pipelineRun.create({ data: {
    boardItemId: first.boardItemId, versionId: first.versionId, node: "implement", createdAt: at(3 * 1440), enteredAt: at(3 * 1440), closedAt: at(3 * 1440),
  } });
  await db.pipelineWorkRun.create({ data: {
    projectId: first.projectId, versionId: first.versionId, node: "assign-work", entryId: "fixture-work",
    inputKey: signature, createdAt: at(0), closedAt: at(1),
  } });
  const response = await send();
  assert.equal(response.status, 200);
  const raw = await response.text();
  for (const secret of [signature, first.id, first.userId, first.projectId, first.boardItemId, "fixture-entry", String(internalId)])
    assert(!raw.includes(secret));
  const { state, data } = JSON.parse(raw);
  assert.equal(state, "ready");
  assert.deepEqual(data.started, { work: 1, item: 8, agent: 3 });
  assert.deepEqual(data.ended, { total: 8, completed: 6, eligible: 4, confirmed: 3 });
  assert.deepEqual(data.duration, { count: 8, meanMs: 600000, medianMs: 600000, p95Ms: 600000 });
  assert.deepEqual(data.daily, [
    { day: "2020-06-02", started: 6, ended: 6, completed: 6 },
    { day: "2020-06-03", started: 0, ended: 0, completed: 0 },
    { day: "2020-06-04", started: 2, ended: 2, completed: 0 },
  ]);
  assert(data.current.item >= 2);
  assert(data.current.held >= 1);
  assert(data.current.gate >= 1);
  assert.deepEqual(data.breakdown, [{
    dimension: "template", label: "unknown", total: 8, success: 6, failed: 0, unknown: 2, duration: data.duration,
  }]);
  const empty = await send({ from: "2019-06-03", until: "2019-06-04" });
  assert.equal(empty.status, 200);
  const emptyBody = await empty.json();
  assert.equal(emptyBody.state, "empty");
  assert(emptyBody.data.current.item >= 2);
  assert.deepEqual(emptyBody.data.duration, { count: 0, meanMs: null, medianMs: null, p95Ms: null });

  await permit(diagnostics);
  for (const [target, expectedState, acceptance] of [
    [runs[0], "completed", "confirmed"], [runs[3], "completed", "unknown"], [runs[6], "closed", "not_applicable"],
  ] as const) {
    const individual = await send({ memberRef: target.userId, supportId: target.projectId, reasonCode: "execution_support" }, "members/runs");
    assert.equal(individual.status, 200);
    const row = (await individual.json()).items.find((item: { ref: string }) => item.ref === target.id);
    assert.deepEqual([row.state, row.acceptance], [expectedState, acceptance]);
  }
});

it("measures valid observed intervals, deduplicates managed calls and exposes only normalized results", async t => {
  const { db, send, project } = await analytics(t);
  const f = await project(["assign-work", "implement", "accept"], "done", ["before-accept"]);
  const { projectId, boardItemId, userId, versionId, key } = f;
  const run = await db.pipelineRun.create({ data: {
    boardItemId, versionId, node: "accept", entryId: "current-accept", createdAt: at(-10), enteredAt: at(90), closedAt: at(130),
  } });
  const secret = "private-metrics-label";
  const work = await db.pipelineWorkRun.create({ data: {
    id: run.id, projectId, versionId, node: "assign-work", entryId: "current-assignment",
    inputKey: secret, createdAt: at(-10), closedAt: at(130),
  } });
  await db.pipelineStageObservation.createMany({ data: [
    { itemRunId: run.id, entryId: "approval-one", stage: "acceptance", gate: true, startedAt: at(-1 / 12), endedAt: at(1 / 12), outcome: "approved" },
    { itemRunId: run.id, entryId: "approval-two", stage: "acceptance", gate: true, startedAt: at(30), endedAt: at(30.5), outcome: "approved" },
    { itemRunId: run.id, entryId: "approval-open", stage: "acceptance", gate: true, startedAt: at(35), outcome: "open" },
    { itemRunId: run.id, entryId: "approval-stopped", stage: "acceptance", gate: true, startedAt: at(40), endedAt: at(45), outcome: "interrupted" },
    { itemRunId: run.id, entryId: "processing-one", stage: "implementation", gate: false, startedAt: at(-5), endedAt: at(1), outcome: "advanced" },
    { itemRunId: run.id, entryId: "processing-clock-regression", stage: "implementation", gate: false, startedAt: at(5), endedAt: at(4), outcome: "interrupted" },
    { workRunId: work.id, entryId: "processing-work", stage: "assignment", gate: false, startedAt: at(1), endedAt: at(2), outcome: "closed" },
  ] });
  await db.transitionEvent.createMany({ data: [
    { boardItemId, actor: "agent", note: "plan", at: at(-3) },
    { boardItemId, actor: "agent", note: "plan", at: at(20) },
    { boardItemId, actor: "agent", note: "plan", at: at(30) },
    { boardItemId, actor: "human", actorId: userId, channel: "web", from: "planning", to: "in_review", at: at(21) },
    { boardItemId, actor: "human", actorId: userId, channel: "session", from: "done", to: "done", note: "gate:before-accept", at: at(22) },
    { boardItemId, actor: "human", actorId: secret, channel: "web", from: "planning", to: "in_review", at: at(23) },
    { boardItemId, actor: "agent", actorId: userId, channel: "web", from: "planning", to: "in_review", at: at(24) },
  ] });
  const failing = await db.agentRun.create({ data: {
    projectId, pipelineRunId: run.id, pipelineEntryId: "processing-one", agent: secret, key, tokenId: secret,
    stepId: "verify", openedAt: at(1), closedAt: at(4), refused: 3,
  } });
  const blocked = await db.agentRun.create({ data: {
    projectId, pipelineRunId: run.id, pipelineEntryId: "earlier-qa", agent: "qa-verifier", key, tokenId: secret,
    stepId: "verify", openedAt: at(2), closedAt: at(4),
  } });
  await db.agentRunStep.createMany({ data: [
    { runId: failing.id, stepId: "verify", outcome: "ok", accepted: true, at: at(2), note: secret },
    { runId: failing.id, stepId: "verify", outcome: "failed", accepted: true, at: at(3), note: secret },
    { runId: failing.id, stepId: "verify", outcome: "blocked", accepted: false, at: at(3.5), note: secret },
    { runId: failing.id, stepId: "verify", outcome: "blocked", accepted: true, at: at(5), note: secret },
    { runId: blocked.id, stepId: "verify", outcome: "blocked", accepted: null, at: at(3), note: secret },
  ] });
  function attempt(entryId: string, offset: number, state: string, requestedModel: string | null, observedModel: string | null) {
    return { id: randomUUID(), requestId: randomUUID(), projectId, tokenId: secret, proofHash: secret,
      session: secret, host: secret, ownerClient: "codex", ownerMode: "foreground", runKind: "item", runId: run.id, entryId,
      slot: "implement", itemKey: key, actor: "main-loop", round: "1", client: "codex",
      requestedModel, observedModel, state, createdAt: at(offset), expiresAt: at(offset + 15), endedAt: at(offset + 1) };
  }
  const once = attempt("same-id", 9, "done", "gpt-6.2-sol", "gpt-6.3-astra");
  const attempts = [
    once, { ...once, id: randomUUID() },
    { ...attempt("additional-attempt", 10, "retry", "claude-opus-4-6", null), client: "claude" },
    { ...attempt("additional-attempt", 4400, "done", "claude-opus-4-6", "opus"), client: "claude" },
    { ...attempt("requires-reconciliation", 20, "uncertain", "gpt-6.2-" + secret, null), actor: secret },
    attempt("retry-only", 25, "retry", null, null),
    attempt("earlier-group", -5, "failed", "gpt-4o", null),
    attempt("earlier-group", 30, "done", "gpt-4o", "claude-3-7-sonnet-20250219"),
    { ...attempt("same-id", 40, "done", "gpt-6.4-terra", "gpt-6.4-luna"), runKind: "work" },
    { ...attempt("failed-group", 50, "failed", "claude-sonnet-4-5", null), actor: "plan-verifier", round: "2" },
  ];
  assert.equal((await db.modelAttempt.createMany({ data: attempts, skipDuplicates: true })).count, 9);

  const response = await send();
  assert.equal(response.status, 200);
  const raw = await response.text();
  for (const forbidden of [secret, run.id, once.id, "gpt-6.2-sol", "gpt-6.4-luna", "claude-opus-4-6", "processing-one"])
    assert(!raw.includes(forbidden));
  const { state, data } = JSON.parse(raw);
  assert.equal(state, "ready");
  assert.deepEqual(data.interventions, { web: 1, session: 1, planRevisions: 2 });
  assert.deepEqual(data.outcomes, [
    { stage: "implementation", total: 1, failed: 1, blocked: 0, refused: 1 },
    { stage: "qa", total: 1, failed: 0, blocked: 1, refused: 0 },
  ]);
  assert.deepEqual(data.timing, { since: at(-5).toISOString(), rows: [
    { stage: "acceptance", kind: "approval", duration: { count: 2, meanMs: 20000, medianMs: 20000, p95Ms: 29000 } },
    { stage: "assignment", kind: "processing", duration: { count: 1, meanMs: 60000, medianMs: 60000, p95Ms: 60000 } },
    { stage: "implementation", kind: "processing", duration: { count: 1, meanMs: 360000, medianMs: 360000, p95Ms: 360000 } },
  ] });
  assert.deepEqual(data.attempts, { groups: 4, firstSuccess: 2, retried: 1, retries: 1, unresolved: 2 });
  for (const dimension of ["role", "client", "requested", "observed"]) {
    const rows = data.breakdown.filter((row: { dimension: string }) => row.dimension === dimension);
    const totals = rows.reduce((sum: number[], row: { total: number; success: number; failed: number; unknown: number }) =>
      [sum[0] + row.total, sum[1] + row.success, sum[2] + row.failed, sum[3] + row.unknown], [0, 0, 0, 0]);
    assert.deepEqual(totals, [7, 3, 1, 3]);
  }
  const labels = (dimension: string) => data.breakdown.filter((row: { dimension: string }) => row.dimension === dimension)
    .map((row: { label: string }) => row.label);
  assert.deepEqual(labels("role"), ["main-loop", "other", "plan-verifier"]);
  assert.deepEqual(labels("requested"), ["claude", "gpt", "other", "unknown"]);
  assert.deepEqual(labels("observed"), ["claude", "gpt", "unknown"]);
  const uncertain = data.breakdown.find((row: { dimension: string; label: string }) => row.dimension === "requested" && row.label === "other");
  assert.deepEqual([uncertain.total, uncertain.success, uncertain.failed, uncertain.unknown, uncertain.duration.count], [1, 0, 0, 1, 1]);
});

it("adds issue counts only for an explicit signed request and exactly classifies each eligible attempt", async t => {
  const { db, send, project, permit } = await analytics(t);
  const { boardItemId, projectId, versionId } = await project(["implement"]);
  const run = await db.pipelineRun.create({ data: {
    boardItemId, versionId, node: "implement", entryId: "fixture-issues", createdAt: at(-10), enteredAt: at(-9), closedAt: at(-8),
  } });
  const privateValue = "private-model-session-detail";
  const installation = "The selected client or its Stagekeeper installation is unavailable.";
  const model = "The selected model is unavailable or its identity could not be confirmed.";
  const permission = "The role could not execute with its permitted tools.";
  const completion = "Role completion could not be confirmed. Settle the local session before retrying.";
  const stopped = "The selected role stopped before completing the step.";
  function attempt(entryId: string, state: string, reason: string | null, started: number) {
    return {
      id: randomUUID(), requestId: randomUUID(), projectId, tokenId: privateValue, proofHash: privateValue,
      session: privateValue, host: privateValue, ownerClient: "codex", ownerMode: "foreground",
      runKind: "item", runId: run.id, entryId, slot: "implement", actor: "main-loop", round: "1", client: "codex",
      state, reason, createdAt: at(started), endedAt: at(started + 12), expiresAt: at(started + 60),
    };
  }
  const duplicate = attempt("fixture-installation", "failed", installation, 0);
  const attempts = [
    duplicate, { ...duplicate, id: randomUUID() },
    attempt("fixture-model", "failed", model, 1),
    attempt("fixture-permission", "uncertain", permission, 2),
    { ...attempt("fixture-completion", "uncertain", completion, 3), endedAt: null },
    attempt("fixture-retry", "retry", stopped, 4),
    attempt("fixture-other", "failed", privateValue, 5),
    attempt("fixture-missing", "uncertain", null, 6),
    attempt("fixture-near-match", "failed", model + " ", 7),
    attempt("fixture-model", "failed", model, 8),
    attempt("fixture-final", "done", model, 9),
    { ...attempt("fixture-running", "running", model, 10), endedAt: null },
    attempt("fixture-paused", "paused", permission, 11),
    attempt("fixture-at-end", "failed", installation, 3 * 1440),
    attempt("fixture-before-start", "failed", installation, -1),
  ];
  assert.equal((await db.modelAttempt.createMany({ data: attempts, skipDuplicates: true })).count, attempts.length - 1);
  const extendedInput = { ...period, withDiagnostics: true };
  await permit(diagnostics);
  await denied(await send(extendedInput), 403);
  await permit(["pipelines.metrics"]);
  await denied(await send({ ...period, withDiagnostics: false }), 400);
  await denied(await send({ ...period, withDiagnostics: "true" }), 400);

  const oldResponse = await send();
  assert.equal(oldResponse.status, 200);
  const old = await oldResponse.json();
  assert.equal("issues" in old.data, false);
  const response = await send(extendedInput);
  assert.equal(response.status, 200);
  const raw = await response.text();
  for (const value of [privateValue, installation, model, permission, completion, stopped, duplicate.id, run.id])
    assert(!raw.includes(value));
  const result = JSON.parse(raw);
  assert.equal(result.state, "ready");
  const { issues, ...base } = result.data;
  assert.deepEqual(Object.keys(base).sort(), Object.keys(old.data).sort());
  for (const key of ["started", "ended", "attempts", "breakdown"]) assert.deepEqual(base[key], old.data[key]);
  assert.deepEqual(issues, [
    { code: "completion", count: 1 }, { code: "installation", count: 1 }, { code: "model", count: 2 },
    { code: "other", count: 3 }, { code: "permission", count: 1 }, { code: "stopped", count: 1 },
  ]);
  const empty = await send({ from: "2019-06-03", until: "2019-06-04", withDiagnostics: true });
  assert.equal(empty.status, 200);
  assert.deepEqual((await empty.json()).data.issues, []);
  process.env.ADMIN_REALM = "preview";
  process.env.ADMIN_SERVICE_ORIGIN = "https://fixture.example";
  const withheld = await send(extendedInput);
  assert.equal(withheld.status, 200);
  const withheldBody = await withheld.json();
  assert.deepEqual([withheldBody.state, withheldBody.data], ["withheld", null]);
});
