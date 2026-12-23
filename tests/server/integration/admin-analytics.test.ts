import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { PipelineRun, Prisma } from "../../../src/generated/prisma/client";
import { serveAdmin } from "../../../src/server/admin/handler";
import { usageAnalyticsIn } from "../../../src/server/admin/usage-analytics";
import { connections, seedPipelineVersion } from "./support";

const iso = (time: string) => new Date(time);
const secondsAfter = (time: Date, seconds: number) => new Date(time.getTime() + seconds * 1000);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const permissions = ["analytics.read"];
const activationPeriod = { from: "2026-12-01", until: "2026-12-12" };

async function analytics(t: TestContext) {
  const pool = connections(1);
  const [db] = pool.all;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const operatorId = randomInt(700_000_000, 800_000_000);
  const session = randomBytes(32).toString("base64url");
  const requestIds: string[] = [];
  const userIds: string[] = [];
  const anonymousRows: Prisma.UsageDailyWhereInput[] = [];
  const saved = process.env;
  process.env = {
    ...saved, VERCEL_ENV: undefined, ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: "http://127.0.0.1:54738",
    ADMIN_VERIFY_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
  };
  t.after(async () => {
    process.env = saved;
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: requestIds } } });
      await db.adminNonce.deleteMany({ where: { id: { in: requestIds } } });
      await db.adminOperator.deleteMany({ where: { githubId: operatorId } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
      await db.usageDaily.deleteMany({ where: { OR: anonymousRows } });
    } finally {
      await pool.disconnect();
    }
  });
  const now = new Date();
  await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions } });
  await db.adminSession.create({
    data: { digest: hash(session), operatorId, verified: true, touchedAt: now, expiresAt: secondsAfter(now, 300) },
  });

  function request(input: unknown, operation = "metrics/analytics", token = session) {
    const path = "/api/admin/v1/" + operation;
    const origin = process.env.ADMIN_SERVICE_ORIGIN!;
    const time = String(Date.now());
    const nonce = randomUUID();
    const body = JSON.stringify(input);
    requestIds.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", process.env.ADMIN_REALM, origin, "POST", path, time, nonce, hash(token), hash(body),
    ].join("\n")), privateKey).toString("base64url");
    return new Request(origin + path, { method: "POST", body, headers: {
      host: new URL(origin).host, "x-admin-time": time, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": token,
    } });
  }

  async function read(period: typeof activationPeriod, asOf: Date) {
    const result = await db.$transaction(tx => usageAnalyticsIn(tx, period, permissions, asOf), { isolationLevel: "RepeatableRead" });
    assert.equal(result.status, 200);
    assert(result.data?.data);
    return { ...result.data, data: result.data.data };
  }

  async function account(joinedAt: Date, githubId = -randomInt(1, 2_000_000_000)) {
    const user = await db.user.create({ data: { createdAt: joinedAt, githubId, login: randomUUID() } });
    userIds.push(user.id);
    return user;
  }

  async function project(userId: string, registeredAt: Date) {
    const text = randomUUID();
    const project = await db.project.create({ data: {
      slug: text, name: text, repo: text, repoOwner: text, branch: text, ownerUserId: userId, createdAt: registeredAt,
    } });
    const backlog = await db.backlogItem.create({ data: {
      projectId: project.id, key: "FIXTURE-1", title: text, area: "test", source: text, addedBy: "work-discoverer",
      createdAt: registeredAt,
    } });
    const board = await db.boardItem.create({ data: {
      projectId: project.id, backlogItemId: backlog.id, agent: "dev", status: "proposed", reason: text, results: [],
      proposedOn: registeredAt,
    } });
    const version = await seedPipelineVersion(db, {
      projectId: project.id, version: 1, nodes: ["implement", "accept"], gates: ["before-accept"], format: "slots-v1", createdBy: userId,
    });
    return { userId, projectId: project.id, boardItemId: board.id, versionId: version.id, key: backlog.key, privateText: text };
  }

  async function anonymous(data: Prisma.UsageDailyCreateInput) {
    await db.usageDaily.create({ data });
    const { day, name, screen, detail } = data;
    anonymousRows.push({ day, name, screen, detail });
  }

  return { db, operatorId, request, read, account, project, anonymous, send: (request: Request) => serveAdmin(request, db) };
}

type AnalyticsFixture = Awaited<ReturnType<typeof analytics>>;
type ProjectFixture = Awaited<ReturnType<AnalyticsFixture["project"]>>;

