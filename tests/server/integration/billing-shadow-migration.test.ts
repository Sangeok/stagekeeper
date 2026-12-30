import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { testDatabaseUrl } from "./support";

const directory = new URL("../../../prisma/migrations/", import.meta.url);
const migration = "20261230120000_billing_shadow";
const sql = (name: string) => readFileSync(new URL(name + "/migration.sql", directory), "utf8");
const day = 86_400_000;
const from = Date.parse("2026-12-01T00:00:00+09:00");
const asOf = from + day;
const database = new URL(testDatabaseUrl()).pathname.slice(1);
const fixed = ["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"].includes(database);
const comparison = { skip: fixed ? false : "Billing comparison writes require an approved synthetic database." };

async function fixture(t: TestContext) {
  const schema = "billing_shadow_" + randomUUID().replaceAll("-", "");
  const db = new Client({ connectionString: testDatabaseUrl(), statement_timeout: 10_000 });
  await db.connect();
  t.after(async () => {
    try {
      await db.query("ROLLBACK");
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await db.end();
    }
  });
  await db.query(`CREATE SCHEMA "${schema}"`);
  await db.query(`SET search_path TO "${schema}"`);
  return { db, schema };
}

async function prepare(t: TestContext) {
  const { db, schema } = await fixture(t);
  await db.query(`CREATE TABLE "User" (id TEXT PRIMARY KEY);
    INSERT INTO "User" VALUES ('one'), ('two')`);
  await db.query(sql(migration));
  await db.query(`
    INSERT INTO billing_cohort_watermark VALUES ('org', 'sandbox', 1);
    INSERT INTO billing_cohort_state (
      organization_id, environment, period_from, period_until, version, revision, as_of, verified_at,
      eligible, converted, observing, batch_id, operation
    ) VALUES ('org', 'sandbox', 0, 100, 1, 2, 50, 40, 1, 1, 0, 'initial', 'initialize');
    INSERT INTO billing_cohort_member (scope_id, member_id, joined_at, first_paid_at)
    VALUES (1, 'one', 0, 20)
  `);
  for (const [index, member] of ["one", "two"].entries()) {
    const start = from - index * day;
    const { rows } = await db.query(`
      INSERT INTO billing_shadow_scope (organization_id, environment, period_from, period_until, generation, as_of)
      VALUES ('stagekeeper-synthetic', 'sandbox', $1, $2, 1, $3) RETURNING scope_id
    `, [start, start + day, asOf]);
    const scopeId = rows[0].scope_id;
    await db.query("INSERT INTO billing_shadow_member VALUES ($1, $2, $3)", [scopeId, member, start]);
    await db.query(`
      INSERT INTO billing_shadow_source (
        scope_id, generation, source, as_of, verified_at, provider, basis, history_checked, missing, unexpected,
        duplicates, unresolved_links, unexplained_states, unresolved_currency_or_reversal, usd_delta
      )
      SELECT $1, 1, source, $2, $2, 'fixture', 'synthetic', true, 0, 0, 0, 0, 0, 0, 0
      FROM unnest(ARRAY['subscription', 'order', 'payment', 'dispute', 'refund']) AS source
    `, [scopeId, asOf]);
    await db.query(`
      INSERT INTO billing_shadow_publication (scope_id, metric, value, generation, as_of, verified_at)
      VALUES ($1, 'payments', 1, 1, $2, $2)
    `, [scopeId, asOf]);
  }
  return { db, schema };
}

async function stored(db: Client) {
  const { rows } = await db.query(`
    SELECT
      (SELECT count(*)::int FROM billing_shadow_scope) AS scopes,
      (SELECT count(*)::int FROM billing_shadow_member) AS members,
      (SELECT count(*)::int FROM billing_shadow_source) AS sources,
      (SELECT count(*)::int FROM billing_shadow_publication) AS points,
      (SELECT count(*)::int FROM billing_cohort_member) AS cohort,
      (SELECT minimum_revision FROM billing_cohort_watermark) AS minimum,
      (SELECT jsonb_build_array(version, eligible, converted, observing, rebuild_at) FROM billing_cohort_state) AS state
  `);
  return rows[0];
}

it("rolls back interrupted DDL and retries without changing existing rights or payment evidence", async t => {
  const { db } = await fixture(t);
  const prior = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name < migration).map(entry => entry.name).sort();
  for (const name of prior) await db.query(sql(name));
  await db.query(`
    INSERT INTO "User" (id, "githubId", login) VALUES ('one', -11, 'existing');
    INSERT INTO "Subscription" (id, "userId", plan, "updatedAt") VALUES ('s', 'one', 'pro', CURRENT_TIMESTAMP);
    INSERT INTO "BillingSnapshot" ("userId", "observedAt", digest) VALUES ('one', CURRENT_TIMESTAMP, repeat('a', 64));
    INSERT INTO "BillingAgreement" ("key", "userId", plan, interval, status, "amountCents", "periodEnd", "cancelAtPeriodEnd")
    VALUES (repeat('b', 64), 'one', 'pro', 'month', 'active', 1000, CURRENT_TIMESTAMP, false);
    INSERT INTO "BillingMovement" ("key", "agreementKey", "orderKey", at, plan, interval, kind, "amountCents", "taxCents")
    VALUES (repeat('c', 64), repeat('b', 64), repeat('d', 64), CURRENT_TIMESTAMP, 'pro', 'month', 'paid', 1100, 100)
  `);
  const legacy = () => db.query(`
    SELECT to_jsonb(u) AS member, to_jsonb(s) AS rights, to_jsonb(b) AS snapshot, to_jsonb(a) AS agreement,
      to_jsonb(m) AS payment FROM "User" u, "Subscription" s, "BillingSnapshot" b, "BillingAgreement" a, "BillingMovement" m
  `);
  const before = (await legacy()).rows;
  assert.equal(before.length, 1);

  await db.query("CREATE TABLE billing_shadow_publication (blocked BOOLEAN)");
  await assert.rejects(db.query(sql(migration)), { code: "42P07" });
  await db.query("ROLLBACK");
  assert.deepEqual((await db.query(`
    SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'billing_%'
  `)).rows, [{ tablename: "billing_shadow_publication" }]);
  await db.query("DROP TABLE billing_shadow_publication");
  await db.query(sql(migration));
  assert.deepEqual((await legacy()).rows, before);
  assert.deepEqual(await stored(db), { scopes: 0, members: 0, sources: 0, points: 0, cohort: 0, minimum: null, state: null });
  const insert = `
    INSERT INTO billing_shadow_scope (organization_id, environment, period_from, period_until, generation, as_of)
    VALUES ('stagekeeper-synthetic', $1, $2, $3, 1, $3)
  `;
  await assert.rejects(db.query(insert, ["production", from, asOf]), { code: "23514" });
  if (!fixed) await assert.rejects(db.query(insert, ["sandbox", from, asOf]), { code: "23514" });
});

