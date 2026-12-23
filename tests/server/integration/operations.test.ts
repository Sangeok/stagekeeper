import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { it, type TestContext } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { checkOperations } from "../../../src/server/operations/check";
import { localOperationsTarget } from "../../../src/server/operations/environment";
import { evaluateOperationsIn } from "../../../src/server/operations/monitor";
import { noticeBatchLimit } from "../../../src/server/operations/notices";
import { operationsDatabaseIn, recordOperation, retentionMs, windowMs } from "../../../src/server/operations/storage";
import { testDatabaseUrl } from "./support";

type PgConnection = { connect(): Promise<void>; end(): Promise<void>; query(sql: string): Promise<unknown> };
const { Client }: { Client: new (options: { connectionString: string }) => PgConnection } = createRequire(import.meta.url)("pg");
const connectionString = testDatabaseUrl();
const target = localOperationsTarget({
  NODE_ENV: "test",
  STAGEKEEPER_LOCAL_OPERATIONS: "1",
  ADMIN_REALM: "local",
  ADMIN_SERVICE_ORIGIN: "http://127.0.0.1:53131",
  DATABASE_URL: connectionString,
});
const isolated = { skip: target ? false : "Operations requires an explicitly allowlisted loopback test database." };
const migration = readFileSync(new URL("../../../prisma/migrations/20261213040000_admin_operations/migration.sql", import.meta.url), "utf8");

async function setup(t: TestContext) {
  assert.ok(target);
  const schema = `operations_${randomUUID().replace(/-/g, "")}`;
  const admin = new Client({ connectionString });
  await admin.connect();
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString, options: `-c search_path=${schema}` }, { schema }) });
  let created = false;
  t.after(async () => {
    try {
      await db.$disconnect();
      if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  });
  assert.ok(await db.$transaction(tx => operationsDatabaseIn(tx, target)));
  await admin.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  await admin.query(`SET search_path TO "${schema}"`);
  await admin.query(migration);
  const base = Math.floor(Date.now() / windowMs) * windowMs - 60 * 60_000;
  const window = (offset: number) => new Date(base + offset * windowMs);
  const time = (offset: number, ms: number) => new Date(window(offset).getTime() + ms);
  const evaluate = (through: number, delay = 60_000) =>
    db.$transaction(tx => evaluateOperationsIn(tx, async () => time(through, delay)), { isolationLevel: "ReadCommitted" });
  async function bucket(
    offset: number, area: string, outcome: string, count: number, ceilingMs = 50,
    { at = 1_000, pluginVersion = "none" } = {},
  ) {
    const elapsed = ceilingMs === -1 ? 30_001 : ceilingMs;
    return db.opsBucket.create({
      data: {
        minute: new Date(time(offset, at).getTime() - at % 60_000),
        area, outcome, count, ceilingMs, pluginVersion,
        elapsedMs: BigInt(count * elapsed), firstAt: time(offset, at), lastAt: time(offset, at + 1_000),
      },
    });
  }
  return { db, window, time, evaluate, bucket, target };
}

it("atomically sums concurrent observations and checks restricted storage at the actual database", isolated, async t => {
  const { db, target, window, time } = await setup(t);
  const base = { area: "mcp_owner", outcome: "tool_rejected", ceilingMs: 100, pluginVersion: "0.6.34" } as const;
  assert.equal(await recordOperation(db, { ...target, database: target.database + "_wrong" }, { ...base, elapsedMs: 58, endedAt: time(0, 100) }), null);
  assert.equal(await db.opsBucket.count(), 0);
  const stored = await Promise.all([
    recordOperation(db, target, { ...base, elapsedMs: 95, endedAt: time(0, 59_999) }),
    recordOperation(db, target, { ...base, elapsedMs: 66, endedAt: time(0, 650) }),
    recordOperation(db, target, { ...base, elapsedMs: 58, endedAt: time(0, 100) }),
  ]);
  assert.ok(stored[0]);
  assert.deepEqual(stored, [stored[0], stored[0], stored[0]]);
  assert.deepEqual(await db.opsBucket.findFirstOrThrow(), {
    ...base, minute: window(0), count: 3, elapsedMs: BigInt(219), firstAt: time(0, 100), lastAt: time(0, 59_999),
  });
  assert.equal(await recordOperation(db, target, { ...base, elapsedMs: 80, endedAt: time(0, 60_000) }), stored[0]);
  assert.equal(await db.opsBucket.count(), 2);
  await assert.rejects(db.opsBucket.updateMany({ data: { pluginVersion: "0.6.34-attached-input" } }), /OpsBucket_version_check/);
  await assert.rejects(db.opsBucket.updateMany({ data: { count: -1 } }), /OpsBucket_amount_check/);
  await assert.rejects(db.opsBucket.updateMany({ data: { outcome: "free text" } }), /OpsBucket_outcome_check/);
  assert.equal(await db.opsBucket.count(), 2);
});

