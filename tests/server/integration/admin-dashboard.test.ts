import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { PrismaPg } from "@prisma/adapter-pg";
import { POST } from "../../../src/app/api/admin/v1/[...operation]/route";
import { type Prisma, PrismaClient } from "../../../src/generated/prisma/client";
import { serveAdmin } from "../../../src/server/admin/handler";
import { connections, seedPipelineVersion, testDatabaseUrl } from "./support";

const origin = "http://127.0.0.1:53136";
const action = "metrics/dashboard";
const clock = new Date("2026-12-12T00:00:00.000Z");
const range = { from: "2026-12-01", until: "2026-12-12" };
const query = { ...range, compare: "previous" };
const empty = { from: "2014-01-01", until: "2014-01-03", compare: "none" };
const analytics = ["analytics.read"];
const all = [...analytics, "pipelines.metrics", "billing.metrics", "operations.read"];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const after = (date: Date, seconds: number) => new Date(date.getTime() + seconds * 1000);
const date = (value: string) => new Date(value);

type RequestOptions = { operation?: string; token?: string; raw?: string; length?: number; method?: "GET" | "POST" };

async function fixture(t: TestContext, asOf = clock) {
  const pool = connections(1);
  const [db] = pool.all;
  const saved = process.env;
  const key = generateKeyPairSync("ed25519");
  const operatorId = randomInt(1_300_000_000, 1_400_000_000);
  const session = randomBytes(32).toString("base64url");
  const requests: string[] = [];
  const users: string[] = [];
  const buckets: Prisma.OpsBucketWhereInput[] = [];
  const incidents: string[] = [];
  let monitor = false;
  let clockReads = 0;
  const queries: string[] = [];
  process.env = {
    ...saved, ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin, DATABASE_URL: testDatabaseUrl(),
    ADMIN_VERIFY_KEY: key.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "",
  };
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  delete process.env.STAGEKEEPER_LOCAL_OPERATIONS;
  t.after(async () => {
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: requests } } });
      await db.adminNonce.deleteMany({ where: { id: { in: requests } } });
      await db.adminOperator.deleteMany({ where: { githubId: operatorId } });
      await db.user.deleteMany({ where: { id: { in: users } } });
      if (buckets.length) await db.opsBucket.deleteMany({ where: { OR: buckets } });
      if (incidents.length) await db.opsIncident.deleteMany({ where: { id: { in: incidents } } });
      if (monitor) await db.opsMonitor.delete({ where: { id: "default" } });
    } finally {
      process.env = saved;
      await pool.disconnect();
    }
  });
  const timed = db.$extends({ query: { async $queryRaw({ args, query }) {
    const sql = JSON.stringify(args);
    queries.push(sql);
    if (sql.includes("clock_timestamp")) {
      clockReads++;
      return [{ now: asOf }];
    }
    return query(args);
  } } }) as unknown as PrismaClient;
  await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions: analytics } });
  await db.adminSession.create({ data: { digest: hash(session), operatorId, verified: true, touchedAt: asOf, expiresAt: after(asOf, 600) } });

  function request(input: unknown, options: RequestOptions = {}) {
    const path = "/api/admin/v1/" + (options.operation ?? action);
    const token = options.token ?? session;
    const method = options.method ?? "POST";
    const raw = method === "GET" ? "" : options.raw ?? JSON.stringify(input);
    const now = String(Date.now());
    const nonce = randomUUID();
    requests.push(nonce);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", "local", origin, method, path, now, nonce, hash(token), hash(raw),
    ].join("\n")), key.privateKey).toString("base64url");
    const headers = new Headers({ host: new URL(origin).host, "x-admin-time": now, "x-admin-proof": proof, "x-admin-nonce": nonce });
    if (token) headers.set("x-admin-session", token);
    if (options.length !== undefined) headers.set("content-length", String(options.length));
    return new Request(origin + path, { method, body: method === "GET" ? undefined : raw, headers });
  }

  async function account(at: Date, githubId = -randomInt(1, 1_200_000_000)) {
    const user = await db.user.create({ data: { createdAt: at, githubId, login: randomUUID() } });
    users.push(user.id);
    return user;
  }

  async function project(ownerUserId: string, at: Date) {
    const label = randomUUID();
    const project = await db.project.create({ data: {
      ownerUserId, slug: label, name: label, repo: label, repoOwner: label, branch: label, createdAt: at,
    } });
    const backlog = await db.backlogItem.create({ data: {
      projectId: project.id, key: "FIXTURE-1", title: label, area: "test", source: label, addedBy: "fixture", createdAt: at,
    } });
    const board = await db.boardItem.create({ data: {
      projectId: project.id, backlogItemId: backlog.id, agent: "dev", status: "accept", reason: label,
    } });
    const version = await seedPipelineVersion(db, { projectId: project.id, version: 1, nodes: ["accept"], gates: ["before-accept"], createdBy: ownerUserId });
    return { id: project.id, ownerUserId, key: backlog.key, boardItemId: board.id, versionId: version.id, label };
  }

  async function bucket(minute: Date, area: string, outcome: string, count: number) {
    const key = { minute, area, outcome, ceilingMs: 50, pluginVersion: "none" };
    const saved = await db.opsBucket.create({ data: {
      ...key, count, elapsedMs: BigInt(count * 10), firstAt: after(minute, 1), lastAt: after(minute, 2),
    } });
    buckets.push(key);
    return saved;
  }

  async function incident(resolvedAt: Date | null) {
    const firstAt = date("2026-11-30T15:05:00Z");
    const row = await db.opsIncident.create({ data: {
      area: "connect", rule: "errors", openedWindow: firstAt, firstAt, lastAt: after(firstAt, 60), hits: BigInt(4), resolvedAt,
    } });
    incidents.push(row.id);
    return row;
  }

  async function monitorAt(through: Date, evaluatedAt: Date) {
    await db.opsMonitor.create({ data: { id: "default", through, evaluatedAt } });
    monitor = true;
  }

  const permission = (permissions: string[]) => db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions } });
  const send = (input: unknown, options?: RequestOptions) => serveAdmin(request(input, options), timed);
  return { db, timed, operatorId, permission, request, send, account, project, bucket, incident, monitorAt, queries, clockReads: () => clockReads };
}

