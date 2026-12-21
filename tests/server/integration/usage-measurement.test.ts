import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { it, type TestContext } from "node:test";
import { POST } from "../../../src/app/api/usage-events/route";
import { localUsageEnabled, recordBacklogEdit } from "../../../src/server/measurement/api.server";
import { connections, fixture, seedPipelineVersion, testDatabaseUrl } from "./support";

const dayMs = 86_400_000;
const origin = "http://127.0.0.1:54738";
const database = new URL(testDatabaseUrl()).pathname.slice(1);
const synthetic = ["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"].includes(database);
const capture = { skip: synthetic ? false : "Measurement requires an approved synthetic database." };

function setup(t: TestContext) {
  const pool = connections(1);
  const [db] = pool.all;
  const prior = {
    STAGEKEEPER_LOCAL_USAGE: process.env.STAGEKEEPER_LOCAL_USAGE,
    ADMIN_REALM: process.env.ADMIN_REALM,
    ADMIN_SERVICE_ORIGIN: process.env.ADMIN_SERVICE_ORIGIN,
  };
  Object.assign(process.env, { STAGEKEEPER_LOCAL_USAGE: "1", ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin });
  t.after(async () => {
    for (const [name, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await pool.disconnect();
  });
  return db;
}

function koreaDay(at: Date) {
  return new Date(Math.floor((at.getTime() + 9 * 3_600_000) / dayMs) * dayMs);
}

function usageRequest(event: object) {
  return new Request(origin + "/api/usage-events", { method: "POST", body: JSON.stringify(event), headers: {
    Origin: origin, Host: new URL(origin).host, "Content-Type": "application/json",
  } });
}

function browserEvent(at: Date) {
  return { version: 1, actor: "browser", eventId: randomUUID(), occurredAt: at.toISOString() };
}

function eventDigest(eventId: string) {
  return createHash("sha256").update(eventId).digest("hex");
}

it("aggregates fixed anonymous dimensions once under concurrent replay, using the event's Korean date", capture, async t => {
  const db = setup(t);
  const at = new Date();
  const event = { ...browserEvent(at), name: "visible_interval", screen: "billing", detail: "visible", seconds: 17 };
  const key = { day: koreaDay(at), name: event.name, screen: event.screen, detail: event.detail };
  const where = { day_name_screen_detail: key };
  const original = await db.usageDaily.findUnique({ where });
  const digest = eventDigest(event.eventId);
  try {
    delete process.env.STAGEKEEPER_LOCAL_USAGE;
    assert.equal(localUsageEnabled(), false);
    assert.equal((await POST(usageRequest(event))).status, 404);
    assert.equal(await db.usageReceipt.findUnique({ where: { digest } }), null);

    process.env.STAGEKEEPER_LOCAL_USAGE = "1";
    assert.equal(localUsageEnabled(), true);
    const before = Date.now();
    const replay = { ...event, eventId: event.eventId.toUpperCase() };
    const results = await Promise.all([event, replay, event].map(item => POST(usageRequest(item))));
    assert.deepEqual(await Promise.all(results.map(async result => [result.status, await result.text()])), [
      [204, ""], [204, ""], [204, ""],
    ]);
    assert.deepEqual(await db.usageDaily.findUnique({ where }), {
      ...key, count: (original?.count ?? 0) + 1, seconds: (original?.seconds ?? 0) + 17,
    });
    const receipt = await db.usageReceipt.findUniqueOrThrow({ where: { digest } });
    assert.deepEqual(Object.keys(receipt).sort(), ["digest", "expiresAt"]);
    assert.ok(receipt.expiresAt.getTime() >= before + dayMs && receipt.expiresAt.getTime() <= Date.now() + dayMs);
    assert.equal((await POST(usageRequest({ ...event, userId: "fixture-account" }))).status, 400);
    assert.deepEqual(await db.usageReceipt.findUnique({ where: { digest } }), receipt);
  } finally {
    await db.usageReceipt.deleteMany({ where: { digest } });
    if (original) await db.usageDaily.update({ where, data: { count: original.count, seconds: original.seconds } });
    else await db.usageDaily.deleteMany({ where: key });
  }
});

it("rolls back the receipt if an aggregate write fails and allows an unchanged retry", capture, async t => {
  const db = setup(t);
  const at = new Date();
  const event = { ...browserEvent(at), name: "action_clicked", screen: "inbox", detail: "open_pipeline" };
  const key = { day: koreaDay(at), name: event.name, screen: event.screen, detail: event.detail };
  const where = { day_name_screen_detail: key };
  const original = await db.usageDaily.findUnique({ where });
  const digest = eventDigest(event.eventId);
  try {
    await db.usageDaily.upsert({
      where, create: { ...key, count: 2_147_483_647, seconds: 0 }, update: { count: 2_147_483_647 },
    });
    const failed = await POST(usageRequest(event));
    assert.equal(failed.status, 503);
    assert.equal(await failed.text(), "");
    assert.equal(await db.usageReceipt.findUnique({ where: { digest } }), null);
    assert.equal((await db.usageDaily.findUniqueOrThrow({ where })).count, 2_147_483_647);

    await db.usageDaily.update({ where, data: { count: 1 } });
    assert.equal((await POST(usageRequest(event))).status, 204);
    assert.equal((await db.usageDaily.findUniqueOrThrow({ where })).count, 2);
    assert.equal(await db.usageReceipt.count({ where: { digest } }), 1);
  } finally {
    await db.usageReceipt.deleteMany({ where: { digest } });
    if (original) await db.usageDaily.update({ where, data: { count: original.count, seconds: original.seconds } });
    else await db.usageDaily.deleteMany({ where: key });
  }
});

it("keeps one backlog day at the first observed edit and deletes it with the owner", capture, async t => {
  const db = setup(t);
  const { userId } = await fixture(db);
  try {
    process.env.STAGEKEEPER_LOCAL_USAGE = "0";
    await recordBacklogEdit(userId);
    assert.equal(await db.usageAccountDay.count({ where: { userId } }), 0);
    process.env.STAGEKEEPER_LOCAL_USAGE = "1";
    await Promise.all([recordBacklogEdit(userId), recordBacklogEdit(userId)]);
    const first = await db.usageAccountDay.findFirstOrThrow({ where: { userId } });
    await recordBacklogEdit(userId);
    assert.deepEqual(await db.usageAccountDay.findMany({ where: { userId } }), [first]);
    assert.equal(first.kind, "backlog_edit");
    assert.deepEqual(first.day, koreaDay(first.at));

    await db.user.delete({ where: { id: userId } });
    await recordBacklogEdit(userId);
    assert.equal(await db.usageAccountDay.count({ where: { userId } }), 0);
  } finally {
    await db.user.deleteMany({ where: { id: userId } });
  }
});

it("only a received top-level token for the approving member records a connection day", capture, async t => {
  const db = setup(t);
  const owner = await fixture(db);
  const other = await fixture(db);
  const at = new Date();
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL stagekeeper.capture_usage = 'on'`;
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Pacific/Auckland'`;
      const root = await tx.userToken.create({ data: { userId: owner.userId, hash: randomUUID(), label: "fixture" } });
      const child = await tx.userToken.create({
        data: { userId: owner.userId, hash: randomUUID(), label: "fixture", parentTokenId: root.id },
      });
      const foreign = await tx.userToken.create({ data: { userId: other.userId, hash: randomUUID(), label: "fixture" } });
      async function approve() {
        return tx.deviceConnectRequest.create({ data: {
          code: randomUUID(), secretHash: randomUUID(), deviceName: "fixture", deviceOs: "linux", clientKey: "fixture",
          userId: owner.userId, decidedAt: at, expiresAt: new Date(at.getTime() + 60_000), state: "allowed",
        } });
      }
      const receive = (id: string, tokenId: string) =>
        tx.deviceConnectRequest.update({ where: { id }, data: { state: "received", tokenId } });
      const allowed = await approve();
      await receive((await approve()).id, child.id);
      await receive((await approve()).id, foreign.id);
      assert.deepEqual(await tx.usageAccountDay.findMany({ where: { userId: { in: [owner.userId, other.userId] } } }), []);
      await receive(allowed.id, root.id);

      const observed = await tx.usageAccountDay.findMany({ where: { userId: owner.userId } });
      assert.equal(observed.length, 1);
      assert.equal(observed[0].kind, "connected");
      assert.deepEqual(observed[0].day, koreaDay(observed[0].at));
    });
    await db.user.delete({ where: { id: owner.userId } });
    assert.equal(await db.usageAccountDay.count({ where: { userId: owner.userId } }), 0);
  } finally {
    await db.user.deleteMany({ where: { id: { in: [owner.userId, other.userId] } } });
  }
});

