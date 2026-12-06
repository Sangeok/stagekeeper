import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { it } from "node:test";
import { testDatabaseUrl } from "./support";

type PgConnection = { connect(): Promise<void>; end(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };
const { Client }: { Client: new (options: { connectionString: string }) => PgConnection } = createRequire(import.meta.url)("pg");

const MIGRATION = "20261206150000_drop_legacy_tokens";
const directory = new URL("../../../prisma/migrations/", import.meta.url);
const KEPT_TABLES = ["User", "Project", "UserToken"];

it("drops the retired project and owner token tables and keeps users, projects and user tokens", async () => {
  const db = new Client({ connectionString: testDatabaseUrl() });
  const schema = `legacy_token_drop_${randomUUID().replace(/-/g, "")}`;
  await db.connect();
  const previousPath = (await db.query("SHOW search_path")).rows[0].search_path;
  try {
    await db.query(`CREATE SCHEMA "${schema}"`); await db.query(`SET search_path TO "${schema}"`);
    const previous = readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name < MIGRATION).map((entry) => entry.name).sort();
    assert.equal(previous.length, 40);
    for (const name of previous) await db.query(readFileSync(new URL(`${name}/migration.sql`, directory), "utf8"));
    await db.query(`
      INSERT INTO "User" (id,"githubId",login) VALUES ('u',-5,'legacy-owner');
      INSERT INTO "Project" (id,slug,name,"repoOwner",repo,branch,"ownerUserId") VALUES ('p','p','p','owner','repo','main','u');
      INSERT INTO "ProjectToken" (id,"projectId",hash,label) VALUES ('hs','p','hs-hash','agent');
      INSERT INTO "OwnerToken" (id,"projectId","userId",hash,label) VALUES ('ho','p','u','ho-hash','owner');
      INSERT INTO "UserToken" (id,"userId",hash,label,"deviceOs") VALUES ('hu','u','hu-hash','laptop','macos');
    `);
    const kept = async () => {
      const rows: Record<string, unknown[]> = {};
      for (const table of KEPT_TABLES) rows[table] = (await db.query(`SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY id`)).rows;
      return rows;
    };
    const before = await kept();

    await db.query(readFileSync(new URL(`${MIGRATION}/migration.sql`, directory), "utf8"));

    assert.deepEqual((await db.query(`SELECT to_regclass('"ProjectToken"')::text AS project, to_regclass('"OwnerToken"')::text AS owner`)).rows[0], { project: null, owner: null });
    assert.deepEqual(await kept(), before);
  } finally {
    await db.query("SELECT set_config('search_path', $1, false)", [previousPath]);
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.end();
  }
});