it("opens at both thresholds, merges lower-volume hits, waits for valid recovery and opens a new incident on recurrence", isolated, async t => {
  const { db, window, time, evaluate, bucket } = await setup(t);
  await bucket(0, "connect", "exception", 2);
  await bucket(0, "connect", "server_error", 1, 50, { at: 180_000 });
  await bucket(0, "connect", "denied", 57);
  await bucket(0, "runner", "ok", 5, 5000, { pluginVersion: "0.6.35" });
  await bucket(0, "runner", "ok", 20, 2000, { pluginVersion: "unknown" });
  await bucket(0, "github", "server_error", 4);
  await bucket(0, "github", "ok", 77);
  await bucket(0, "device", "exception", 2);
  await bucket(0, "templates", "ok", 4, -1);
  await bucket(0, "runbook", "ok", 5, 10000);
  await bucket(0, "runbook", "ok", 21, 500);

  assert.deepEqual((await evaluate(1, 59_999)).cursor.through, window(0));
  assert.equal(await db.opsIncident.count(), 0);
  const concurrent = await Promise.all([evaluate(1), evaluate(1), evaluate(1)]);
  assert.deepEqual(concurrent.map(result => result.cursor.through), [window(1), window(1), window(1)]);
  const incidents = await db.opsIncident.findMany({ orderBy: { area: "asc" }, include: { notices: true } });
  assert.deepEqual(incidents.map(({ area, rule, openedWindow, firstAt, lastAt, hits, resolvedAt, notices }) => ({
    area, rule, openedWindow, firstAt, lastAt, hits, resolvedAt, notices: notices.map(({ kind }) => kind),
  })), [
    { area: "connect", rule: "errors", openedWindow: window(0), firstAt: time(0, 1_000), lastAt: time(0, 181_000), hits: BigInt(3), resolvedAt: null, notices: ["opened"] },
    { area: "runner", rule: "slow", openedWindow: window(0), firstAt: time(0, 1_000), lastAt: time(0, 2_000), hits: BigInt(5), resolvedAt: null, notices: ["opened"] },
  ]);
  await assert.rejects(db.opsIncident.create({ data: {
    area: "connect", rule: "errors", openedWindow: window(0), firstAt: time(0, 1_000), lastAt: time(0, 2_000), hits: BigInt(3),
  } }), /Unique constraint/);

  await bucket(0, "maintenance", "exception", 10);
  await bucket(1, "connect", "exception", 1, 50, { at: 120_000 });
  await bucket(1, "connect", "ok", 1);
  await bucket(1, "runner", "ok", 1, -1, { pluginVersion: "0.6.33" });
  await bucket(1, "runner", "ok", 12, 50, { pluginVersion: "0.6.33" });
  await bucket(3, "connect", "denied", 2);
  await bucket(3, "runner", "limited", 1);
  await bucket(3, "mcp", "tool_rejected", 9, 50, { pluginVersion: "0.6.34" });
  await evaluate(4);
  assert.deepEqual((await evaluate(2)).cursor.through, window(4));
  const open = await db.opsIncident.findMany({ orderBy: { area: "asc" } });
  assert.deepEqual(open.map(({ hits, lastAt, resolvedAt }) => [hits, lastAt, resolvedAt]), [
    [BigInt(4), time(1, 121_000), null], [BigInt(6), time(1, 2_000), null],
  ]);
  assert.equal(await db.opsNotice.count(), 2);

  await bucket(4, "connect", "ok", 1);
  await bucket(4, "runner", "ok", 1, 2000, { pluginVersion: "unknown" });
  await bucket(5, "connect", "server_error", 3);
  await evaluate(6);
  const history = await db.opsIncident.findMany({ orderBy: [{ openedWindow: "asc" }, { area: "asc" }] });
  assert.deepEqual(history.map(({ id, area, openedWindow, resolvedAt, hits }) => [id, area, openedWindow, resolvedAt, hits]), [
    [incidents[0].id, "connect", window(0), window(5), BigInt(4)],
    [incidents[1].id, "runner", window(0), window(5), BigInt(6)],
    [history[2].id, "connect", window(5), null, BigInt(3)],
  ]);
  assert.notEqual(history[2].id, incidents[0].id);
  assert.equal(await db.opsNotice.count(), 5);
});

