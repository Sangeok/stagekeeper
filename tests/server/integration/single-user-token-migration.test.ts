import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { it } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import type { SelectionContext, SelectionDecision } from "../../../packages/app-core/pipeline/work-selection.mjs";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { agentNext, createNextDeps } from "../../../src/server/agents/api";
import { allowModelRetry, assignmentContext, createBoardService } from "../../../src/server/pipeline/api";
import { runRunnerOp } from "../../../src/server/runners/api";
import { testDatabaseUrl } from "./support";

type PgConnection = { connect(): Promise<void>; end(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };
const { Client }: { Client: new (options: { connectionString: string }) => PgConnection } = createRequire(import.meta.url)("pg");

const MIGRATION = "20261205090000_single_user_token";
const SESSION = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const STOPPED = "The selected role stopped before completing the step.";
const directory = new URL("../../../prisma/migrations/", import.meta.url);

async function beforeSingleUserToken(work: (scratch: { db: PgConnection; migrate: () => Promise<void>; currentClient: () => Promise<PrismaClient> }) => Promise<void>) {
  const db = new Client({ connectionString: testDatabaseUrl() });
  const schema = `single_user_token_${randomUUID().replace(/-/g, "")}`;
  let scoped: PrismaClient | undefined;
  await db.connect();
  const previousPath = (await db.query("SHOW search_path")).rows[0].search_path;
  try {
    await db.query(`CREATE SCHEMA "${schema}"`); await db.query(`SET search_path TO "${schema}"`);
    const names = readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
    const cutoff = names.indexOf(MIGRATION);
    assert.equal(cutoff, 38);
    const apply = async (name: string) => { await db.query(readFileSync(new URL(name + "/migration.sql", directory), "utf8")); };
    for (const name of names.slice(0, cutoff)) await apply(name);
    assert.deepEqual((await db.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND ((table_name = 'UserToken' AND column_name = 'sessionApprovals')
        OR (table_name = 'PipelineVersion' AND column_name = 'recipePins'))`)).rows, []);
    await db.query(`
      INSERT INTO "User" (id,"githubId",login) VALUES ('u',-3,'single-token-owner');
      INSERT INTO "Subscription" (id,"userId",plan,"updatedAt") VALUES ('s','u','pro',CURRENT_TIMESTAMP);
      INSERT INTO "Project" (id,slug,name,"repoOwner",repo,branch,"ownerUserId") VALUES ('p1','p1','retired holder','owner','one','main','u'), ('p2','p2','user holder','owner','two','main','u');
      INSERT INTO "UserToken" (id,"userId",hash,label) VALUES ('hu','u','hu-hash','laptop');
      INSERT INTO "ProjectToken" (id,"projectId",hash,label) VALUES ('hs','p1','hs-hash','agent');
    `);
    let migrated = false;
    await work({ db, migrate: async () => {
      assert.equal(migrated, false);
      await apply(MIGRATION);
      migrated = true;
    }, currentClient: async () => {
      assert.ok(migrated, "Apply and verify the target migration before invoking current runtime");
      assert.equal(scoped, undefined);
      for (const name of names.slice(cutoff + 1)) await apply(name);
      scoped = new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl(), options: "-c search_path=" + schema }, { schema }) });
      return scoped;
    } });
  } finally {
    await scoped?.$disconnect();
    await db.query("SELECT set_config('search_path', $1, false)", [previousPath]);
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.end();
  }
}

async function seedLegacyAssignment(db: PgConnection) {
  // Seed historical rows without loading them through the current generated client.
  await db.query(`
    INSERT INTO "Workspace" (id,"projectId","wsId",path,agent,verify,"readOnly")
      VALUES ('workspace','p1','app','.','dev',ARRAY['npm test'],ARRAY[]::text[]);
    INSERT INTO "BacklogItem" (id,"projectId",key,title,area,source)
      VALUES ('backlog','p1','K-1','Form','web','Issue #20: broken submit');
    INSERT INTO "Pipeline" (id,"projectId",name,"createdBy") VALUES ('pipeline','p1','Default','u');
    UPDATE "Project" SET "defaultPipelineId" = 'pipeline' WHERE id = 'p1';
    INSERT INTO "PipelineDefinition" (id,"pipelineId",version,steps,gates,"createdBy")
      VALUES ('definition','pipeline',1,ARRAY['assign-work','plan','implement','accept'],ARRAY[]::text[],'u');
    INSERT INTO "PipelineVersion" (id,"projectId","pipelineId",version,nodes,gates,format,"createdBy")
      VALUES ('version','p1','pipeline',1,ARRAY['assign-work','plan','implement','accept'],ARRAY[]::text[],'slots-v1','u');
    INSERT INTO "PipelineWorkRun" (id,"projectId","versionId",node,"entryId","inputKey")
      VALUES ('work','p1','version','assign-work','entry','legacy-input');
  `);
  return { runId: "work", entryId: "entry", slotId: "assign-work" };
}

const rowsOf = async (db: PgConnection, table: string, ids: string[]) =>
  (await db.query(`SELECT to_jsonb(t) AS row FROM "${table}" t WHERE id = ANY($1) ORDER BY id`, [ids])).rows;

const assignmentRecord = (context: SelectionContext): SelectionDecision => ({ contextKey: context.contextKey, policy: context.policy,
  criterion: "Oldest eligible item", readiness: "Source and workspace confirmed", assignmentReason: "Owns the root workspace", uncertainties: [],
  evidence: [{ key: "K-1", quote: "Issue #20: broken submit" }], comparisons: [] });

it("keeps existing user tokens off for session approvals, defaults new ones on and frees runners held by retired tokens", () => beforeSingleUserToken(async ({ db, migrate, currentClient }) => {
  await db.query(`
    INSERT INTO "Runner" ("projectId",session,"tokenId",mode,host,state,"startedAt","seenAt") VALUES
      ('p1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','hs','session','old-pc','idle',clock_timestamp() AT TIME ZONE 'UTC',clock_timestamp() AT TIME ZONE 'UTC'),
      ('p2','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','hu','session','pc','idle',clock_timestamp() AT TIME ZONE 'UTC',clock_timestamp() AT TIME ZONE 'UTC');
  `);
  const start = { op: "start" as const, session: SESSION, mode: "session" as const, host: "pc", branch: null, permission: null, autostart: false, takeover: false };
  assert.deepEqual((await db.query(`SELECT "tokenId",state FROM "Runner" WHERE "projectId" = 'p1'`)).rows,
    [{ tokenId: "hs", state: "idle" }]);
  const keptRunner = (await db.query(`SELECT to_jsonb(r) AS row FROM "Runner" r WHERE "projectId" = 'p2'`)).rows;
  await migrate();
  const existing = (await db.query(`SELECT "sessionApprovals","parentTokenId" FROM "UserToken" WHERE id = 'hu'`)).rows[0];
  assert.deepEqual([existing.sessionApprovals, existing.parentTokenId], [false, null]);
  await db.query(`INSERT INTO "UserToken" (id,"userId",hash,label) VALUES ('fresh','u','fresh-hash','new device')`);
  assert.equal((await db.query(`SELECT "sessionApprovals" FROM "UserToken" WHERE id = 'fresh'`)).rows[0].sessionApprovals, true);
  assert.deepEqual((await db.query(`SELECT "projectId" FROM "Runner" ORDER BY "projectId"`)).rows.map((row) => row.projectId), ["p2"]);
  assert.deepEqual((await db.query(`SELECT to_jsonb(r) AS row FROM "Runner" r WHERE "projectId" = 'p2'`)).rows, keptRunner);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "ProjectToken" WHERE id = 'hs'`)).rows[0].count, 1);
  const scoped = await currentClient();
  assert.equal((await scoped.userToken.create({ data: { userId: "u", hash: "prisma-hash", label: "prisma default" }, select: { sessionApprovals: true } })).sessionApprovals, true);
  const blocked = await runRunnerOp(scoped, { projectId: "p2", tokenId: "hu", request: start });
  assert.equal(!blocked.ok && blocked.code, "RUNNER_BUSY");
  const started = await runRunnerOp(scoped, { projectId: "p1", tokenId: "hu", request: start });
  assert.deepEqual(started, { ok: true, body: { ok: true, paused: false } });
  assert.equal((await scoped.runner.findUniqueOrThrow({ where: { projectId: "p1" } })).tokenId, "hu");
}));

