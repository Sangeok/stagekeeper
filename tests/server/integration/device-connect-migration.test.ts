import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { it } from "node:test";
import { testDatabaseUrl } from "./support";

type PgConnection = { connect(): Promise<void>; end(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };
const { Client }: { Client: new (options: { connectionString: string }) => PgConnection } = createRequire(import.meta.url)("pg");

const MIGRATION = "20261206090000_device_connect";
const directory = new URL("../../../prisma/migrations/", import.meta.url);

async function beforeDeviceConnect(work: (db: PgConnection, migrate: () => Promise<unknown>) => Promise<void>) {
  const db = new Client({ connectionString: testDatabaseUrl() });
  const schema = `device_connect_${randomUUID().replace(/-/g, "")}`;
  await db.connect();
  const previousPath = (await db.query("SHOW search_path")).rows[0].search_path;
  try {
    await db.query(`CREATE SCHEMA "${schema}"`); await db.query(`SET search_path TO "${schema}"`);
    const previous = readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name < MIGRATION).map((entry) => entry.name).sort();
    assert.equal(previous.length, 39);
    for (const name of previous) await db.query(readFileSync(new URL(`${name}/migration.sql`, directory), "utf8"));
    await db.query(`
      INSERT INTO "User" (id,"githubId",login) VALUES ('u',-4,'device-owner');
      INSERT INTO "UserToken" (id,"userId",hash,label,"sessionApprovals") VALUES ('existing','u','existing-hash','laptop',false);
      INSERT INTO "RequestRateWindow" (scope,"subjectId","ownerUserId","projectId","startedAt",count) VALUES ('account','u','u',NULL,CURRENT_TIMESTAMP,3);
    `);
    await work(db, () => db.query(readFileSync(new URL(`${MIGRATION}/migration.sql`, directory), "utf8")));
  } finally {
    await db.query("SELECT set_config('search_path', $1, false)", [previousPath]);
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.end();
  }
}

const insertRequest = (db: PgConnection, id: string, values: Record<string, unknown> = {}) => {
  const row = { id, code: id.toUpperCase(), secretHash: `${id}-hash`, deviceName: "pc", deviceOs: "linux", clientKey: "client", expiresAt: new Date(Date.now() + 600_000), ...values };
  const columns = Object.keys(row);
  return db.query(`INSERT INTO "DeviceConnectRequest" (${columns.map((column) => `"${column}"`).join(",")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(",")})`, Object.values(row));
};

it("adds an empty device OS to existing user tokens and keeps their other columns", () => beforeDeviceConnect(async (db, migrate) => {
  const before = (await db.query(`SELECT to_jsonb(t) AS row FROM "UserToken" t WHERE id = 'existing'`)).rows[0].row as Record<string, unknown>;

  await migrate();

  const after = (await db.query(`SELECT to_jsonb(t) AS row FROM "UserToken" t WHERE id = 'existing'`)).rows[0].row as Record<string, unknown>;
  assert.deepEqual(after, { ...before, deviceOs: null });
  await db.query(`INSERT INTO "UserToken" (id,"userId",hash,label,"deviceOs") VALUES ('connected','u','connected-hash','studio','macos')`);
  await assert.rejects(db.query(`INSERT INTO "UserToken" (id,"userId",hash,label,"deviceOs") VALUES ('odd','u','odd-hash','odd','darwin')`));
}));

it("creates connect requests that start pending, hold unique codes and secrets, and follow their user and token", () => beforeDeviceConnect(async (db, migrate) => {
  await migrate();

  await insertRequest(db, "waiting");
  const waiting = (await db.query(`SELECT state, "createdAt" IS NOT NULL AS created, "polledAt", "decidedAt", "userId", "tokenId" FROM "DeviceConnectRequest" WHERE id = 'waiting'`)).rows[0];
  assert.deepEqual(waiting, { state: "pending", created: true, polledAt: null, decidedAt: null, userId: null, tokenId: null });
  await assert.rejects(insertRequest(db, "same-code", { code: "WAITING" }));
  await assert.rejects(insertRequest(db, "same-secret", { secretHash: "waiting-hash" }));
  await db.query(`INSERT INTO "UserToken" (id,"userId",hash,label,"deviceOs") VALUES ('issued','u','issued-hash','pc','linux')`);
  await insertRequest(db, "received", { state: "received", userId: "u", decidedAt: new Date(), tokenId: "issued" });
  await assert.rejects(insertRequest(db, "second-holder", { state: "received", userId: "u", decidedAt: new Date(), tokenId: "issued" }));

  await db.query(`DELETE FROM "UserToken" WHERE id = 'issued'`);
  assert.equal((await db.query(`SELECT "tokenId" FROM "DeviceConnectRequest" WHERE id = 'received'`)).rows[0].tokenId, null);
  await db.query(`DELETE FROM "User" WHERE id = 'u'`);
  assert.deepEqual((await db.query(`SELECT id FROM "DeviceConnectRequest" ORDER BY id`)).rows.map((row) => row.id), ["waiting"]);
}));

it("refuses an unknown state or OS and a decision without its user and time", () => beforeDeviceConnect(async (db, migrate) => {
  await migrate();

  for (const [id, values] of [
    ["unknown-state", { state: "expired" }],
    ["unknown-os", { deviceOs: "darwin" }],
    ["pending-with-user", { userId: "u" }],
    ["allowed-without-user", { state: "allowed", decidedAt: new Date() }],
    ["denied-without-time", { state: "denied", userId: "u" }],
  ] as const) await assert.rejects(insertRequest(db, id, values), id);
  for (const [id, values] of [["allowed", { state: "allowed", userId: "u", decidedAt: new Date() }], ["windows", { deviceOs: "windows" }]] as const) await insertRequest(db, id, values);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "DeviceConnectRequest"`)).rows[0].count, 2);
}));

it("accepts a per-user connect-code request window beside the existing account and project windows", () => beforeDeviceConnect(async (db, migrate) => {
  await migrate();

  await db.query(`INSERT INTO "RequestRateWindow" (scope,"subjectId","ownerUserId","projectId","startedAt",count) VALUES ('connect-code','u','u',NULL,CURRENT_TIMESTAMP,1)`);
  await db.query(`INSERT INTO "Project" (id,slug,name,"repoOwner",repo,branch,"ownerUserId") VALUES ('p','p','p','owner','repo','main','u')`);
  await db.query(`INSERT INTO "RequestRateWindow" (scope,"subjectId","ownerUserId","projectId","startedAt",count) VALUES ('project','p','u','p',CURRENT_TIMESTAMP,1)`);
  for (const values of ["('connect-code','other','u',NULL,CURRENT_TIMESTAMP,1)", "('connect-code','p','u','p',CURRENT_TIMESTAMP,1)", "('unknown','u','u',NULL,CURRENT_TIMESTAMP,1)"]) {
    await assert.rejects(db.query(`INSERT INTO "RequestRateWindow" (scope,"subjectId","ownerUserId","projectId","startedAt",count) VALUES ${values}`), values);
  }
  assert.deepEqual((await db.query(`SELECT scope, count FROM "RequestRateWindow" ORDER BY scope`)).rows, [
    { scope: "account", count: 3 }, { scope: "connect-code", count: 1 }, { scope: "project", count: 1 },
  ]);
}));