it("rolls back failed notice creation and retries receipt delivery exactly once in incident order", isolated, async t => {
  const { db, target, window, evaluate, bucket } = await setup(t);
  await bucket(0, "device", "exception", 3);
  await bucket(1, "device", "ok", 1);
  await db.$executeRaw`CREATE FUNCTION fail_notice() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''synthetic failure''; END;'`;
  await db.$executeRaw`CREATE TRIGGER fail_notice BEFORE INSERT ON "OpsNotice" FOR EACH ROW EXECUTE FUNCTION fail_notice()`;
  await assert.rejects(evaluate(2), /synthetic failure/);
  assert.equal(await db.opsMonitor.count(), 0);
  assert.equal(await db.opsIncident.count(), 0);
  assert.equal(await db.opsNotice.count(), 0);
  assert.equal(await db.opsBucket.count(), 2);
  await db.$executeRaw`DROP TRIGGER fail_notice ON "OpsNotice"`;
  await evaluate(2);

  await db.$executeRaw`CREATE TRIGGER fail_receipt BEFORE INSERT ON "OpsReceipt" FOR EACH ROW EXECUTE FUNCTION fail_notice()`;
  const first = await checkOperations(db, target);
  assert.equal(first?.failed, 1);
  assert.equal(first.delivered, 0);
  assert.equal(await db.opsReceipt.count(), 0);
  const failure = await db.opsNotice.findMany({ orderBy: { kind: "asc" } });
  assert.deepEqual(failure.map(({ kind, attempts, deliveredAt }) => [kind, attempts, deliveredAt]), [
    ["opened", 1, null], ["resolved", 0, null],
  ]);
  await db.$executeRaw`DROP TRIGGER fail_receipt ON "OpsReceipt"`;

  const retry = await Promise.all([checkOperations(db, target), checkOperations(db, target)]);
  assert.equal(retry.reduce((sum, result) => sum + result!.delivered, 0), 2);
  assert.ok(retry.every(result => result?.failed === 0 && result.through.getTime() >= first.through.getTime()));
  const delivered = await db.opsNotice.findMany({ orderBy: { kind: "asc" }, include: { receipt: true } });
  assert.deepEqual(delivered.map(({ kind, attempts }) => [kind, attempts]), [["opened", 2], ["resolved", 1]]);
  assert.equal(await db.opsReceipt.count(), 2);
  assert.deepEqual(delivered.map(({ receipt, deliveredAt }) => receipt?.receivedAt.getTime() === deliveredAt?.getTime()), [true, true]);
  assert.ok(delivered[0].receipt!.receivedAt <= delivered[1].receipt!.receivedAt);
  const incident = await db.opsIncident.findFirstOrThrow();
  assert.deepEqual([incident.hits, incident.openedWindow, incident.resolvedAt], [BigInt(3), window(0), window(2)]);
  const repeat = await checkOperations(db, target);
  assert.equal(repeat?.delivered, 0);
  assert.equal(await db.opsReceipt.count(), 2);
});

