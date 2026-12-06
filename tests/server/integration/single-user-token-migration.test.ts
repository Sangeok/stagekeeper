import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { it } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import type { SelectionContext, SelectionDecision } from "../../../packages/app-core/pipeline/work-selection.mjs";
import { PrismaClient } from "../../../src/generated/prisma/client";
import { agentNext, createNextDeps } from "../../../src/server/agents/api";
import { allowModelRetry, assignmentContext, createBoardService, headFor } from "../../../src/server/pipeline/api";
import { runRunnerOp } from "../../../src/server/runners/api";
import { testDatabaseUrl } from "./support";

type PgConnection = { connect(): Promise<void>; end(): Promise<void>; query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };
const { Client }: { Client: new (options: { connectionString: string }) => PgConnection } = createRequire(import.meta.url)("pg");

const MIGRATION = "20261205090000_single_user_token";
const SESSION = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const STOPPED = "The selected role stopped before completing the step.";
const directory = new URL("../../../prisma/migrations/", import.meta.url);

async function beforeSingleUserToken(work: (scratch: { db: PgConnection; scoped: PrismaClient; migrate: () => Promise<unknown> }) => Promise<void>) {
  const db = new Client({ connectionString: testDatabaseUrl() });
  const schema = `single_user_token_${randomUUID().replace(/-/g, "")}`;
  const scoped = new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl(), options: `-c search_path=${schema}` }, { schema }) });
  await db.connect();
  const previousPath = (await db.query("SHOW search_path")).rows[0].search_path;
  try {
    await db.query(`CREATE SCHEMA "${schema}"`); await db.query(`SET search_path TO "${schema}"`);
    const previous = readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name < MIGRATION).map((entry) => entry.name).sort();
    assert.equal(previous.length, 38);
    for (const name of previous) await db.query(readFileSync(new URL(`${name}/migration.sql`, directory), "utf8"));
    await db.query(`
      INSERT INTO "User" (id,"githubId",login) VALUES ('u',-3,'single-token-owner');
      INSERT INTO "Subscription" (id,"userId",plan,"updatedAt") VALUES ('s','u','pro',CURRENT_TIMESTAMP);
      INSERT INTO "Project" (id,slug,name,"repoOwner",repo,branch,"ownerUserId") VALUES ('p1','p1','retired holder','owner','one','main','u'), ('p2','p2','user holder','owner','two','main','u');
      INSERT INTO "UserToken" (id,"userId",hash,label) VALUES ('hu','u','hu-hash','laptop');
      INSERT INTO "ProjectToken" (id,"projectId",hash,label) VALUES ('hs','p1','hs-hash','agent');
    `);
    await work({ db, scoped, migrate: () => db.query(readFileSync(new URL(`${MIGRATION}/migration.sql`, directory), "utf8")) });
  } finally {
    await scoped.$disconnect();
    await db.query("SELECT set_config('search_path', $1, false)", [previousPath]);
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.end();
  }
}

async function openAssignment(scoped: PrismaClient) {
  await scoped.workspace.create({ data: { projectId: "p1", wsId: "app", path: ".", agent: "dev", verify: ["npm test"], readOnly: [] } });
  await scoped.backlogItem.create({ data: { projectId: "p1", key: "K-1", title: "Form", area: "web", source: "Issue #20: broken submit" } });
  const head = await headFor(scoped, "p1");
  assert.ok(head.action === "dispatch" && head.agent === "work-assigner", JSON.stringify(head));
  return head.entry;
}

const rowsOf = async (db: PgConnection, table: string, ids: string[]) =>
  (await db.query(`SELECT to_jsonb(t) AS row FROM "${table}" t WHERE id = ANY($1) ORDER BY id`, [ids])).rows;

const assignmentRecord = (context: SelectionContext): SelectionDecision => ({ contextKey: context.contextKey, policy: context.policy,
  criterion: "Oldest eligible item", readiness: "Source and workspace confirmed", assignmentReason: "Owns the root workspace", uncertainties: [],
  evidence: [{ key: "K-1", quote: "Issue #20: broken submit" }], comparisons: [] });

