import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import pg from "pg";
import { testDatabaseUrl } from "./support";

it("backfills one permanent signup pass and grants one on insert without changing usage or rewarding repeat sign-in", async () => {
  const db = new pg.Client({ connectionString: testDatabaseUrl() });
  const schema = "reset_" + randomUUID().replaceAll("-", "");
  await db.connect();
  try {
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.query(`SET search_path TO "${schema}"`);
    await db.query(`
      CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "usageRunCount" INTEGER NOT NULL);
      INSERT INTO "User" VALUES ('existing', 12);
    `);
    await db.query(readFileSync(new URL("../../../prisma/migrations/20261212130000_usage_reset_passes/migration.sql", import.meta.url), "utf8"));
    await db.query(`INSERT INTO "User" ("id", "usageRunCount") VALUES ('new', 0)`);
    await db.query(`INSERT INTO "User" ("id", "usageRunCount") VALUES ('new', 0) ON CONFLICT ("id") DO UPDATE SET "usageRunCount" = 0`);
    const rows = (await db.query(`
      SELECT u."id", u."usageRunCount", p."source", p."expiresAt", p."usedAt"
      FROM "User" u JOIN "UsageResetPass" p ON p."userId" = u."id" ORDER BY u."id"
    `)).rows;
    const pass = { source: "signup", expiresAt: null, usedAt: null };
    assert.deepEqual(rows, [{ id: "existing", usageRunCount: 12, ...pass }, { id: "new", usageRunCount: 0, ...pass }]);
  } finally {
    await db.query("ROLLBACK");
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.end();
  }
});