async function closed(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await response.text(), "");
}

async function success(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return response.json();
}

it("binds the dashboard to a signed POST, current permissions and atomic audit through the route", async t => {
  const f = await fixture(t, new Date());
  const signed = f.request(empty);
  const nonce = signed.headers.get("x-admin-nonce")!;
  const unsigned = f.request(empty);
  unsigned.headers.delete("x-admin-proof");
  await closed(await POST(unsigned), 403);
  await closed(await POST(f.request(empty, { token: "" })), 401);
  await closed(await serveAdmin(f.request(empty, { method: "GET" }), f.timed), 404);
  await closed(await POST(f.request(empty, { raw: '{"fixture":"' + "가".repeat(2740) + '"}', length: 100 })), 413);
  await closed(await POST(f.request(empty, { raw: JSON.stringify(empty), length: 8193 })), 413);
  const body = await success(await POST(signed.clone()));
  assert.deepEqual(Object.keys(body).sort(), ["asOf", "compare", "comparison", "data", "from", "state", "timezone", "until", "version"]);
  assert.equal(body.state, "empty");
  assert.deepEqual(Object.keys(body.data), ["analytics"]);
  assert.equal(new Date(body.asOf).toISOString(), body.asOf);
  await closed(await POST(signed), 403);
  assert.deepEqual(await f.db.adminAccessLog.findUniqueOrThrow({ where: { requestId: nonce }, select: {
    action: true, operatorId: true, status: true, subject: true, reason: true,
  } }), { action, operatorId: f.operatorId, status: 200, subject: null, reason: null });
  for (const rights of [["members.list", "members.read", "members.billing"], ["operations.notices", "operations.settings"], all.slice(1)]) {
    await f.permission(rights);
    await closed(await f.send(empty), 403);
  }
  await f.permission(analytics);
  for (const input of [{ ...empty, role: "analytics.read" }, { ...empty, compare: "current" }, { ...empty, asOf: clock },
    { ...empty, memberRef: randomUUID() }, { ...empty, until: "2014-04-02" }, { ...empty, from: "2013-02-29" }]) {
    await closed(await f.send(input), 400);
  }
  const request = f.request(empty);
  const failedNonce = request.headers.get("x-admin-nonce")!;
  const failAudit = f.timed.$extends({ query: { adminAccessLog: { create() { throw new Error("synthetic audit failure"); } } } });
  await closed(await serveAdmin(request.clone(), failAudit as unknown as PrismaClient), 503);
  assert.equal(await f.db.adminNonce.count({ where: { id: failedNonce } }), 0);
  assert.equal(await f.db.adminAccessLog.count({ where: { requestId: failedNonce } }), 0);
  assert.equal((await f.db.adminSession.findMany({ where: { operatorId: f.operatorId }, select: { touchedAt: true } })).length, 1);
  await success(await serveAdmin(request, f.timed));
  await f.db.adminSession.deleteMany({ where: { operatorId: f.operatorId } });
  await closed(await f.send(empty), 401);
});

