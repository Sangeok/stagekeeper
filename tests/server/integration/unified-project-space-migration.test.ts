import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { it } from "node:test";
import { Client } from "pg";
import { testDatabaseUrl } from "./support";

const directory = new URL("../../../prisma/migrations/", import.meta.url);
const migration = "20270102134300_project_space_read_floor";
const sql = (name: string) => readFileSync(new URL(name + "/migration.sql", directory), "utf8");

it("adds an empty directory and a null scope to a populated pre-A0 database without changing any project, artifact or receipt", async t => {
  const schema = "a0_migration_" + randomUUID().replaceAll("-", "");
  const db = new Client({ connectionString: testDatabaseUrl(), statement_timeout: 15_000 });
  await db.connect();
  t.after(async () => {
    try { await db.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); }
    finally { await db.end(); }
  });
  await db.query('CREATE SCHEMA "' + schema + '"');
  await db.query('SET search_path TO "' + schema + '"');
  const prior = readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name < migration)
    .map(entry => entry.name).sort();
  for (const name of prior) await db.query(sql(name));
  await db.query(`
    INSERT INTO "User" (id,"githubId",login) VALUES ('u',-1,'synthetic');
    INSERT INTO "Project" (id,slug,name,"repoOwner",repo,branch,"ownerUserId") VALUES ('p','p','Old','owner','repo','main','u');
    INSERT INTO "WorkflowWorkspace" VALUES ('w','u');
    INSERT INTO "WorkflowInstance" (id,"workspaceId","requestId",recipe,"recipeRevision",version,phase,"artifactVersion","reviewVersion","decisionVersion")
      VALUES ('r','w','request','release-announcement',1,3,'approved',1,2,3);
    INSERT INTO "WorkflowArtifact" VALUES ('r',1,'{"changes":[{"statement":"old input"}]}','exact approved text');
    INSERT INTO "WorkflowEntry" ("runId",version,"artifactVersion",contract,"contractRevision",actor,purpose,choice,"basedOnVersion") VALUES
      ('r',1,1,'announcement-draft',1,'local-composer','compose-draft','draft',NULL),
      ('r',2,1,'announcement-review',1,'u','record-review','pass',1),
      ('r',3,1,'announcement-approve-export',1,'u','download-text','approve',2)`);
  const records = async () => (await db.query(`SELECT
    to_jsonb(p) AS project, to_jsonb(w) AS workspace, to_jsonb(r)-'projectSpaceId' AS run, to_jsonb(a) AS artifact,
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.version) FROM "WorkflowEntry" e) AS receipts
    FROM "Project" p CROSS JOIN "WorkflowWorkspace" w CROSS JOIN "WorkflowInstance" r CROSS JOIN "WorkflowArtifact" a`)).rows;
  const before = await records();
  assert.equal(before.length, 1);
  assert.equal(before[0].receipts.length, 3);
  assert.equal(before[0].artifact.text, "exact approved text");
  await db.query(sql(migration));

  assert.deepEqual(await records(), before);
  assert.deepEqual((await db.query('SELECT "projectSpaceId" FROM "WorkflowInstance"')).rows, [{ projectSpaceId: null }]);
  assert.deepEqual((await db.query('SELECT id FROM "ProjectSpace"')).rows, []);
});