it("settles live model attempts held by retired tokens as failed so the web retry continues the step, and keeps user-token and settled attempts", () => beforeSingleUserToken(async ({ db, migrate, currentClient }) => {
  const entry = await seedLegacyAssignment(db);
  await db.query(`
    INSERT INTO "ModelAttempt" (id,"projectId","requestId","tokenId","proofHash",session,host,"ownerClient","ownerMode","runKind","runId","entryId",
      slot,actor,round,client,state,revision,"expiresAt","endedAt",reason,"parentId")
    SELECT id, project, id, token, 'proof', $1, host, 'claude', 'foreground', kind, run, entry, slot, actor, 'entry',
      'claude', state, 1, CURRENT_TIMESTAMP + INTERVAL '20 minutes', ended, reason, parent
    FROM (VALUES
      ('retired-parent','p1','hs','old-pc','work',$2,$3,$4,'main-loop','running',NULL::timestamp,NULL,NULL),
      ('retired-child','p1','hs','old-pc','work',$2,$3,$4,'work-assigner','uncertain',CURRENT_TIMESTAMP,'Role completion could not be confirmed. Settle the local session before retrying.','retired-parent'),
      ('retired-reserved','p1','hs','old-pc','item','item-run','item-entry','implement','dev','reserved',NULL,NULL,NULL),
      ('retired-done','p1','hs','old-pc','work',$2,$3,$4,'work-discoverer','done',CURRENT_TIMESTAMP,NULL,NULL),
      ('user-running','p2','hu','pc','work','p2-run',$3,$4,'main-loop','running',NULL,NULL,NULL)
    ) AS before(id,project,token,host,kind,run,entry,slot,actor,state,ended,reason,parent)
  `, [SESSION, entry.runId, entry.entryId, entry.slotId]);
  assert.deepEqual((await db.query(`SELECT state,"endedAt",revision FROM "ModelAttempt" WHERE id = 'retired-parent'`)).rows,
    [{ state: "running", endedAt: null, revision: 1 }]);
  const kept = await rowsOf(db, "ModelAttempt", ["retired-done", "user-running"]);

  await migrate();

  const settled = (await db.query(`SELECT id, state, "endedAt" IS NOT NULL AS ended, reason, revision FROM "ModelAttempt" WHERE id = ANY($1) ORDER BY id`, [["retired-child", "retired-parent", "retired-reserved"]])).rows;
  assert.deepEqual(settled, ["retired-child", "retired-parent", "retired-reserved"].map((id) => ({ id, state: "failed", ended: true, reason: STOPPED, revision: 1 })));
  assert.deepEqual(await rowsOf(db, "ModelAttempt", ["retired-done", "user-running"]), kept);
  const scoped = await currentClient();
  assert.deepEqual(await allowModelRetry(scoped, "p2", "u", "user-running", 1, null), { ok: false, reason: "Only a settled failed attempt can be retried." });
  assert.deepEqual(await rowsOf(db, "ModelAttempt", ["retired-done", "user-running"]), kept);
  assert.deepEqual(await allowModelRetry(scoped, "p1", "u", "retired-parent", 1, null), { ok: true });
  const retried = await scoped.modelAttempt.findUniqueOrThrow({ where: { id: "retired-parent" } });
  assert.deepEqual([retried.state, retried.revision], ["retry", 2]);
}));