type DashFixture = Awaited<ReturnType<typeof fixture>>;
type DashProject = Awaited<ReturnType<DashFixture["project"]>>;

async function run(db: DashFixture["db"], project: DashProject, at: Date, extra: Partial<Prisma.PipelineRunUncheckedCreateInput> = {}) {
  return db.pipelineRun.create({ data: {
    boardItemId: project.boardItemId, versionId: project.versionId, node: "accept", entryId: randomUUID(),
    createdAt: at, enteredAt: at, startedBy: project.ownerUserId, ...extra,
  } });
}

async function connected(db: DashFixture["db"], userId: string, at: Date, options: { revokedAt?: Date; expiresAt?: Date } = {}) {
  const token = await db.userToken.create({ data: { userId, hash: randomUUID(), label: randomUUID(), createdAt: at, ...options } });
  await db.deviceConnectRequest.create({ data: {
    userId, tokenId: token.id, state: "received", code: randomUUID(), secretHash: randomUUID(),
    deviceName: randomUUID(), deviceOs: "macos", clientKey: randomUUID(), createdAt: after(at, -1), decidedAt: at, expiresAt: after(at, 600),
  } });
  return token;
}

async function completed(db: DashFixture["db"], project: DashProject, item: Awaited<ReturnType<typeof run>>, confirmation: boolean) {
  await db.transitionEvent.create({ data: { boardItemId: project.boardItemId, actor: "pipeline", actorId: item.id,
    note: "pipeline-completed:" + item.id, at: item.closedAt! } });
  if (confirmation) {
    const agent = await db.agentRun.create({ data: {
      projectId: project.id, pipelineRunId: item.id, pipelineEntryId: item.entryId, agent: "main-loop", key: project.key,
      tokenId: project.label, stepId: "accept", openedAt: item.createdAt, closedAt: item.closedAt,
    } });
    await db.report.create({ data: {
      boardItemId: project.boardItemId, agentRunId: agent.id, actor: "main-loop", isAcceptance: true,
      path: project.label, commit: project.label, at: item.closedAt!,
    } });
  }
}

