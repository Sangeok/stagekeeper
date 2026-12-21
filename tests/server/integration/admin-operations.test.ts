import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import { POST, GET } from "../../../src/app/api/admin/v1/[...operation]/route";
import type { Prisma, PrismaClient } from "../../../src/generated/prisma/client";
import { serveAdmin } from "../../../src/server/admin/handler";
import { readOperationsTemplatesIn } from "../../../src/server/admin/operations-current";
import { operationsMetricsIn } from "../../../src/server/admin/operations-metrics";
import { connections, testDatabaseUrl } from "./support";

const origin = "http://127.0.0.1:53131";
const operationsPath = "/api/admin/v1/metrics/operations";
const period = { from: "2014-01-11", until: "2014-01-14" };
const fromAt = new Date("2014-01-10T15:00:00.000Z");
const asOf = new Date("2014-01-15T03:33:00.000Z");
const after = (value: Date, ms: number) => new Date(value.getTime() + ms);
const at = (minutes: number) => after(fromAt, minutes * 60_000);
const dayMinutes = 24 * 60;
const expectedAreas = ["connect", "device", "projects", "runner", "runbook", "templates", "mcp", "mcp_owner", "github", "polar", "maintenance"];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const active = ["operations.read"];
const testUrl = new URL(testDatabaseUrl());
const local = { skip: ["127.0.0.1", "localhost", "[::1]"].includes(testUrl.hostname)
  && ["stagekeeper_test_suite", "stagekeeper_test_members", "stagekeeper_test_ci"].includes(testUrl.pathname.slice(1))
  && !/[?#]/.test(testDatabaseUrl()) ? false : "Operations metrics require an allowlisted loopback database." };

function withDatabasePath(configured: string, pathname: string) {
  const target = new URL(configured);
  target.pathname = pathname;
  return target.href;
}

it("changes only the configured database path when the user and database names match or differ", () => {
  for (const username of ["stagekeeper_test_suite", "fixture_role"]) {
    const authority = `postgresql://${username}:fixture-value@127.0.0.1:54999`;
    const suffix = "?fixture=1#fixture";
    const configured = `${authority}/stagekeeper_test_suite${suffix}`;
    for (const pathname of ["/stagekeeper_test_other", "/stagekeeper_test_members"]) {
      assert.equal(withDatabasePath(configured, pathname) === `${authority}${pathname}${suffix}`, true,
        "only the configured database path should change");
    }
  }
});

function sample(minute: Date, area: string, outcome: string, count: number, ceilingMs = 50, pluginVersion = "none") {
  return {
    minute, area, outcome, count, ceilingMs, pluginVersion,
    elapsedMs: BigInt(count) * BigInt(ceilingMs === -1 ? 30001 : ceilingMs),
    firstAt: after(minute, 1000), lastAt: after(minute, count === 1 ? 1000 : 2000),
  };
}

async function scope(t: TestContext, cleanup?: (db: PrismaClient) => Promise<void>) {
  const pair = connections(1);
  const [db] = pair.all;
  const saved = process.env;
  const environment = { ...saved, ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin, DATABASE_URL: testDatabaseUrl() };
  process.env = environment;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  delete process.env.STAGEKEEPER_LOCAL_OPERATIONS;
  t.after(async () => {
    try {
      await cleanup?.(db);
    } finally {
      process.env = saved;
      await pair.disconnect();
    }
  });
  return db;
}

async function rollback(db: PrismaClient, run: (tx: Prisma.TransactionClient) => Promise<void>) {
  const sentinel = new Error("rollback test fixture");
  await assert.rejects(db.$transaction(async tx => {
    await run(tx);
    throw sentinel;
  }, { isolationLevel: "RepeatableRead", timeout: 15_000 }), error => error === sentinel);
}

async function signedFixture(t: TestContext) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const operatorId = randomInt(750_000_000, 850_000_000);
  const session = randomBytes(32).toString("base64url");
  const now = new Date();
  const nonces: string[] = [];
  let created = false;
  const db = await scope(t, async db => {
    await db.adminAccessLog.deleteMany({ where: { requestId: { in: nonces } } });
    await db.adminNonce.deleteMany({ where: { id: { in: nonces } } });
    if (created) await db.adminOperator.delete({ where: { githubId: operatorId } });
  });
  process.env.ADMIN_VERIFY_KEY = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions: active } });
  created = true;
  await db.adminSession.create({
    data: { operatorId, digest: hash(session), verified: true, touchedAt: now, expiresAt: after(now, 30 * 60_000) },
  });
  function request(input: unknown = period, options: { path?: string; token?: string; signedOrigin?: string; method?: "POST" | "GET" } = {}) {
    const { path = operationsPath, token = session, signedOrigin = origin, method = "POST" } = options;
    const nonce = randomUUID();
    nonces.push(nonce);
    const time = String(Date.now());
    const body = method === "POST" ? JSON.stringify(input) : "";
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", "local", signedOrigin, method, path, time, nonce, hash(token), hash(body),
    ].join("\n")), privateKey).toString("base64url");
    return new Request(origin + path, { method, body: method === "POST" ? body : undefined, headers: {
      host: new URL(origin).host, "x-admin-time": time, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": token,
    } });
  }
  return { db, operatorId, request, session };
}