async function startItem(
  db: AnalyticsFixture["db"], fixture: ProjectFixture, at: Date,
  input: Partial<Pick<Prisma.PipelineRunUncheckedCreateInput, "id" | "startedBy" | "closedAt" | "sourceWorkRunId" | "modelOwnerClient">> = {},
) {
  return db.pipelineRun.create({ data: {
    boardItemId: fixture.boardItemId, versionId: fixture.versionId, createdAt: at, enteredAt: at, entryId: randomUUID(), node: "accept", ...input,
  } });
}

async function assignment(db: AnalyticsFixture["db"], fixture: ProjectFixture, at: Date, assignedBoardItemId?: string) {
  return db.pipelineWorkRun.create({ data: {
    projectId: fixture.projectId, versionId: fixture.versionId, node: "assign-work", entryId: randomUUID(),
    inputKey: fixture.privateText, createdAt: at, closedAt: secondsAfter(at, 60), assignedBoardItemId,
  } });
}

async function completion(db: AnalyticsFixture["db"], fixture: ProjectFixture, id: string, at: Date) {
  return db.transitionEvent.create({ data: {
    boardItemId: fixture.boardItemId, actor: "pipeline", actorId: id, note: "pipeline-completed:" + id, at,
  } });
}

async function report(db: AnalyticsFixture["db"], fixture: ProjectFixture, run: Pick<PipelineRun, "id" | "entryId">, at: Date) {
  const agent = await db.agentRun.create({ data: {
    projectId: fixture.projectId, pipelineRunId: run.id, pipelineEntryId: run.entryId, agent: "main-loop", key: fixture.key, tokenId: fixture.privateText,
    stepId: "accept", openedAt: secondsAfter(at, -0.5), closedAt: at,
  } });
  return db.report.create({ data: {
    boardItemId: fixture.boardItemId, agentRunId: agent.id, actor: "main-loop", isAcceptance: true,
    path: fixture.privateText, commit: fixture.privateText, at,
  } });
}

async function received(db: AnalyticsFixture["db"], requestedBy: string, tokenUserId: string, at: Date) {
  const token = await db.userToken.create({ data: { userId: tokenUserId, hash: randomUUID(), label: randomUUID(), createdAt: at } });
  await db.deviceConnectRequest.create({ data: {
    userId: requestedBy, tokenId: token.id, state: "received", code: randomUUID(), secretHash: randomUUID(),
    deviceName: randomUUID(), deviceOs: "macos", clientKey: randomUUID(), createdAt: secondsAfter(at, -1), decidedAt: at, expiresAt: secondsAfter(at, 600),
  } });
}

it("limits signed analytics requests to the analysis role and an isolated database", async t => {
  const { db, operatorId, request, send } = await analytics(t);
  const input = { from: "2014-02-01", until: "2014-02-02" };
  const unauthenticated = request(input);
  unauthenticated.headers.delete("x-admin-proof");
  assert.equal((await send(unauthenticated)).status, 403);
  assert.equal((await send(request(input, "metrics/analytics", ""))).status, 401);
  assert.equal((await send(request({}, "members/search"))).status, 403);
  assert.equal((await send(request(input, "metrics/pipelines"))).status, 403);
  for (const invalid of [
    { ...input, memberRef: "fixture" }, { ...input, role: "analytics.read" }, { ...input, asOf: "2014-03-01T00:00:00Z" },
    { from: "2014-02-30", until: "2014-03-01" }, { from: "2014-02-01", until: "2014-05-03" },
  ]) {
    const response = await send(request(invalid));
    assert.equal(response.status, 400);
    assert.equal(await response.text(), "");
  }

  const signed = request(input);
  const replay = signed.clone();
  const requestId = signed.headers.get("x-admin-nonce")!;
  const response = await send(signed);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const payload = await response.json();
  assert.equal(payload.state, "empty");
  assert.equal(payload.timezone, "Asia/Seoul");
  assert.equal(payload.version, 1);
  assert.equal(new Date(payload.asOf).toISOString(), payload.asOf);
  assert.equal((await send(replay)).status, 403);
  assert.deepEqual(await db.adminAccessLog.findUniqueOrThrow({
    where: { requestId }, select: { action: true, operatorId: true, status: true, subject: true, reason: true },
  }), { action: "metrics/analytics", operatorId, status: 200, subject: null, reason: null });

  const database = process.env.DATABASE_URL!;
  process.env.DATABASE_URL = database.replace(/stagekeeper_test_[^/?]+/, "stagekeeper_test_wrong_analytics");
  const wrongDatabase = await send(request(input));
  assert.equal(wrongDatabase.status, 200);
  const withheld = await wrongDatabase.json();
  assert.deepEqual(withheld, { ...input, version: 1, timezone: "Asia/Seoul", asOf: withheld.asOf, state: "withheld", data: null });
  process.env.DATABASE_URL = database;
  process.env.ADMIN_REALM = "preview";
  process.env.ADMIN_SERVICE_ORIGIN = "https://fixture.example";
  assert.equal((await (await send(request(input))).json()).state, "withheld");
  process.env.ADMIN_REALM = "local";
  process.env.ADMIN_SERVICE_ORIGIN = "http://127.0.0.1:54738";
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = "17,no";
  assert.equal((await send(request(input))).status, 503);
  await db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions: ["members.list", "pipelines.metrics"] } });
  assert.equal((await send(request(input))).status, 403);
  await db.adminOperator.update({ where: { githubId: operatorId }, data: { active: false, permissions } });
  assert.equal((await send(request(input))).status, 401);
});