it("reconciles retained activation cohorts, in-range registrations, daily counts and work evidence with v1 details", async t => {
  const f = await fixture(t);
  await f.permission([...analytics, "pipelines.metrics"]);
  const exclusion = randomInt(1_200_000_000, 1_300_000_000);
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = String(exclusion);
  const rows = [
    ["A", "2026-12-01T00:00:00Z", [0, 7200]], ["B", "2026-12-02T00:00:00Z", [604799]],
    ["C", "2026-12-03T00:00:00Z", [86400]], ["D", "2026-12-04T00:00:00Z", [120]],
    ["E", "2026-12-04T00:00:00Z", [604800]], ["F", "2026-12-04T00:00:00Z", [605000]],
    ["G", "2026-12-04T00:00:00Z", []], ["H", "2026-12-04T00:00:00Z", []],
    ["I", "2026-12-05T00:00:01Z", [600]], ["J", "2026-12-11T00:00:00Z", []],
    ["K", "2026-12-01T00:00:00Z", [42]], ["L", "2026-12-11T15:00:00Z", [300]],
    ["M", "2026-11-30T14:59:59Z", [600]],
  ] as const;
  const privateValues: string[] = [];
  const priorJoined = date("2026-11-23T00:00:00Z");
  for (let i = 0; i < 3; i++) await f.account(after(priorJoined, i));
  for (let i = 0; i < 4; i++) await f.account(after(date("2026-11-03T00:00:00Z"), i));
  const future = await f.account(after(clock, 1));
  await f.project(future.id, future.createdAt);
  const admin = await f.account(date("2026-12-01T00:00:00Z"), f.operatorId);
  await f.project(admin.id, admin.createdAt);
  let deletedOwner = "";
  for (const [label, when, offsets] of rows) {
    const owner = await f.account(date(when), label === "K" ? exclusion : undefined);
    privateValues.push(owner.id, owner.login);
    if (!offsets.length && label !== "G") continue;
    const project = await f.project(owner.id, after(owner.createdAt, label === "D" ? 604800 : label === "C" ? 86401 : 0));
    privateValues.push(project.id, project.label, project.boardItemId);
    if (label === "G") {
      await f.db.pipelineWorkRun.create({ data: {
        projectId: project.id, versionId: project.versionId, node: "before-accept", entryId: randomUUID(), inputKey: project.label, createdAt: owner.createdAt,
      } });
    }
    for (const offset of offsets) {
      const at = after(owner.createdAt, offset);
      const ends = label === "B" || label === "D" || label === "A" && offset === 0;
      const work = label === "C" ? await f.db.pipelineWorkRun.create({ data: {
        projectId: project.id, versionId: project.versionId, node: "assign-work", entryId: randomUUID(), inputKey: project.label,
        createdAt: after(at, -1), closedAt: at, assignedBoardItemId: project.boardItemId,
      } }) : null;
      const item = await run(f.db, project, at, {
        closedAt: ends ? after(at, 1) : null, ...(work && { startedBy: null, sourceWorkRunId: work.id, node: "before-accept" }),
      });
      if (label === "C" || label === "A" && offset > 0) await f.db.boardItem.update({ where: { id: project.boardItemId }, data: {
        currentRunId: item.id, status: label === "A" ? "on_hold" : "accept",
      } });
      if (label === "B" || label === "A" && offset === 0) await completed(f.db, project, item, label === "A");
    }
    if (label === "A") {
      deletedOwner = owner.id;
      const token = await connected(f.db, owner.id, after(owner.createdAt, 3));
      await f.db.userToken.createMany({ data: [
        { userId: owner.id, hash: randomUUID(), label: randomUUID(), createdAt: owner.createdAt },
        { userId: owner.id, hash: randomUUID(), label: randomUUID(), createdAt: owner.createdAt, parentTokenId: token.id },
      ] });
      await f.db.subscription.create({ data: { userId: owner.id, plan: "pro" } });
      await f.db.usageAccountDay.createMany({ data: [
        { userId: owner.id, kind: "connected", day: date("2026-12-01"), at: owner.createdAt },
        { userId: owner.id, kind: "backlog_edit", day: date("2026-12-11"), at: date("2026-12-10T15:00:00Z") },
      ] });
      await f.db.backlogItem.create({ data: { projectId: project.id, key: "OWNER-1", title: project.label,
        area: "test", source: project.label, addedBy: "owner", createdAt: date("2026-12-11T00:00:00Z") } });
    }
    if (label === "B") {
      await f.db.subscription.create({ data: { userId: owner.id, plan: "max" } });
      await connected(f.db, owner.id, after(owner.createdAt, 3), { expiresAt: clock });
    }
    if (label === "C") await f.db.usageAccountDay.create({ data: {
      userId: owner.id, kind: "connected", day: date("2026-12-03"), at: owner.createdAt,
    } });
    if (label === "D") {
      await connected(f.db, owner.id, owner.createdAt, { revokedAt: clock });
      await f.db.userToken.create({ data: { userId: owner.id, hash: randomUUID(), label: randomUUID(), createdAt: after(clock, 1) } });
    }
  }
  const start = performance.now();
  const result = await success(await f.send(query));
  t.diagnostic(`Signed dashboard, two periods and two authorized areas, ${Math.round(performance.now() - start)} ms`);
  assert.equal(f.clockReads(), 1);
  assert.equal(result.state, "ready");
  assert.equal(result.asOf, clock.toISOString());
  assert.deepEqual(result.comparison, { state: "available", from: "2026-11-20", until: "2026-12-01" });
  assert.deepEqual(Object.keys(result.data).sort(), ["analytics", "pipelines"]);
  assert.deepEqual(result.data.analytics.period, { signups: 10, registered: 8, connected: 4, registeredAccounts: 6,
    activation: { eligible: 8, activated: 4, observing: 2, rate: 0.5 } });
  assert.deepEqual(result.data.analytics.previous, { signups: 4, registered: 1, connected: 0, registeredAccounts: 1,
    activation: { eligible: 4, activated: 1, observing: 0, rate: 0.25 } });
  assert.deepEqual(result.data.analytics.current, { accounts: 19, free: 17, pro: 1, max: 1, deviceAccounts: 1, projects: 10 });
  assert.deepEqual(result.data.analytics.active, { through: "2026-12-11", dau: 3 });
  assert.deepEqual(result.data.pipelines.period, { started: 9, ended: 3, completed: 2, eligible: 2, confirmed: 1 });
  assert.deepEqual(result.data.pipelines.previous, { started: 0, ended: 0, completed: 0, eligible: 0, confirmed: 0 });
  assert.deepEqual(result.data.pipelines.current, { gate: 2, held: 1 });
  assert.deepEqual(result.data.analytics.daily[5], { day: "2026-12-06", signups: 0, registered: 0 });
  assert.deepEqual(result.data.analytics.daily.at(-1), { day: "2026-12-11", signups: 1, registered: 1 });
  assert.equal(result.data.analytics.daily.length, 11);
  assert.equal(result.data.pipelines.daily.length, 11);
  assert(!privateValues.some(value => JSON.stringify(result).includes(value)));
  assert(!f.queries.some(sql => /"BillingSnapshot"|"OpsBucket"|"TemplateRelease"|PERCENTILE_CONT|"UsageRunPlan"/.test(sql.replaceAll('\\"', '"'))));
  const detail = await success(await f.send(range, { operation: "metrics/analytics" }));
  const projects = await success(await f.send(range, { operation: "metrics/projects" }));
  const pipelines = await success(await f.send({ ...range, withDiagnostics: true, withEvidence: true }, { operation: "metrics/pipelines" }));
  assert.deepEqual(result.data.analytics.period.activation, detail.data.activation);
  assert.equal(result.data.analytics.period.connected, detail.data.journey.connected);
  assert.equal(result.data.analytics.period.registeredAccounts, detail.data.journey.registered);
  assert.equal(result.data.analytics.period.registered, projects.data.period.registered);
  assert.equal(result.data.analytics.active.dau, detail.data.active.dau);
  assert.deepEqual(result.data.pipelines.daily, pipelines.data.daily);
  assert.equal(result.data.pipelines.period.started, pipelines.data.started.item);
  assert.deepEqual(result.data.analytics.daily.map(({ day, signups, registered }: { day: string; signups: number; registered: number }) =>
    [day, signups, registered]), detail.data.daily.map((day: { signups: number }, index: number) =>
    [projects.data.daily[index].day, day.signups, projects.data.daily[index].registered]));

  const partial = await success(await f.send({ from: "2026-12-12", until: "2026-12-13", compare: "month" }));
  assert.deepEqual(partial.comparison, { state: "partial" });
  assert.equal(partial.data.analytics.previous, null);
  assert.equal(partial.data.pipelines.previous, null);
  assert.deepEqual(partial.data.analytics.period.activation, { eligible: 0, activated: 0, observing: 1, rate: null });
  assert.deepEqual(partial.data.analytics.daily, [{ day: "2026-12-12", signups: 1, registered: 1 }]);
  const noActivation = await success(await f.send({ from: "2026-11-03", until: "2026-11-04", compare: "none" }));
  assert.deepEqual(noActivation.data.analytics.period.activation, { eligible: 4, activated: 0, observing: 0, rate: 0 });
  const outside = await success(await f.send(empty));
  assert.equal(outside.state, "empty");
  assert.deepEqual(outside.data.analytics.period.activation, { eligible: 0, activated: 0, observing: 0, rate: null });
  assert.deepEqual(outside.data.analytics.current, result.data.analytics.current);
  const priorOnly = await success(await f.send({ from: "2026-11-04", until: "2026-11-05", compare: "previous" }));
  assert.equal(priorOnly.state, "empty");
  assert.equal(priorOnly.data.analytics.previous.signups, 4);
  const firstDay = await success(await f.send({ from: "0001-01-01", until: "0001-01-02", compare: "previous" }));
  assert.deepEqual(firstDay.comparison, { state: "unaligned" });
  assert.deepEqual(firstDay.data.analytics.daily, [{ day: "0001-01-01", signups: 0, registered: 0 }]);
  const maximum = await success(await f.send({ from: "2026-01-01", until: "2026-04-01", compare: "previous" }));
  assert.equal(maximum.data.analytics.daily.length, 90);
  assert.equal(maximum.data.pipelines.daily.length, 90);
  await f.db.user.delete({ where: { id: deletedOwner } });
  const deleted = await success(await f.send(query));
  assert.deepEqual(deleted.data.analytics.period.activation, { eligible: 7, activated: 3, observing: 2, rate: 3 / 7 });
  assert.deepEqual(deleted.data.analytics.previous, result.data.analytics.previous);
});