it("keeps existing user tokens off for session approvals, defaults new ones on and frees runners held by retired tokens", () => beforeSingleUserToken(async ({ db, scoped, migrate }) => {
  await db.query(`
    INSERT INTO "Runner" ("projectId",session,"tokenId",mode,host,state,"startedAt","seenAt") VALUES
      ('p1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','hs','session','old-pc','idle',clock_timestamp() AT TIME ZONE 'UTC',clock_timestamp() AT TIME ZONE 'UTC'),
      ('p2','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','hu','session','pc','idle',clock_timestamp() AT TIME ZONE 'UTC',clock_timestamp() AT TIME ZONE 'UTC');
  `);
  const start = { op: "start" as const, session: SESSION, mode: "session" as const, host: "pc", branch: null, permission: null, autostart: false, takeover: false };
  const blocked = await runRunnerOp(scoped, { projectId: "p1", tokenId: "hu", request: start });
  assert.equal(!blocked.ok && blocked.code, "RUNNER_BUSY");
  const keptRunner = (await db.query(`SELECT to_jsonb(r) AS row FROM "Runner" r WHERE "projectId" = 'p2'`)).rows;
  await migrate();
  const existing = (await db.query(`SELECT "sessionApprovals","parentTokenId" FROM "UserToken" WHERE id = 'hu'`)).rows[0];
  assert.deepEqual([existing.sessionApprovals, existing.parentTokenId], [false, null]);
  await db.query(`INSERT INTO "UserToken" (id,"userId",hash,label) VALUES ('fresh','u','fresh-hash','new device')`);
  assert.equal((await db.query(`SELECT "sessionApprovals" FROM "UserToken" WHERE id = 'fresh'`)).rows[0].sessionApprovals, true);
  assert.equal((await scoped.userToken.create({ data: { userId: "u", hash: "prisma-hash", label: "prisma default" }, select: { sessionApprovals: true } })).sessionApprovals, true);
  assert.deepEqual((await db.query(`SELECT "projectId" FROM "Runner" ORDER BY "projectId"`)).rows.map((row) => row.projectId), ["p2"]);
  assert.deepEqual((await db.query(`SELECT to_jsonb(r) AS row FROM "Runner" r WHERE "projectId" = 'p2'`)).rows, keptRunner);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM "ProjectToken" WHERE id = 'hs'`)).rows[0].count, 1);
  const started = await runRunnerOp(scoped, { projectId: "p1", tokenId: "hu", request: start });
  assert.deepEqual(started, { ok: true, body: { ok: true, paused: false } });
  assert.equal((await scoped.runner.findUniqueOrThrow({ where: { projectId: "p1" } })).tokenId, "hu");
}));

it("settles live model attempts held by retired tokens as failed so the web retry continues the step, and keeps user-token and settled attempts", () => beforeSingleUserToken(async ({ db, scoped, migrate }) => {
  const entry = await openAssignment(scoped);
  const base = { projectId: "p1", tokenId: "hs", proofHash: "proof", session: SESSION, host: "old-pc", ownerClient: "claude", ownerMode: "foreground", client: "claude", revision: 1, expiresAt: new Date(Date.now() + 20 * 60_000) };
  const work = { runKind: "work", runId: entry.runId, entryId: entry.entryId, slot: entry.slotId, round: entry.entryId };
  await scoped.modelAttempt.create({ data: { ...base, ...work, id: "retired-parent", requestId: randomUUID(), actor: "main-loop", state: "running" } });
  await scoped.modelAttempt.createMany({ data: [
    { ...base, ...work, id: "retired-child", requestId: randomUUID(), actor: "work-assigner", parentId: "retired-parent", state: "uncertain", endedAt: new Date(), reason: "Role completion could not be confirmed. Settle the local session before retrying." },
    { ...base, id: "retired-reserved", requestId: randomUUID(), runKind: "item", runId: "item-run", entryId: "item-entry", slot: "implement", round: "item-entry", actor: "dev", state: "reserved" },
    { ...base, ...work, id: "retired-done", requestId: randomUUID(), actor: "work-discoverer", state: "done", endedAt: new Date() },
    { ...base, ...work, id: "user-running", requestId: randomUUID(), projectId: "p2", tokenId: "hu", runId: "p2-run", host: "pc", actor: "main-loop", state: "running" },
  ] });
  assert.deepEqual(await allowModelRetry(scoped, "p1", "u", "retired-parent", 1, null), { ok: false, reason: "Only a settled failed attempt can be retried." });
  const kept = await rowsOf(db, "ModelAttempt", ["retired-done", "user-running"]);

  await migrate();

  const settled = (await db.query(`SELECT id, state, "endedAt" IS NOT NULL AS ended, reason, revision FROM "ModelAttempt" WHERE id = ANY($1) ORDER BY id`, [["retired-child", "retired-parent", "retired-reserved"]])).rows;
  assert.deepEqual(settled, ["retired-child", "retired-parent", "retired-reserved"].map((id) => ({ id, state: "failed", ended: true, reason: STOPPED, revision: 1 })));
  assert.deepEqual(await rowsOf(db, "ModelAttempt", ["retired-done", "user-running"]), kept);
  assert.deepEqual(await allowModelRetry(scoped, "p1", "u", "retired-parent", 1, null), { ok: true });
  const retried = await scoped.modelAttempt.findUniqueOrThrow({ where: { id: "retired-parent" } });
  assert.deepEqual([retried.state, retried.revision], ["retry", 2]);
}));

it("closes open assignment runs held by retired tokens so a user token opens a fresh one and assigns, and keeps user-token runs open", () => beforeSingleUserToken(async ({ db, scoped, migrate }) => {
  const entry = await openAssignment(scoped);
  await scoped.template.create({ data: { lang: "en", path: "agents/pm.md", body: "# Work\n## step:start   requires: can-propose\nnext: done\n\nChoose work.\n" } });
  const retired = await scoped.agentRun.create({ data: { projectId: "p1", agent: "work-assigner", tokenId: "hs", stepId: "start", workRunId: entry.runId, workEntryId: entry.entryId } });
  const userRuns = await Promise.all([
    scoped.agentRun.create({ data: { projectId: "p2", agent: "work-assigner", tokenId: "hu", stepId: "start" } }),
    scoped.agentRun.create({ data: { projectId: "p2", agent: "dev", key: "K-9", tokenId: "hu", stepId: "plan" } }),
  ]);
  const board = createBoardService(scoped);
  const stale = await assignmentContext(scoped, "p1", retired.id);
  assert.ok(stale.ok);
  const refused = await board.propose("p1", { key: "K-1", agent: "dev", reason: "Issue #20", assignmentRunId: retired.id, selectionDecision: assignmentRecord(stale.item) }, { actor: "agent", actorRef: "token:hu" });
  assert.deepEqual(refused, { ok: false, reason: "This assignment run is no longer current." });
  const kept = await rowsOf(db, "AgentRun", userRuns.map((run) => run.id));

  await migrate();

  assert.notEqual((await scoped.agentRun.findUniqueOrThrow({ where: { id: retired.id } })).closedAt, null);
  assert.deepEqual(await rowsOf(db, "AgentRun", userRuns.map((run) => run.id)), kept);
  const opened = await agentNext(createNextDeps(scoped), { projectId: "p1", tokenId: "hu" }, { agent: "work-assigner", entry });
  assert.ok(opened.ok && !opened.item.done, JSON.stringify(opened));
  if (!opened.ok || opened.item.done) throw new Error("No receipt");
  const fresh = await scoped.agentRun.findUniqueOrThrow({ where: { id: opened.item.receipt.runId } });
  assert.notEqual(fresh.id, retired.id);
  assert.deepEqual([fresh.tokenId, fresh.closedAt, fresh.workRunId, fresh.workEntryId], ["hu", null, entry.runId, entry.entryId]);
  const context = await assignmentContext(scoped, "p1", fresh.id);
  assert.ok(context.ok);
  const assigned = await board.propose("p1", { key: "K-1", agent: "dev", reason: "Issue #20", assignmentRunId: fresh.id, selectionDecision: assignmentRecord(context.item) }, { actor: "agent", actorRef: "token:hu" });
  assert.ok(assigned.ok, JSON.stringify(assigned));
}));