it("closes open assignment runs held by retired tokens so a user token opens a fresh one and assigns, and keeps user-token runs open", () => beforeSingleUserToken(async ({ db, migrate, currentClient }) => {
  const entry = await seedLegacyAssignment(db);
  const retired = "retired-assignment", userRuns = ["user-assignment", "user-dev"];
  await db.query(`INSERT INTO "AgentRun" (id,"projectId",agent,key,"tokenId","stepId","workRunId","workEntryId")
    VALUES ($1,'p1','work-assigner',NULL,'hs','start',$2,$3),
      ('user-assignment','p2','work-assigner',NULL,'hu','start',NULL,NULL),
      ('user-dev','p2','dev','K-9','hu','plan',NULL,NULL)`, [retired, entry.runId, entry.entryId]);
  assert.deepEqual((await db.query(`SELECT "tokenId","closedAt" FROM "AgentRun" WHERE id = $1`, [retired])).rows,
    [{ tokenId: "hs", closedAt: null }]);
  const kept = await rowsOf(db, "AgentRun", userRuns);

  await migrate();

  assert.notEqual((await db.query(`SELECT "closedAt" FROM "AgentRun" WHERE id = $1`, [retired])).rows[0].closedAt, null);
  assert.deepEqual(await rowsOf(db, "AgentRun", userRuns), kept);
  const scoped = await currentClient();
  const board = createBoardService(scoped);
  await scoped.template.create({ data: { lang: "en", path: "agents/pm.md", body: "# Work\n## step:start   requires: can-propose\nnext: done\n\nChoose work.\n" } });
  const opened = await agentNext(createNextDeps(scoped), { projectId: "p1", tokenId: "hu" }, { agent: "work-assigner", entry });
  assert.ok(opened.ok && !opened.item.done, JSON.stringify(opened));
  if (!opened.ok || opened.item.done) throw new Error("No receipt");
  const fresh = await scoped.agentRun.findUniqueOrThrow({ where: { id: opened.item.receipt.runId } });
  assert.notEqual(fresh.id, retired);
  assert.deepEqual([fresh.tokenId, fresh.closedAt, fresh.workRunId, fresh.workEntryId], ["hu", null, entry.runId, entry.entryId]);
  const context = await assignmentContext(scoped, "p1", fresh.id);
  assert.ok(context.ok);
  const input = { key: "K-1", agent: "dev", reason: "Issue #20: broken submit", assignmentRunId: fresh.id, selectionDecision: assignmentRecord(context.item) };
  const refused = await board.propose("p1", input, { actor: "agent", actorRef: "token:hs" });
  assert.deepEqual(refused, { ok: false, reason: "This assignment run is no longer current." });
  assert.equal(await scoped.boardItem.count({ where: { projectId: "p1" } }), 0);
  const assigned = await board.propose("p1", input, { actor: "agent", actorRef: "token:hu" });
  assert.ok(assigned.ok, JSON.stringify(assigned));
}));