it("projects only authorized billing and operations, preserving coverage, historical observations and current totals", async t => {
  const f = await fixture(t);
  const payer = await f.account(date("2026-10-01T00:00:00Z"));
  const free = await f.account(date("2026-10-02T00:00:00Z"));
  const observedAt = after(clock, -60);
  const stale = after(clock, -36 * 3600 - 1);
  const borderline = after(clock, -36 * 3600);
  await f.db.billingSnapshot.createMany({ data: [
    { userId: payer.id, observedAt, digest: hash(randomUUID()) }, { userId: free.id, observedAt: stale, digest: hash(randomUUID()) },
  ] });
  const monthly = hash(randomUUID());
  const yearly = hash(randomUUID());
  await f.db.billingAgreement.createMany({ data: [
    { key: monthly, userId: payer.id, plan: "pro", interval: "month", amountCents: 1200,
      startedAt: payer.createdAt, periodEnd: date("2027-01-01"), status: "active", cancelAtPeriodEnd: false },
    { key: yearly, userId: payer.id, plan: "max", interval: "year", amountCents: 1000,
      startedAt: payer.createdAt, periodEnd: date("2027-01-01"), status: "active", cancelAtPeriodEnd: false },
  ] });
  await f.db.billingMovement.createMany({ data: [
    { agreementKey: monthly, at: date("2026-11-02"), plan: "pro", interval: "month", kind: "paid", amountCents: 1200 },
    { agreementKey: monthly, at: date("2026-12-01"), plan: "pro", interval: "month", kind: "paid", amountCents: 500 },
    { agreementKey: monthly, at: date("2026-12-02"), plan: "pro", interval: "month", kind: "refunded", amountCents: 700 },
    { agreementKey: monthly, at: date("2026-12-05"), plan: "pro", interval: "month", kind: "failed", amountCents: 0 },
    { agreementKey: yearly, at: date("2026-11-03"), plan: "max", interval: "year", kind: "paid", amountCents: 1000 },
  ].map(movement => ({ ...movement, key: hash(randomUUID()), orderKey: hash(randomUUID()), taxCents: 0 })) });
  await f.permission([...analytics, "billing.metrics"]);
  const initial = await success(await f.send(query));
  assert.equal(initial.state, "empty");
  assert.deepEqual(initial.data.billing, { state: "withheld", coverage: {
    accounts: 2, covered: 2, stale: 1, oldestAt: stale.toISOString(), latestAt: observedAt.toISOString(),
  }, data: null });
  assert.deepEqual(Object.keys(initial.data).sort(), ["analytics", "billing"]);
  assert(!f.queries.some(sql => sql.includes("OpsBucket")));

  await f.db.billingSnapshot.update({ where: { userId: free.id }, data: { observedAt: borderline } });
  const old = await f.bucket(date("2026-11-25T00:00:00Z"), "connect", "ok", 5);
  await f.bucket(date("2026-12-01T00:00:00Z"), "connect", "server_error", 2);
  await f.bucket(date("2026-12-02T00:00:00Z"), "mcp", "exception", 3);
  await f.bucket(date("2026-12-03T00:00:00Z"), "projects", "denied", 4);
  const last = await f.bucket(date("2026-12-11T23:59:00Z"), "mcp", "limited", 6);
  await f.bucket(clock, "connect", "server_error", 9);
  await f.incident(null);
  await f.incident(date("2026-12-03T00:00:00Z"));
  await f.monitorAt(date("2026-12-11T23:35:00Z"), date("2026-12-11T23:59:00Z"));
  const measurement = performance.now();
  await f.permission(all);
  const result = await success(await f.send(query));
  t.diagnostic(`Signed dashboard, two periods and four authorized areas, ${Math.round(performance.now() - measurement)} ms including permission change`);
  assert.equal(result.state, "ready");
  assert.deepEqual(Object.keys(result.data).sort(), ["analytics", "billing", "operations", "pipelines"]);
  assert.deepEqual(result.data.billing, { state: "ready", coverage: {
    accounts: 2, covered: 2, stale: 0, oldestAt: borderline.toISOString(), latestAt: observedAt.toISOString(),
  }, data: { currency: "USD", period: { paidCents: 500, refundedCents: 700, payments: 1, refunds: 1 },
    current: { paidAccounts: 1, arrCents: 15400 } } });
  assert.deepEqual(result.data.operations, {
    source: { enabled: false, firstAt: old.firstAt.toISOString(), lastAt: last.lastAt.toISOString() },
    period: { requests: 9, errors: 5 }, current: { openCount: 1, evaluatedAt: "2026-12-11T23:59:00.000Z", lagMinutes: 20 },
  });
  assert(!JSON.stringify(result).includes(monthly));
  const billingDetail = await success(await f.send(range, { operation: "metrics/billing" }));
  const operationsDetail = await success(await f.send(range, { operation: "metrics/operations" }));
  assert.equal(result.data.billing.state, billingDetail.state);
  assert.deepEqual(result.data.billing.coverage, billingDetail.coverage);
  assert.equal(result.data.billing.data.period.refundedCents, billingDetail.data.period.refundedCents);
  assert.equal(result.data.billing.data.current.arrCents, billingDetail.data.current.arrCents);
  assert.deepEqual(result.data.operations.source, operationsDetail.data.source);
  assert.equal(result.data.operations.period.requests, operationsDetail.data.api.requests + operationsDetail.data.mcp.requests);
  assert.equal(result.data.operations.period.errors, operationsDetail.data.api.serverError + operationsDetail.data.api.exception
    + operationsDetail.data.mcp.serverError + operationsDetail.data.mcp.exception);
  assert.equal(result.data.operations.current.openCount, operationsDetail.data.openCount);
  assert.equal(result.data.operations.current.lagMinutes, operationsDetail.data.monitor.lagMinutes);

  const partial = await success(await f.send({ from: "2026-12-12", until: "2026-12-13", compare: "previous" }));
  assert.deepEqual(partial.comparison, { state: "partial" });
  assert.deepEqual(partial.data.operations.period, { requests: 6, errors: 0 });
  const noActivity = await success(await f.send(empty));
  assert.equal(noActivity.state, "empty");
  assert.deepEqual(noActivity.data.operations.current, result.data.operations.current);
  assert.deepEqual(noActivity.data.billing.data.current, result.data.billing.data.current);
  assert.deepEqual(noActivity.data.operations.period, { requests: 0, errors: 0 });
  assert.equal(noActivity.data.billing.state, "empty");
  const failedOnly = await success(await f.send({ from: "2026-12-05", until: "2026-12-06", compare: "none" }));
  assert.equal(failedOnly.state, "ready");
  assert.equal(failedOnly.data.billing.state, "ready");
  assert.deepEqual(failedOnly.data.billing.data.period, { paidCents: 0, refundedCents: 0, payments: 0, refunds: 0 });
  process.env.STAGEKEEPER_LOCAL_OPERATIONS = "1";
  for (const mask of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const optional = all.slice(1).filter((_, index) => mask & (1 << index));
    await f.permission([...analytics, ...optional]);
    const selected = await success(await f.send(query));
    assert.deepEqual(Object.keys(selected.data), ["analytics", ...["pipelines", "billing", "operations"].filter((_, index) => mask & (1 << index))]);
    if (mask & 4) assert.deepEqual(selected.data.operations.source, { ...result.data.operations.source, enabled: true });
    assert.equal(selected.state, mask & 6 ? "ready" : "empty");
  }
  const untouched = await f.db.billingMovement.count({ where: { agreementKey: { in: [monthly, yearly] } } });
  assert.equal(untouched, 5);
  assert.equal(await f.db.opsBucket.count(), 6);
  assert.equal(await f.db.opsIncident.count(), 2);
});