it("uses the A–M activation fixture, both setup orders and same-run completion evidence", async t => {
  const { db, operatorId, read, account, project } = await analytics(t);
  const asOf = iso("2026-12-12T00:00:00Z");
  const exclusion = randomInt(600_000_000, 700_000_000);
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = String(exclusion);
  const example = [
    ["A", "2026-12-01T00:00:00Z", [0, 7200]],
    ["B", "2026-12-02T00:00:00Z", [604799]],
    ["C", "2026-12-03T00:00:00Z", [86400]],
    ["D", "2026-12-04T00:00:00Z", [120]],
    ["E", "2026-12-04T00:00:00Z", [604800]],
    ["F", "2026-12-04T00:00:00Z", [605000]],
    ["G", "2026-12-04T00:00:00Z", []],
    ["H", "2026-12-05T00:00:00Z", []],
    ["I", "2026-12-05T00:00:01Z", [600]],
    ["J", "2026-12-11T00:00:00Z", []],
    ["K", "2026-12-01T00:00:00Z", [42]],
    ["L", "2026-12-11T15:00:00Z", [300]],
    ["M", "2026-11-30T14:59:59Z", [600]],
  ] as const;

  const registrationOffsets = { B: 5, C: 86401, D: 604800 };
  const users: string[] = [];
  const privateValues: string[] = [];
  for (const [name, date, offsets] of example) {
    const joinedAt = iso(date);
    const user = await account(joinedAt, name === "K" ? exclusion : undefined);
    users.push(user.id);
    privateValues.push(user.id, user.login);
    if (offsets.length === 0 && name !== "G") continue;
    const registeredAfter = name === "B" || name === "C" || name === "D" ? registrationOffsets[name] : 0;
    const f = await project(user.id, secondsAfter(joinedAt, registeredAfter));
    privateValues.push(f.projectId, f.boardItemId, f.privateText);
    if (name === "G") await assignment(db, f, secondsAfter(joinedAt, 60));
    for (const offset of offsets) {
      const at = secondsAfter(joinedAt, offset);
      if (name === "A" && offset === 0) {
        const first = await startItem(db, f, at, {
          id: "a-" + randomUUID(), startedBy: user.id, closedAt: secondsAfter(at, 50), modelOwnerClient: "claude",
        });
        const tie = await startItem(db, f, at, { id: "z-" + randomUUID(), modelOwnerClient: "codex" });
        await db.usageRunPlan.createMany({ data: [
          { runId: first.id, plan: "pro", at }, { runId: tie.id, plan: "max", at },
        ] });
        await report(db, f, first, secondsAfter(at, 30));
        await report(db, f, first, secondsAfter(at, 31));
        await completion(db, f, first.id, secondsAfter(at, 40));
        await completion(db, f, first.id, secondsAfter(at, 50));
        await received(db, user.id, user.id, secondsAfter(at, 10));
        await db.usageAccountDay.create({ data: { userId: user.id, kind: "connected", day: iso("2026-12-01"), at: secondsAfter(at, 15) } });
      } else if (name === "B") {
        const run = await startItem(db, f, at, {
          startedBy: user.id, closedAt: secondsAfter(at, 1),
        });
        await completion(db, f, run.id, secondsAfter(at, 1));
        await db.subscription.create({ data: { userId: user.id, plan: "max" } });
        await db.usagePlanChange.create({ data: { userId: user.id, plan: "pro", source: "manual", at: joinedAt } });
        await received(db, user.id, user.id, secondsAfter(joinedAt, 4));
        await db.usageAccountDay.create({ data: { userId: user.id, kind: "connected", day: iso("2026-12-02"), at: secondsAfter(joinedAt, 3) } });
      } else if (name === "C") {
        const work = await assignment(db, f, secondsAfter(at, -60), f.boardItemId);
        await startItem(db, f, at, { sourceWorkRunId: work.id });
        await received(db, user.id, users[0], secondsAfter(joinedAt, 2));
        await received(db, user.id, user.id, secondsAfter(joinedAt, registrationOffsets.C));
      } else if (name === "D") {
        const run = await startItem(db, f, at, { startedBy: user.id, closedAt: secondsAfter(at, 10), modelOwnerClient: "codex" });
        await db.usageRunPlan.create({ data: { runId: run.id, plan: "free", at } });
        await completion(db, f, run.id, secondsAfter(at, 5));
        const other = await startItem(db, f, secondsAfter(at, 80));
        await report(db, f, other, secondsAfter(at, 120));
        await received(db, user.id, user.id, joinedAt);
      } else {
        await startItem(db, f, at, { startedBy: user.id });
      }
    }
  }
  const operatorAccount = await account(iso("2026-12-01T00:00:00Z"), operatorId);
  const operatorProject = await project(operatorAccount.id, operatorAccount.createdAt);
  await startItem(db, operatorProject, operatorAccount.createdAt, { startedBy: operatorAccount.id });

  const result = await read(activationPeriod, asOf);
  assert.equal(result.state, "ready");
  assert.equal(result.data.population, "retained_accounts");
  assert.deepEqual(result.data.activation, { eligible: 8, activated: 4, observing: 2, rate: 0.5 });
  assert.deepEqual(result.data.journey, {
    connected: 4, registered: 6, both: 3, deviceFirst: 1, projectFirst: 1, sameTime: 1,
    registeredThenActivated: 2, completed: 2, accepted: 1,
    medianMs: { connected: 6500, registered: 0, activated: 43260000, completed: 82500, accepted: 30000 },
  });
  assert.deepEqual(result.data.segments, [
    { dimension: "client", label: "claude", activated: 1, completed: 1, accepted: 1 },
    { dimension: "client", label: "codex", activated: 1, completed: 1, accepted: 0 },
    { dimension: "client", label: "unknown", activated: 2, completed: 0, accepted: 0 },
    { dimension: "plan", label: "free", activated: 1, completed: 1, accepted: 0 },
    { dimension: "plan", label: "pro", activated: 1, completed: 1, accepted: 1 },
    { dimension: "plan", label: "unknown", activated: 2, completed: 0, accepted: 0 },
  ]);
  assert.deepEqual(result.data.coverage, { firstConnectionDay: "2026-12-01", firstEditDay: null, firstPlanDay: "2026-12-01" });
  assert.equal(result.data.daily.find(day => day.day === "2026-12-04")?.automatic, 1);
  for (const value of privateValues) assert(!JSON.stringify(result).includes(value));

  await db.user.delete({ where: { id: users[0] } });
  const afterDelete = await read(activationPeriod, asOf);
  assert.deepEqual(afterDelete.data.activation, { eligible: 7, activated: 3, observing: 2, rate: 3 / 7 });
  assert.equal(afterDelete.data.journey.registeredThenActivated, 1);
  assert.equal(afterDelete.data.journey.completed, 1);
  assert.equal(afterDelete.data.journey.accepted, 0);
  assert.deepEqual(afterDelete.data.coverage, { firstConnectionDay: "2026-12-02", firstEditDay: null, firstPlanDay: "2026-12-02" });
});