it("rejects invalid evidence and partial points, preserving the prior value and clock on a hold", comparison, async t => {
  const { db } = await prepare(t);
  const before = await stored(db);
  for (const change of [
    "UPDATE billing_shadow_scope SET environment = 'production'",
    "UPDATE billing_shadow_scope SET organization_id = 'another'",
    "UPDATE billing_shadow_scope SET period_until = period_until + 1",
    "UPDATE billing_shadow_source SET basis = 'sample'",
    "UPDATE billing_shadow_source SET missing = 1, duplicates = 1",
    "UPDATE billing_shadow_source SET verified_at = as_of + 1",
    "UPDATE billing_shadow_source SET usd_delta = 1",
    "UPDATE billing_shadow_publication SET verified_at = NULL",
    "UPDATE billing_shadow_publication SET value = -1",
    "UPDATE billing_shadow_publication SET reason = 'other'",
    "UPDATE billing_cohort_state SET converted = eligible + 1",
  ]) {
    await assert.rejects(db.query(change), { code: "23514" });
  }
  await db.query("UPDATE billing_shadow_scope SET generation = 2, as_of = as_of + 1 WHERE scope_id = 1");
  await db.query("UPDATE billing_shadow_publication SET reason = 'budget' WHERE scope_id = 1");
  assert.deepEqual(await stored(db), before);
  assert.deepEqual((await db.query("SELECT value, generation, as_of, verified_at, reason FROM billing_shadow_publication WHERE scope_id = 1")).rows,
    [{ value: "1", generation: "1", as_of: String(asOf), verified_at: String(asOf), reason: "budget" }]);
});

it("rolls back a withdrawal and only invalidates affected periods on a committed account deletion", comparison, async t => {
  const { db } = await prepare(t);
  const before = await stored(db);
  await db.query(`BEGIN;
    DELETE FROM billing_cohort_member WHERE member_id = 'one';
    DELETE FROM billing_shadow_member WHERE member_id = 'one'`);
  assert.deepEqual(await stored(db), { ...before, members: 1, cohort: 0 });
  await db.query("ROLLBACK");
  await db.query(`BEGIN; DELETE FROM "User" WHERE id = 'one'`);
  const removed = { scopes: 1, members: 1, sources: 5, points: 1, cohort: 0, minimum: "3", state: [2, null, null, null, 3] };
  assert.deepEqual(await stored(db), removed);
  await db.query("ROLLBACK");
  assert.deepEqual(await stored(db), before);

  await db.query(`DELETE FROM "User" WHERE id = 'one'`);
  assert.deepEqual(await stored(db), removed);
  assert.deepEqual((await db.query("SELECT member_id, scope_id FROM billing_shadow_member")).rows, [{ member_id: "two", scope_id: "2" }]);
  await assert.rejects(db.query("INSERT INTO billing_cohort_member (scope_id, member_id, joined_at) VALUES (1, 'one', 0)"), { code: "23503" });
  await assert.rejects(db.query("INSERT INTO billing_shadow_member VALUES (2, 'one', 0)"), { code: "23503" });
  assert.deepEqual(await stored(db), removed);
});

it("blocks a concurrent publication during withdrawal and prevents the late writer from reviving it", comparison, async t => {
  const { db, schema } = await prepare(t);
  const writer = new Client({ connectionString: testDatabaseUrl(), statement_timeout: 10_000 });
  await writer.connect();
  t.after(() => writer.end());
  await writer.query(`SET search_path TO "${schema}"`);
  const pid = (await writer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  await db.query(`BEGIN; DELETE FROM "User" WHERE id = 'one'`);
  const pending = assert.rejects(writer.query(`
    INSERT INTO billing_shadow_publication (scope_id, metric, reason) VALUES (1, 'refunds', 'incomplete')
  `), { code: "23503" });
  try {
    const deadline = performance.now() + 4000;
    let blocked = false;
    while (!blocked && performance.now() < deadline) {
      blocked = (await db.query("SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked", [pid])).rows[0].blocked;
      if (!blocked) await delay(10);
    }
    assert.equal(blocked, true);
  } finally {
    await db.query("COMMIT");
    await pending;
  }
  assert.deepEqual(await stored(db), {
    scopes: 1, members: 1, sources: 5, points: 1, cohort: 0, minimum: "3", state: [2, null, null, null, 3],
  });
});