it("captures only opted-in plan changes and run creation, with isolated observation failures and source rollback", capture, async t => {
  const db = setup(t);
  const f = await fixture(db, { plan: "pro" });
  const extraUser = randomUUID();
  const version = await seedPipelineVersion(db, { projectId: f.projectId, version: 1, nodes: ["plan"], gates: [], createdBy: f.userId });
  const runData = { boardItemId: f.boardItemId, versionId: version.id, node: "plan" };
  const changes = { where: { userId: f.userId }, orderBy: { at: "asc" }, select: { plan: true, source: true } } as const;
  try {
    const before = await db.pipelineRun.create({ data: runData });
    assert.equal(await db.usageRunPlan.findUnique({ where: { runId: before.id } }), null);
    assert.deepEqual(await db.usagePlanChange.findMany(changes), []);
    const captured = await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL stagekeeper.capture_usage = 'on'`;
      await tx.user.create({ data: { id: extraUser, githubId: -Math.floor(Math.random() * 2_000_000_000), login: extraUser } });
      assert.deepEqual(await tx.usagePlanChange.findMany({ ...changes, where: { userId: extraUser } }), [
        { plan: "free", source: "default" },
      ]);

      await tx.subscription.update({ where: { userId: f.userId }, data: { plan: "pro", note: "fixture" } });
      assert.deepEqual(await tx.usagePlanChange.findMany(changes), []);
      await tx.subscription.update({ where: { userId: f.userId }, data: { source: "polar" } });
      const run = await tx.pipelineRun.create({ data: { ...runData, startedBy: f.userId } });
      await tx.subscription.delete({ where: { userId: f.userId } });
      assert.deepEqual(await tx.usagePlanChange.findMany(changes), [
        { plan: "pro", source: "polar" }, { plan: "free", source: "default" },
      ]);
      assert.deepEqual(await tx.usageRunPlan.findUnique({ where: { runId: run.id } }), { runId: run.id, plan: "pro", at: run.createdAt });
      return run;
    });

    const rollback = new Error("roll back usage observation fixture");
    await assert.rejects(db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL stagekeeper.capture_usage = 'on'`;
      await tx.$executeRaw`ALTER TABLE "UsagePlanChange" ADD CONSTRAINT usage_plan_test_write_failure CHECK (plan <> 'max') NOT VALID`;
      await tx.subscription.create({ data: { userId: f.userId, plan: "max" } });
      assert.equal((await tx.subscription.findUniqueOrThrow({ where: { userId: f.userId } })).plan, "max");
      assert.equal((await tx.usagePlanChange.findMany(changes)).length, 2);
      const run = await tx.pipelineRun.create({ data: runData });
      assert.equal((await tx.usageRunPlan.findUniqueOrThrow({ where: { runId: run.id } })).plan, "max");
      throw rollback;
    }), error => error === rollback);
    assert.equal(await db.subscription.findUnique({ where: { userId: f.userId } }), null);
    assert.equal(await db.usageRunPlan.count({ where: { run: { boardItemId: f.boardItemId } } }), 1);
    await db.pipelineRun.delete({ where: { id: captured.id } });
    assert.equal(await db.usageRunPlan.findUnique({ where: { runId: captured.id } }), null);
    await db.user.delete({ where: { id: f.userId } });
    assert.deepEqual(await db.usagePlanChange.findMany(changes), []);
  } finally {
    await db.user.deleteMany({ where: { id: { in: [f.userId, extraUser] } } });
  }
});