it("counts a device connection after its expired connect request was deleted, but no other token", async t => {
  const { db, read, account } = await analytics(t);
  const joinedAt = iso("2026-12-02T00:00:00Z");
  const token = (userId: string, fields: { deviceOs?: string; usageTrackingStartedAt?: Date; parentTokenId?: string }) => db.userToken.create({ data: {
    userId, hash: randomUUID(), label: randomUUID(), createdAt: secondsAfter(joinedAt, 60), ...fields } });
  const device = await account(joinedAt);
  const parent = await token(device.id, { deviceOs: "macos", usageTrackingStartedAt: joinedAt });
  const legacy = await account(joinedAt);
  await token(legacy.id, {});
  const runnerOnly = await account(joinedAt);
  await token(runnerOnly.id, { parentTokenId: parent.id, usageTrackingStartedAt: joinedAt });

  const { data } = await read(activationPeriod, iso("2026-12-12T00:00:00Z"));

  assert.equal(data.activation.eligible, 3);
  assert.equal(data.journey.connected, 1);
  assert.equal(data.journey.medianMs.connected, 60_000);
});

it("deduplicates direct activity and measures D1, D7 and D30 after local midnight", async t => {
  const { db, read, account, project } = await analytics(t);
  const sunday = await account(iso("2025-02-02T14:59:59Z"));
  const monday = await account(iso("2025-02-02T15:00:00Z"));
  const first = await project(sunday.id, sunday.createdAt);
  const second = await project(monday.id, monday.createdAt);
  const d1 = iso("2025-02-02T15:00:01Z");
  const d7 = iso("2025-02-08T15:00:00Z");
  const lateSignupDay = iso("2025-03-04T15:00:00Z");
  const justBeforeMidnight = iso("2025-03-05T14:59:59Z");
  const midnight = iso("2025-03-05T15:00:00Z");

  await startItem(db, first, d1, { startedBy: sunday.id });
  await db.backlogItem.createMany({ data: [
    { projectId: first.projectId, key: "OWNER-1", title: "Owner added", area: "test", source: "test", createdAt: d1, addedBy: "owner" },
    { projectId: first.projectId, key: "AGENT-1", title: "Agent added", area: "test", source: "test", createdAt: d1, addedBy: "work-discoverer" },
  ] });
  const edit = { userId: sunday.id, day: iso("2025-02-03"), kind: "backlog_edit", at: d1 };
  await db.usageAccountDay.createMany({ data: [
    edit, edit, { ...edit, day: iso("2025-03-04"), at: iso("2025-03-03T15:00:00Z") },
  ], skipDuplicates: true });

  const web = { boardItemId: first.boardItemId, actor: "human", actorId: sunday.id, channel: "web", at: d1 };
  const session = { ...web, boardItemId: second.boardItemId, actorId: monday.id, channel: "session" };
  const planning = { from: "proposed", to: "planning" };
  const implementation = { from: "in_review", to: "implementing" };
  await db.transitionEvent.createMany({ data: [
    { ...web, ...planning },
    { ...web, from: "in_review", to: "in_review", note: "gate:before-verify" },
    { ...web, channel: "session", ...implementation },
    { ...web, ...planning, actorId: monday.id },
    { ...web, ...planning, actor: "agent" },
    { ...web, ...planning, channel: "background" },
    { ...web, from: "proposed", to: "proposed", note: "gate:invalid" },
    { ...web, from: "proposed", to: "proposed", note: "gate:before-" },
    { ...web, from: "planning", to: "in_review" },
    { ...web, from: "done", to: "done", note: "acceptance-retry" },
    { ...web, from: "proposed", to: "proposed", note: "pipeline-started:fixture" },
    { ...web, ...planning, at: iso("2025-02-05T15:00:00Z") },
    { ...session, ...implementation, at: iso("2025-02-03T15:00:00Z") },
    { ...session, ...implementation, channel: "web", at: iso("2025-02-09T15:00:00Z") },
    { ...session, ...implementation, channel: "web", at: lateSignupDay },
    { ...session, ...implementation, channel: "web", at: secondsAfter(justBeforeMidnight, 0.1) },
  ] });
  const source = await assignment(db, first, secondsAfter(d7, -60), first.boardItemId);
  const unassigned = await assignment(db, first, secondsAfter(d7, -60), second.boardItemId);
  await startItem(db, first, d7, { sourceWorkRunId: source.id });
  await startItem(db, first, d7, { sourceWorkRunId: unassigned.id });
  await db.agentRun.create({ data: {
    projectId: first.projectId, agent: "dev", key: first.key, tokenId: first.privateText, stepId: "implement", openedAt: d7,
  } });

  const period = { from: "2025-02-02", until: "2025-03-06" };
  const before = await read(period, justBeforeMidnight);
  assert.deepEqual(before.data.active, { through: "2025-03-04", dau: 1, wau: 1, mau: 2 });
  const daily = (day: string) => before.data.daily.find(row => row.day === day);
  assert.equal(before.data.daily.length, 32);
  assert.deepEqual(daily("2025-02-03"), {
    day: "2025-02-03", active: 1, signups: 1, starts: 1, backlog: 2, webApprovals: 2, sessionApprovals: 1, automatic: 0, agentRuns: 0,
  });
  assert.deepEqual(daily("2025-02-09"), {
    day: "2025-02-09", active: 0, signups: 0, starts: 0, backlog: 0, webApprovals: 0, sessionApprovals: 0, automatic: 1, agentRuns: 1,
  });
  assert.equal(daily("2025-03-05")?.webApprovals, 1);
  assert.deepEqual(before.data.monthly, [
    { month: "2025-02", active: 2, signups: 2 }, { month: "2025-03", active: 2, signups: 0 },
  ]);
  assert.deepEqual(before.data.cohorts, [
    { week: "2025-01-27", joined: 1, d1: { eligible: 1, returned: 1, observing: 0 },
      d7: { eligible: 1, returned: 0, observing: 0 }, d30: { eligible: 1, returned: 1, observing: 0 } },
    { week: "2025-02-03", joined: 1, d1: { eligible: 1, returned: 0, observing: 0 },
      d7: { eligible: 1, returned: 1, observing: 0 }, d30: { eligible: 0, returned: 0, observing: 1 } },
  ]);
  const after = await read(period, midnight);
  assert.deepEqual(after.data.active, { through: "2025-03-05", dau: 1, wau: 2, mau: 2 });
  assert.equal(after.data.daily.at(-1)?.webApprovals, 2);
  assert.deepEqual(after.data.cohorts[1]?.d30, { eligible: 1, returned: 1, observing: 0 });
  assert.equal(after.data.coverage.firstEditDay, "2025-02-03");
  const cohortOnly = await read({ from: "2025-02-03", until: "2025-02-04" }, midnight);
  assert.deepEqual(cohortOnly.data.cohorts, [after.data.cohorts[1]]);
  assert.deepEqual(cohortOnly.data.monthly, [{ month: "2025-02", active: 1, signups: 1 }]);
  const empty = await read({ from: "2025-02-05", until: "2025-02-06" }, midnight);
  assert.equal(empty.state, "empty");
  assert.deepEqual(empty.data.active, { through: "2025-02-05", dau: 0, wau: 1, mau: 1 });
  assert.deepEqual(empty.data.activation, { eligible: 0, activated: 0, observing: 0, rate: null });
  const sessionOnly = await read({ from: "2025-02-04", until: "2025-02-05" }, midnight);
  assert.equal(sessionOnly.state, "ready");
  assert.equal(sessionOnly.data.daily[0].active, 0);
  assert.equal(sessionOnly.data.daily[0].sessionApprovals, 1);
});