async function closed(response: Response, expected: number) {
  assert.equal(response.status, expected);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await response.text(), "");
}

it("serves signed no-store operations through the actual route and binds privacy and writes to an active audited permission", local, async t => {
  const { db, operatorId, request, session } = await signedFixture(t);
  await closed(await GET(request(period, { method: "GET" })), 404);
  await closed(await POST(request(period, { path: operationsPath.replace("/operations", "/operations/activate") })), 404);
  await closed(await POST(request(period, { signedOrigin: "http://127.0.0.1:53132" })), 403);
  await closed(await POST(request(period, { token: "" })), 401);
  await closed(await POST(request(period, { path: "/api/admin/v1/metrics/billing" })), 403);
  await closed(await POST(request({}, { path: "/api/admin/v1/members/search" })), 403);
  for (const input of [
    {}, { ...period, asOf }, { ...period, mode: "versioned" }, { ...period, operatorId },
    { ...period, action: "resolve" }, { from: "2014-02-30", until: "2014-03-02" },
    { from: "2014-01-01", until: "2014-04-02" }, { from: "2014-01-11", until: "2014-01-11" },
    { from: "2999-01-01", until: "2999-01-02" },
  ]) await closed(await POST(request(input)), 400);

  const before = await Promise.all([
    db.opsBucket.count(), db.opsMonitor.findMany(), db.opsIncident.count(), db.opsNotice.count(), db.opsReceipt.count(),
    db.templateChannel.findMany(), db.templateRelease.count(), db.templateDeployment.count(),
  ]);
  const one = sample(at(1), "mcp", "tool_limited", 2, 100, "0.6.34");
  await db.opsBucket.create({ data: one });
  try {
    const signed = request();
    const nonce = signed.headers.get("x-admin-nonce")!;
    const response = await POST(signed.clone());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const raw = await response.text();
    const output = JSON.parse(raw);
    assert.deepEqual(Object.keys(output).sort(), ["asOf", "data", "from", "state", "timezone", "until", "version"]);
    assert.equal(output.state, "ready");
    assert.deepEqual(output.data.versions, [{ version: "0.6.34", count: 2 }]);
    assert.equal(output.data.mcp.toolLimited, 2);
    assert.equal(output.data.source.enabled, false);
    assert.deepEqual(output.data.monitor, {
      through: null, evaluatedAt: null, lagMinutes: null, pending: 0, delivered: 0, lastReceivedAt: null,
    });
    assert.ok(output.data.database.sizeBytes > 0 && output.data.database.connections >= 1);
    for (const privateValue of [String(operatorId), session, nonce, origin, testUrl.pathname.slice(1)]) {
      assert.equal(raw.includes(privateValue), false);
    }
    assert.deepEqual(await db.adminAccessLog.findUnique({ where: { requestId: nonce }, select: {
      action: true, operatorId: true, status: true, subject: true, reason: true,
    } }), { action: "metrics/operations", operatorId, status: 200, subject: null, reason: null });
    await closed(await POST(signed), 403);

    const [parallelA, parallelB] = await Promise.all([POST(request()), POST(request())]);
    assert.equal(parallelA.status, 200);
    assert.equal(parallelB.status, 200);
    const [dataA, dataB] = await Promise.all([parallelA.json(), parallelB.json()]);
    assert.deepEqual(dataA.data.mcp, dataB.data.mcp);
    assert.deepEqual(dataA.data.monitor, dataB.data.monitor);

    const configured = process.env.DATABASE_URL!;
    for (const override of [
      withDatabasePath(configured, "/stagekeeper_test_other"),
      withDatabasePath(configured, testUrl.pathname === "/stagekeeper_test_members" ? "/stagekeeper_test_suite" : "/stagekeeper_test_members"),
      configured + "?", configured + "#", configured + "?host=example.invalid",
    ]) {
      process.env.DATABASE_URL = override;
      const withheld = await POST(request());
      assert.equal(withheld.status, 200);
      const concealed = await withheld.json();
      assert.equal(concealed.state, "withheld");
      assert.equal(concealed.data, null);
    }
    process.env.DATABASE_URL = configured;
    process.env.STAGEKEEPER_LOCAL_OPERATIONS = "1";
    assert.equal((await (await POST(request())).json()).data.source.enabled, true);
    delete process.env.STAGEKEEPER_LOCAL_OPERATIONS;

    const unaudited = request();
    const unauditedId = unaudited.headers.get("x-admin-nonce")!;
    const failAudit = db.$extends({ query: { adminAccessLog: { create() { throw new Error("synthetic audit failure"); } } } });
    await closed(await serveAdmin(unaudited.clone(), failAudit as unknown as PrismaClient), 503);
    assert.equal(await db.adminNonce.count({ where: { id: unauditedId } }), 0);
    assert.equal(await db.adminAccessLog.count({ where: { requestId: unauditedId } }), 0);
    assert.equal((await POST(unaudited)).status, 200);

    const overflow = request();
    const overflowId = overflow.headers.get("x-admin-nonce")!;
    await db.opsBucket.updateMany({ where: { minute: one.minute, area: one.area, outcome: one.outcome, pluginVersion: one.pluginVersion, ceilingMs: one.ceilingMs },
      data: { elapsedMs: BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1) } });
    await closed(await POST(overflow), 503);
    assert.equal(await db.adminNonce.count({ where: { id: overflowId } }), 0);
    assert.equal(await db.adminAccessLog.count({ where: { requestId: overflowId } }), 0);

    await db.adminOperator.update({ where: { githubId: operatorId }, data: { permissions: ["members.list", "billing.metrics"] } });
    await closed(await POST(request()), 403);
    await db.adminOperator.update({ where: { githubId: operatorId }, data: { active: false, permissions: active } });
    await closed(await POST(request()), 401);
  } finally {
    await db.opsBucket.delete({ where: { minute_area_outcome_ceilingMs_pluginVersion: {
      minute: one.minute, area: one.area, outcome: one.outcome, ceilingMs: one.ceilingMs, pluginVersion: one.pluginVersion,
    } } });
  }
  assert.deepEqual(await Promise.all([
    db.opsBucket.count(), db.opsMonitor.findMany(), db.opsIncident.count(), db.opsNotice.count(), db.opsReceipt.count(),
    db.templateChannel.findMany(), db.templateRelease.count(), db.templateDeployment.count(),
  ]), before);
});

