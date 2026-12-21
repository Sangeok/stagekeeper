import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { it, type TestContext } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { runLocalRetention } from "../../../src/server/admin/api";
import { serveAdmin } from "../../../src/server/admin/handler";
import { testDatabaseUrl } from "./support";

type SqlConnection = { connect(): Promise<void>; end(): Promise<void>; query(sql: string): Promise<unknown> };
const { Client }: { Client: new (options: { connectionString: string }) => SqlConnection } = createRequire(import.meta.url)("pg");
const migrations = new URL("../../../prisma/migrations/", import.meta.url);
const day = 86_400_000;
const stamp = new Date("2026-12-13T09:00:00.000Z");
const shift = (ms: number) => new Date(stamp.getTime() + ms);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const origin = "http://127.0.0.1:54738";

async function fixture(t: TestContext) {
  const connectionString = testDatabaseUrl();
  const schema = "admin_retention_" + randomUUID().replaceAll("-", "");
  const previousEnv = process.env;
  const raw = new Client({ connectionString });
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString, options: "-c search_path=" + schema }, { schema }) });
  const timed = db.$extends({ query: { async $queryRaw({ args, query }) {
    if (JSON.stringify(args).includes("clock_timestamp")) return [{ now: stamp }];
    return query(args);
  } } }) as unknown as PrismaClient;
  let created = false;
  process.env = { ...previousEnv, DATABASE_URL: connectionString, ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin };
  delete process.env.ADMIN_LOCAL_RETENTION;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  await raw.connect();
  t.after(async () => {
    process.env = previousEnv;
    try {
      await db.$disconnect();
      if (created) await raw.query('DROP SCHEMA "' + schema + '" CASCADE');
    } finally {
      await raw.end();
    }
  });
  await raw.query('CREATE SCHEMA "' + schema + '"');
  created = true;
  await raw.query('SET search_path TO "' + schema + '"');
  for (const dir of readdirSync(migrations, { withFileTypes: true }).filter(dir => dir.isDirectory()).map(dir => dir.name).sort())
    await raw.query(readFileSync(new URL(dir + "/migration.sql", migrations), "utf8"));

  const cutoff = -90 * day;
  const active = await db.user.create({ data: { login: "synthetic-active", githubId: -1 } });
  const expired = await db.user.create({ data: { login: "synthetic-expired", githubId: -2 } });
  await db.accountDeletionGrant.createMany({ data: [
    { userId: active.id, digest: hash(randomUUID()), memberActionVersion: 0, issuedAt: shift(-1000), expiresAt: shift(1) },
    { userId: expired.id, digest: hash(randomUUID()), memberActionVersion: 0, issuedAt: shift(-1000), expiresAt: stamp },
  ] });
  await db.accountDeletion.createMany({ data: [
    { githubIdHash: hash(randomUUID()), deletedAt: shift(-365 * day - 1) },
    { githubIdHash: hash(randomUUID()), deletedAt: shift(-365 * day) },
  ] });
  const oldTicket = await db.adminChangeTicket.create({ data: {
    id: randomUUID(), operatorId: 1, sessionProof: hash(randomUUID()), stateProof: hash(randomUUID()), intentProof: hash(randomUUID()),
    action: "member_sessions_end", reasonCode: "security", targetKind: "member", targetMemberId: active.id,
    createdAt: shift(cutoff - 1), expiresAt: shift(cutoff + 300_000),
  } });
  const kept = await db.adminChangeTicket.create({ data: {
    ...oldTicket, id: randomUUID(), state: "applied", appliedAt: shift(cutoff), affected: 0, expiresAt: shift(cutoff + 300_000),
  } });
  const anchored = await db.adminAccessLog.create({ data: {
    requestId: randomUUID(), action: "changes/apply", status: 409, changeTicketId: oldTicket.id, at: shift(cutoff),
  } });
  await db.adminAccessLog.createMany({ data: [
    { requestId: randomUUID(), action: "retention/prune", status: 200, affected: 0, at: shift(cutoff - 1) },
    { requestId: randomUUID(), action: "access", status: 403, at: shift(cutoff - 1) },
  ] });
  const agedNotice = randomUUID();
  const retainedNotice = randomUUID();
  await db.serviceNotice.createMany({ data: [
    { id: agedNotice, surface: "projects" as const, createdAt: shift(cutoff - 1) },
    { id: retainedNotice, surface: "devices" as const, createdAt: shift(cutoff) },
  ].map(row => ({
    ...row, kind: "announcement", title: "Service update", message: "The fixture window is set.",
    visibleFrom: row.createdAt, startsAt: row.createdAt, endsAt: new Date(row.createdAt.getTime() + day), createdBy: 1,
  })) });
  await db.serviceDisplaySetting.create({ data: {
    key: "project_guide", value: "guide_on", previousValue: "guide_off", revision: 1, updatedAt: shift(cutoff - day),
  } });
  return { db, timed, active, expired, oldTicket, kept, anchored, agedNotice, retainedNotice };
}