it("withholds off-scope inputs and suppresses partial responses for storage and consistency failures", async t => {
  const f = await fixture(t);
  await f.permission(all);
  const unobserved = await success(await f.send(query));
  assert.deepEqual(unobserved.data.operations, {
    source: { enabled: false, firstAt: null, lastAt: null }, period: { requests: 0, errors: 0 },
    current: { openCount: 0, evaluatedAt: null, lagMinutes: null },
  });
  const url = process.env.DATABASE_URL!;
  process.env.DATABASE_URL = url + "?schema=public";
  const withheld = await success(await f.send(query));
  assert.deepEqual(withheld, { ...query, version: 1, timezone: "Asia/Seoul", asOf: clock.toISOString(),
    comparison: { state: "available", from: "2026-11-20", until: "2026-12-01" }, state: "withheld", data: null });
  process.env.DATABASE_URL = url;
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = "1,wrong";
  const exclusionRequest = f.request(query);
  await closed(await serveAdmin(exclusionRequest, f.timed), 503);
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = "";
  const failedRequests = [exclusionRequest.headers.get("x-admin-nonce")!];
  for (const value of [Number.MAX_SAFE_INTEGER + 1, 1]) {
    const fake = f.timed.$extends({ query: { async $queryRaw({ args, query }) {
      const rows: unknown = await query(args);
      if (JSON.stringify(args).includes("activation_totals")) {
        const [row] = rows as { period: { signups: number } }[];
        row.period.signups = value;
      }
      return rows;
    } } });
    const inconsistent = f.request(query);
    await closed(await serveAdmin(inconsistent, fake as unknown as PrismaClient), 503);
    failedRequests.push(inconsistent.headers.get("x-admin-nonce")!);
  }
  assert.equal(await f.db.adminNonce.count({ where: { id: { in: failedRequests } } }), 0);
  assert.equal(await f.db.adminAccessLog.count({ where: { requestId: { in: failedRequests } } }), 0);
});