it("aggregates exact ranks, outcomes, allowed versions and KST bounds separately from current notice and incident state", local, async t => {
  const db = await scope(t);
  await rollback(db, async tx => {
    await tx.opsBucket.createMany({ data: [
      sample(at(-1), "device", "ok", 1),
      sample(at(0), "connect", "ok", 19, 100),
      sample(at(0), "connect", "ok", 1, -1),
      sample(at(0), "projects", "ok", 20, 250),
      sample(at(0), "runner", "ok", 2, 500, "0.6.33"),
      sample(at(0), "runner", "ok", 1, 50, "unknown"),
      sample(at(0), "github", "exception", 2),
      sample(at(0), "github", "server_error", 2, 100),
      sample(at(0), "polar", "exception", 2),
      sample(at(0), "maintenance", "server_error", 3, 100),
      sample(at(0), "mcp", "ok", 2, 50, "0.6.35"),
      sample(at(0), "mcp", "denied", 1),
      sample(at(0), "mcp", "tool_rejected", 4, 100, "other"),
      sample(at(dayMinutes * 3 - 1), "mcp_owner", "tool_limited", 2, 50, "0.6.34"),
      sample(at(dayMinutes * 3 - 1), "mcp_owner", "unclassified", 1, 100),
      sample(at(dayMinutes * 3 - 1), "mcp_owner", "server_error", 2, 100),
      sample(at(dayMinutes * 3), "projects", "ok", 1, -1),
      sample(at(dayMinutes * 20), "projects", "ok", 1),
    ] });
    async function incident(area: string, offset: number, resolvedAt: Date | null, delivered: boolean) {
      const openedWindow = at(offset);
      const createdAt = after(openedWindow, 6 * 60_000);
      const notices = ["opened", ...(resolvedAt ? ["resolved"] : [])].map(kind => ({
        kind, createdAt, attempts: Number(delivered), deliveredAt: delivered ? createdAt : null,
        receipt: delivered ? { create: { receivedAt: createdAt } } : undefined,
      }));
      return tx.opsIncident.create({ data: {
        area, rule: "errors", openedWindow, firstAt: after(openedWindow, 1000), lastAt: after(openedWindow, 2000),
        hits: BigInt(3), resolvedAt, notices: { create: notices },
      } });
    }
    const openRecent = await incident("mcp", dayMinutes * 3 + 5, null, false);
    const openOld = await incident("runner", -15, null, true);
    const excludedEnd = await incident("projects", dayMinutes * 3 - 5, at(dayMinutes * 3), true);
    const includedStart = await incident("templates", -5, at(0), true);
    for (let index = 0; index < 52; index++) await incident("polar", (index + 1) * 5, at((index + 2) * 5), index % 2 === 0);
    const through = new Date("2014-01-15T03:25:00.000Z");
    const evaluatedAt = after(through, 60_001);
    await tx.opsMonitor.upsert({ where: { id: "default" }, create: { id: "default", through, evaluatedAt }, update: { through, evaluatedAt } });

    const response = await operationsMetricsIn(tx, period, active, asOf);
    assert.equal(response.status, 200);
    assert.equal(response.data?.state, "ready");
    const data = response.data?.data;
    assert.ok(data);
    assert.deepEqual(data.areas.map(row => row.area), expectedAreas);
    assert.deepEqual([data.api.requests, data.api.p95CeilingMs, data.api.elapsedMs, data.mcp.requests, data.mcp.p95CeilingMs, data.mcp.elapsedMs],
      [52, 500, 38651, 12, 100, 950]);
    assert.deepEqual([data.api.toolLimited, data.api.toolRejected, data.api.unclassified, data.api.exception, data.api.serverError], [0, 0, 0, 4, 5]);
    assert.deepEqual([data.mcp.toolLimited, data.mcp.toolRejected, data.mcp.unclassified, data.mcp.denied, data.mcp.serverError], [2, 4, 1, 1, 2]);
    assert.equal(data.areas.find(row => row.area === "connect")?.p95CeilingMs, 100);
    assert.equal(data.areas.find(row => row.area === "device")?.p95CeilingMs, null);
    assert.deepEqual(data.daily, [
      { day: "2014-01-11", api: 52, mcp: 7, errors: 9 }, { day: "2014-01-12", api: 0, mcp: 0, errors: 0 },
      { day: "2014-01-13", api: 0, mcp: 5, errors: 2 },
    ]);
    assert.deepEqual(data.errors.map(row => [row.area, row.code, row.count]), [
      ["maintenance", "server_error", 3], ["github", "exception", 2], ["github", "server_error", 2],
      ["mcp_owner", "server_error", 2], ["polar", "exception", 2],
    ]);
    assert.deepEqual([data.errors[3].firstAt, data.errors[3].lastAt], [after(at(dayMinutes * 3 - 1), 1000), after(at(dayMinutes * 3 - 1), 2000)]);
    assert.deepEqual(data.versions, [
      { version: "0.6.33", count: 2 }, { version: "0.6.34", count: 2 }, { version: "0.6.35", count: 2 },
      { version: "other", count: 4 }, { version: "unknown", count: 1 },
    ]);
    assert.deepEqual(data.source, { enabled: false, firstAt: after(at(-1), 1000), lastAt: after(at(dayMinutes * 3), 1000) });
    assert.deepEqual(data.monitor, { through, evaluatedAt, lagMinutes: 5, pending: 53, delivered: 57,
      lastReceivedAt: after(excludedEnd.openedWindow, 6 * 60_000) });
    assert.equal(data.openCount, 2);
    assert.equal(data.resolvedCount, 53);
    assert.equal(data.incidents.length, 50);
    assert.deepEqual(data.incidents.slice(0, 3).map(row => [row.area, row.resolvedAt, row.openingDelivery, row.recoveryDelivery]), [
      ["mcp", null, "pending", null], ["runner", null, "delivered", null], ["polar", at(265), "pending", "pending"],
    ]);
    assert.ok(data.incidents.slice(2).every((row, index, group) => index === 0 || row.lastAt <= group[index - 1].lastAt));
    const json = JSON.stringify(data);
    for (const internal of [openRecent.id, openOld.id, includedStart.id, excludedEnd.id]) assert.equal(json.includes(internal), false);

    const empty = await operationsMetricsIn(tx, { from: "2014-01-12", until: "2014-01-13" }, active, asOf);
    assert.equal(empty.data?.state, "empty");
    assert.equal(empty.data?.data?.incidents.length, 2);
    assert.equal(empty.data?.data?.openCount, 2);
    assert.equal(empty.data?.data?.resolvedCount, 0);
    assert.deepEqual(empty.data?.data?.monitor, data.monitor);
    const overflow = await operationsMetricsIn(tx, { from: "2014-01-14", until: "2014-01-15" }, active, asOf);
    assert.equal(overflow.data?.data?.api.p95CeilingMs, -1);
    assert.equal(overflow.data?.data?.api.elapsedMs, 30001);
    assert.equal(overflow.data?.data?.resolvedCount, 1);
  });
});