it("returns only the retention read contract to a signed audit reader", async t => {
  const f = await fixture(t);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  process.env.ADMIN_VERIFY_KEY = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const token = randomBytes(32).toString("base64url");
  await f.db.adminOperator.create({ data: { githubId: 1, active: true, permissions: ["audit.read"] } });
  await f.db.adminSession.create({ data: {
    digest: hash(token), operatorId: 1, verified: true, touchedAt: stamp, expiresAt: shift(60_000),
  } });
  function request(input: unknown) {
    const path = "/api/admin/v1/settings/retention";
    const timestamp = String(Date.now());
    const nonce = randomUUID();
    const body = JSON.stringify(input);
    const proof = sign(null, Buffer.from([
      "stagekeeper-admin-v1", "local", origin, "POST", path, timestamp, nonce, hash(token), hash(body),
    ].join("\n")), privateKey).toString("base64url");
    return new Request(origin + path, { method: "POST", body, headers: {
      host: new URL(origin).host, "x-admin-time": timestamp, "x-admin-proof": proof, "x-admin-nonce": nonce, "x-admin-session": token,
    } });
  }
  const response = await serveAdmin(request({}), f.timed);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    version: 1, asOf: stamp.toISOString(), policyHistory: [
      { key: "local_admin", date: "2026-12-13" }, { key: "billing_gate", date: "2026-12-12" },
      { key: "account_deletion", date: "2026-12-11" },
    ],
    pending: { audits: 2, tickets: 1, grants: 1, deletionRecords: 1 }, lastPrunedAt: null,
  });
  assert.equal((await serveAdmin(request({ prune: true }), f.timed)).status, 400);
  await f.db.adminOperator.update({ where: { githubId: 1 }, data: { permissions: ["operators.manage"] } });
  assert.equal((await serveAdmin(request({}), f.timed)).status, 403);
  assert.equal(await f.db.adminChangeTicket.count(), 2);
});

it("prunes only expired records, keeps boundary links where present, and rolls back on failure", async t => {
  const f = await fixture(t);
  assert.equal(await runLocalRetention(f.timed, { prune: true }), null);
  const initial = await runLocalRetention(f.timed, { prune: false });
  assert.deepEqual(initial?.pending, { audits: 2, tickets: 1, grants: 1, deletionRecords: 1 });
  assert.equal(initial?.noticeCount, 1);
  assert.equal(await f.db.adminAccessLog.count(), 3);
  process.env.ADMIN_LOCAL_RETENTION = "1";
  await f.db.$executeRaw`CREATE FUNCTION retention_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'retention audit insert refused';
    END;
  $$`;
  await f.db.$executeRaw`CREATE TRIGGER retention_failure BEFORE INSERT ON "AdminAccessLog"
    FOR EACH ROW WHEN (NEW.action = 'retention/prune') EXECUTE FUNCTION retention_failure()`;
  await assert.rejects(runLocalRetention(f.timed, { prune: true }));
  const restored = await runLocalRetention(f.timed, { prune: false });
  assert.deepEqual(restored, initial);
  assert.equal((await f.db.adminAccessLog.findUniqueOrThrow({ where: { requestId: f.anchored.requestId } })).changeTicketId, f.oldTicket.id);
  assert.equal(await f.db.serviceNotice.count({ where: { id: f.agedNotice } }), 1);
  await f.db.$executeRaw`DROP TRIGGER retention_failure ON "AdminAccessLog"`;

  const result = await runLocalRetention(f.timed, { prune: true });
  assert(result && "removed" in result);
  assert.deepEqual(result.removed, { audits: 2, tickets: 1, grants: 1, deletionRecords: 1, notices: 1 });
  assert.equal(result.noticeCount, 0);
  assert.deepEqual(result.pending, { audits: 0, tickets: 0, grants: 0, deletionRecords: 0 });
  assert.equal(result.lastPrunedAt?.getTime(), stamp.getTime());
  assert.equal(await f.db.adminChangeTicket.count({ where: { id: f.kept.id, targetMemberId: f.active.id } }), 1);
  assert.equal((await f.db.adminAccessLog.findUniqueOrThrow({ where: { requestId: f.anchored.requestId } })).changeTicketId, null);
  assert.equal(await f.db.accountDeletionGrant.count({ where: { userId: f.expired.id } }), 0);
  assert.equal(await f.db.accountDeletionGrant.count({ where: { userId: f.active.id } }), 1);
  assert.equal(await f.db.accountDeletion.count(), 1);
  assert.equal(await f.db.serviceNotice.count({ where: { id: f.agedNotice } }), 0);
  assert.equal(await f.db.serviceNotice.count({ where: { id: f.retainedNotice } }), 1);
  assert.equal((await f.db.serviceDisplaySetting.findUniqueOrThrow({ where: { key: "project_guide" } })).previousValue, "guide_off");

  const again = await runLocalRetention(f.timed, { prune: true });
  assert(again && "removed" in again);
  assert.deepEqual(again.removed, { audits: 0, tickets: 0, grants: 0, deletionRecords: 0, notices: 0 });
  const audits = await f.db.adminAccessLog.findMany({
    where: { action: "retention/prune" }, select: { operatorId: true, status: true, affected: true },
    orderBy: { affected: "asc" },
  });
  assert.deepEqual(audits, [{ operatorId: null, status: 200, affected: 0 }, { operatorId: null, status: 200, affected: 6 }]);
});

it("refuses unsafe CLI arguments, hosting and pruning without an explicit local switch", () => {
  const database = testDatabaseUrl();
  for (const [args, changes] of [
    [["--unexpected"], { ADMIN_LOCAL_RETENTION: "1" }],
    [["--prune"], { ADMIN_LOCAL_RETENTION: "" }],
    [["--prune"], { ADMIN_REALM: "production", ADMIN_LOCAL_RETENTION: "1" }],
    [["--prune"], { VERCEL: "1", ADMIN_LOCAL_RETENTION: "1" }],
  ] as const) {
    const result = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/admin-retention-local.ts", ...args], {
      env: {
        ...process.env, DATABASE_URL: database, ADMIN_REALM: "local", ADMIN_SERVICE_ORIGIN: origin, ...changes,
      },
      encoding: "utf8", timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Usage:|requires a matching isolated local database/);
  }
});