it("uses one repeatable snapshot for all authorized areas and records a late insert on the next request", async t => {
  const f = await fixture(t);
  await f.permission(all);
  let created = false;
  const delayed = f.timed.$extends({ query: { async $queryRaw({ args, query }) {
    const rows = await query(args);
    if (!created && JSON.stringify(args).includes("activation_totals")) {
      created = true;
      await f.bucket(date("2026-12-02T00:00:00Z"), "connect", "ok", 2);
    }
    return rows;
  } } });
  const previous = await success(await serveAdmin(f.request(query), delayed as unknown as PrismaClient));
  assert.equal(f.clockReads(), 1);
  assert(created);
  assert.equal(previous.state, "empty");
  assert.equal(previous.data.operations.period.requests, 0);
  assert.equal(previous.data.operations.source.firstAt, null);
  const fresh = await success(await f.send(query));
  assert.equal(f.clockReads(), 2);
  assert.equal(fresh.state, "ready");
  assert.equal(fresh.data.operations.period.requests, 2);
  assert.equal(fresh.asOf, previous.asOf);
});

it("bounds dashboard audit lock waits without raising stricter limits or retaining connection settings", async t => {
  const f = await fixture(t, new Date());
  for (const [configuredMs, deadlineMs] of [[0, 3500], [5000, 3500], [250, 1100]]) {
    const reader = new PrismaClient({ adapter: new PrismaPg({
      connectionString: testDatabaseUrl(),
      max: 1,
      options: `-c lock_timeout=${configuredMs} -c statement_timeout=6500`,
    }) });
    const settings = async () => {
      const [row] = await reader.$queryRaw<{ lock: string; statement: string; backend: number }[]>`
        SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement,
          pg_backend_pid() AS backend
      `;
      return row;
    };
    let attempted: Promise<Response> | undefined;
    try {
      const original = await settings();
      const signed = f.request(empty);
      const requestId = signed.headers.get("x-admin-nonce")!;
      await f.db.$transaction(async tx => {
        await tx.$executeRaw`LOCK TABLE "AdminAccessLog" IN SHARE MODE`;
        const timer = new AbortController();
        attempted = serveAdmin(signed.clone(), reader);
        try {
          const response = await Promise.race([
            attempted,
            delay(deadlineMs, undefined, { signal: timer.signal }).then(() => {
              throw new Error("Dashboard did not finish while the audit lock was held");
            }),
          ]);
          await closed(response, 503);
        } finally {
          timer.abort();
        }
        assert.equal(await tx.adminNonce.count({ where: { id: requestId } }), 0);
        assert.equal(await tx.adminAccessLog.count({ where: { requestId } }), 0);
      }, { timeout: 6000 });

      assert.deepEqual(await settings(), original);
      const response = await success(await serveAdmin(signed, reader));
      assert.equal(response.state, "empty");
      assert.equal(await f.db.adminNonce.count({ where: { id: requestId } }), 1);
      assert.equal(await f.db.adminAccessLog.count({ where: { requestId, status: 200, operatorId: f.operatorId } }), 1);
      assert.deepEqual(await settings(), original);
    } finally {
      await attempted;
      await reader.$disconnect();
    }
  }
});