it("reads the default release channel, sealed label and recent safe deployment fields without changing existing templates", local, async t => {
  const db = await scope(t);
  const actualChannel = await db.templateChannel.findMany();
  await rollback(db, async tx => {
    await tx.$executeRaw`CREATE TEMP TABLE "TemplateChannel" (id text, mode text, revision integer, "activeReleaseId" text) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "TemplateRelease" (id text, "sealedAt" timestamp, "createdAt" timestamp) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "TemplateDeployment" (id text, operation text, "releaseId" text, "createdAt" timestamp) ON COMMIT DROP`;
    assert.deepEqual(await readOperationsTemplatesIn(tx, asOf), { mode: "unknown", revision: null, activeLabel: null, total: 0, sealed: 0, recent: [] });
    await tx.$executeRaw`INSERT INTO pg_temp."TemplateChannel" VALUES ('default', 'legacy', 0, NULL)`;
    assert.deepEqual(await readOperationsTemplatesIn(tx, asOf), { mode: "legacy", revision: 0, activeLabel: null, total: 0, sealed: 0, recent: [] });
    const releaseId = "synthetic-private-template-release";
    const draft = "synthetic-private-template-draft";
    const future = "synthetic-future-template";
    await tx.$executeRaw`INSERT INTO pg_temp."TemplateRelease" VALUES
      (${releaseId}, ${at(12)}, ${at(10)}), (${draft}, ${at(dayMinutes * 10)}, ${at(12)}), (${future}, NULL, ${at(dayMinutes * 10)})`;
    await tx.$executeRaw`UPDATE pg_temp."TemplateChannel" SET mode = 'versioned', revision = 3, "activeReleaseId" = ${releaseId}`;
    await tx.$executeRaw`INSERT INTO pg_temp."TemplateDeployment"
      SELECT numbered::text, CASE numbered WHEN 12 THEN 'bootstrap' WHEN 11 THEN 'import' WHEN 10 THEN 'activate'
        ELSE 'synthetic-private-deployment-action' END, CASE WHEN numbered = 11 THEN ${draft} ELSE ${releaseId} END,
        ${at(20)}::timestamp + (numbered * INTERVAL '1 minute') FROM generate_series(1, 12) AS numbered`;
    await tx.$executeRaw`INSERT INTO pg_temp."TemplateDeployment"
      VALUES ('synthetic-future-deployment', 'activate', ${releaseId}, ${at(dayMinutes * 10)})`;
    const view = await readOperationsTemplatesIn(tx, asOf);
    const label = hash("stagekeeper-template:" + releaseId).slice(0, 12);
    assert.deepEqual({ ...view, recent: view.recent.slice(0, 4) }, {
      mode: "versioned", revision: 3, activeLabel: label, total: 2, sealed: 1, recent: [
        { action: "bootstrap", at: at(32), label }, { action: "import", at: at(31), label: null },
        { action: "activate", at: at(30), label }, { action: "other", at: at(29), label },
      ],
    });
    assert.deepEqual(view.recent.map(row => row.at), Array.from({ length: 10 }, (_, index) => at(32 - index)));
    for (const internal of [releaseId, draft, "synthetic-private-deployment-action", future]) {
      assert.equal(JSON.stringify(view).includes(internal), false);
    }
    await tx.$executeRaw`UPDATE pg_temp."TemplateChannel" SET "activeReleaseId" = ${draft}`;
    assert.equal((await readOperationsTemplatesIn(tx, asOf)).activeLabel, null);
  });
  assert.deepEqual(await db.templateChannel.findMany(), actualChannel);
});