it("returns only anonymous daily totals and the first observed day", async t => {
  const { read, anonymous } = await analytics(t);
  const viewed = { name: "page_viewed", screen: "connect", detail: "direct", count: 2, seconds: 0 };
  await anonymous({ ...viewed, day: iso("2015-01-03") });
  await anonymous({ ...viewed, day: iso("2015-01-04"), count: 3 });
  await anonymous({ ...viewed, day: iso("2015-01-05"), count: 4 });
  await anonymous({ ...viewed, day: iso("2015-01-06"), count: 100 });
  await anonymous({ day: iso("2015-01-05"), name: "visible_interval", screen: "connect", detail: "visible", count: 2, seconds: 47 });
  await anonymous({ day: iso("2015-01-04"), name: "navigation_taken", screen: "home", detail: "connect", count: 1, seconds: 0 });
  const asOf = iso("2015-01-05T00:00:00Z");
  const before = await read({ from: "2015-01-01", until: "2015-01-03" }, asOf);
  assert.equal(before.state, "empty");
  assert.deepEqual(before.data.web, { since: "2015-01-03", rows: [] });

  const current = await read({ from: "2015-01-04", until: "2015-01-06" }, asOf);
  assert.equal(current.state, "ready");
  assert.deepEqual(current.data.web, { since: "2015-01-03", rows: [
    { name: "navigation_taken", screen: "home", detail: "connect", count: 1, seconds: 0 },
    { ...viewed, count: 7 },
    { name: "visible_interval", screen: "connect", detail: "visible", count: 2, seconds: 47 },
  ] });
  assert.deepEqual(current.data.coverage, { firstConnectionDay: null, firstEditDay: null, firstPlanDay: null });
  assert(current.data.daily.every(day => day.active === 0 && day.signups === 0));
});