it("removes expired retention fixtures without removing surviving or source rows", capture, async t => {
  const db = setup(t);
  const f = await fixture(db);
  const version = await seedPipelineVersion(db, { projectId: f.projectId, version: 1, nodes: ["plan"], gates: [], createdBy: f.userId });
  try {
    const rollback = new Error("roll back retention fixture");
    await assert.rejects(db.$transaction(async tx => {
      const now = Date.now();
      const oldAt = new Date(now - 91 * dayMs);
      const freshAt = new Date(now - 89 * dayMs);
      const expired = eventDigest(randomUUID());
      const active = eventDigest(randomUUID());
      const run = await tx.pipelineRun.create({ data: { boardItemId: f.boardItemId, versionId: version.id, node: "plan" } });
      await tx.usageReceipt.createMany({ data: [
        { digest: expired, expiresAt: new Date(now - 1000) },
        { digest: active, expiresAt: new Date(now + 60_000) },
      ] });
      const dimensions = { name: "setup_attempted", screen: "settings", detail: "register", count: 1, seconds: 0 };
      const stale = { ...dimensions, day: koreaDay(new Date(now - 500 * dayMs)) };
      const recent = { ...dimensions, day: koreaDay(new Date(now - 370 * dayMs)) };
      await tx.usageDaily.createMany({ data: [stale, recent] });
      await tx.usageAccountDay.createMany({ data: [
        { userId: f.userId, kind: "connected", at: oldAt, day: koreaDay(oldAt) },
        { userId: f.userId, kind: "connected", at: freshAt, day: koreaDay(freshAt) },
      ] });
      await tx.usagePlanChange.createMany({ data: [
        { userId: f.userId, plan: "pro", source: "manual", at: oldAt },
        { userId: f.userId, plan: "max", source: "manual", at: freshAt },
      ] });
      await tx.usageRunPlan.create({ data: { runId: run.id, plan: "pro", at: oldAt } });

      await tx.$queryRaw`SELECT * FROM prune_usage_measurements()`;
      assert.deepEqual((await tx.usageReceipt.findMany({ where: { digest: { in: [expired, active] } } })).map(row => row.digest), [active]);
      assert.deepEqual((await tx.usageDaily.findMany({ where: { ...dimensions, day: { in: [stale.day, recent.day] } } })).map(row => row.day), [recent.day]);
      assert.deepEqual((await tx.usageAccountDay.findMany({ where: { userId: f.userId } })).map(row => row.at), [freshAt]);
      assert.deepEqual((await tx.usagePlanChange.findMany({ where: { userId: f.userId } })).map(row => row.at), [freshAt]);
      assert.equal(await tx.usageRunPlan.count({ where: { runId: run.id } }), 0);
      assert.equal(await tx.pipelineRun.count({ where: { id: run.id } }), 1);
      throw rollback;
    }), error => error === rollback);
    assert.equal(await db.usageAccountDay.count({ where: { userId: f.userId } }), 0);
  } finally {
    await db.user.deleteMany({ where: { id: f.userId } });
  }
});