it("keeps first evaluation within retention and prunes only expired buckets and delivered closed incidents", isolated, async t => {
  const { db, target, window, time, bucket } = await setup(t);
  const old = -retentionMs / windowMs - 5;
  await bucket(old, "github", "server_error", 3);
  await bucket(0, "github", "ok", 1);
  const fixture = async (area: string, closed: boolean, receipts: boolean) => {
    const createdAt = time(old + 2, 60_000);
    return db.opsIncident.create({
      data: {
        area, rule: "errors", openedWindow: window(old), firstAt: time(old, 1_000), lastAt: time(old, 2_000), hits: BigInt(3),
        resolvedAt: closed ? window(old + 1) : null,
        notices: receipts ? { create: ["opened", "resolved"].map(kind => ({
          kind, createdAt, deliveredAt: createdAt, attempts: 1, receipt: { create: { receivedAt: createdAt } },
        })) } : undefined,
      },
    });
  };
  const expired = await fixture("mcp", true, true);
  const open = await fixture("mcp_owner", false, false);
  const pending = await fixture("maintenance", true, false);
  await db.opsNotice.create({ data: { kind: "opened", incidentId: pending.id, createdAt: time(old + 2, 60_000) } });
  await db.$executeRaw`CREATE FUNCTION block_receipt() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''synthetic failure''; END;'`;
  await db.$executeRaw`CREATE TRIGGER block_receipt BEFORE INSERT ON "OpsReceipt" FOR EACH ROW EXECUTE FUNCTION block_receipt()`;
  await checkOperations(db, target);
  assert.equal(await db.opsIncident.count(), 3);
  assert.equal(await db.opsBucket.count(), 2);

  const cleaned = await checkOperations(db, target, true);
  assert.deepEqual(cleaned?.pruned, { buckets: 1, incidents: 1 });
  assert.equal(await db.opsIncident.findUnique({ where: { id: expired.id } }), null);
  assert.deepEqual((await db.opsIncident.findMany({ orderBy: { area: "asc" } })).map(({ id }) => id), [pending.id, open.id]);
  assert.equal(await db.opsReceipt.count(), 0);
  assert.deepEqual((await db.opsBucket.findMany()).map(({ minute }) => minute), [window(0)]);
});

it("limits each independent check and prevents undeliverable resolutions from taking a slot", isolated, async t => {
  const { db, target, window, time } = await setup(t);
  const backlog = noticeBatchLimit + 2;
  const seeds = Array.from({ length: backlog }, (_, index) => db.opsIncident.create({
    data: {
      area: index === 0 ? "mcp" : "connect",
      rule: "errors",
      openedWindow: window(0),
      firstAt: time(0, 1_000),
      lastAt: time(0, 2_000),
      hits: BigInt(3),
      resolvedAt: window(1),
      notices: { create: [
        { kind: "opened", createdAt: time(2, 1_000 + index) },
        { kind: "resolved", createdAt: time(1, 1_000 + index) },
      ] },
    },
  }));
  const [blocked] = await db.$transaction(seeds);
  await db.$executeRaw`
    CREATE FUNCTION block_one_receipt() RETURNS trigger LANGUAGE plpgsql AS $body$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM "OpsNotice" notice JOIN "OpsIncident" incident ON notice."incidentId" = incident.id
        WHERE notice.id = NEW."noticeId" AND incident.area = 'mcp'
      ) THEN
        RAISE EXCEPTION 'synthetic failure';
      END IF;
      RETURN NEW;
    END;
    $body$
  `;
  await db.$executeRaw`CREATE TRIGGER block_one_receipt BEFORE INSERT ON "OpsReceipt" FOR EACH ROW EXECUTE FUNCTION block_one_receipt()`;

  const first = await checkOperations(db, target);
  assert.deepEqual([first?.delivered, first?.failed, first?.batchFull], [noticeBatchLimit - 1, 1, true]);
  assert.equal(await db.opsReceipt.count(), noticeBatchLimit - 1);
  assert.equal(await db.opsNotice.count({ where: { kind: "resolved", attempts: { gt: 0 } } }), 0);
  assert.deepEqual((await db.opsNotice.findMany({
    where: { incidentId: blocked.id }, orderBy: { kind: "asc" }, select: { kind: true, attempts: true },
  })), [{ kind: "opened", attempts: 1 }, { kind: "resolved", attempts: 0 }]);

  await db.$executeRaw`DROP TRIGGER block_one_receipt ON "OpsReceipt"`;
  const second = await checkOperations(db, target);
  const third = await checkOperations(db, target);
  assert.deepEqual([second?.delivered, second?.failed, second?.batchFull], [noticeBatchLimit, 0, true]);
  assert.deepEqual([third?.delivered, third?.failed, third?.batchFull], [2 * backlog - 2 * noticeBatchLimit + 1, 0, false]);
  assert.equal(await db.opsIncident.count(), backlog);
  assert.equal(await db.opsNotice.count(), 2 * backlog);
  assert.equal(await db.opsReceipt.count(), 2 * backlog);
  const delivered = await db.opsNotice.findMany({
    where: { incidentId: blocked.id }, orderBy: { kind: "asc" }, include: { receipt: true },
  });
  assert.deepEqual(delivered.map(({ attempts }) => attempts), [2, 1]);
  assert.ok(delivered[0].receipt!.receivedAt <= delivered[1].receipt!.receivedAt);
});
