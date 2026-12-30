import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { it, type TestContext } from "node:test";
import { Client } from "pg";
import type { PrismaClient } from "@/generated/prisma/client";
import type { PolarEvidence } from "@/server/billing/evidence-source";
import type { OrganizationEvidence } from "@/server/billing/organization-source";
import { preflightOrganizationStore, storeOrganizationEvidence } from "@/server/billing/organization-store";
import { checkpoint, connections, testDatabaseUrl, waitForDatabaseLock } from "./support";

const url = new URL(testDatabaseUrl());
const synthetic = ["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"].includes(url.pathname.slice(1))
  && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
const capture = { skip: synthetic ? false : "Candidate writes require a loopback synthetic database." };
const key = (kind: string, id: string) => createHash("sha256").update(kind + ":" + id).digest("hex");
const created = new Date("2025-01-02T00:00:00Z");
const modified = new Date("2025-01-03T00:00:00Z");
const owner = 1_900_001_001;
const excluded = owner + 1;
const operator = owner + 2;

it("retries an interrupted candidate upgrade on a populated prior schema and preserves existing rights and evidence", capture, async t => {
  const directory = new URL("../../../prisma/migrations/", import.meta.url);
  const candidate = "20261230160000_billing_candidate";
  const sql = (name: string) => readFileSync(new URL(name + "/migration.sql", directory), "utf8");
  const schema = "billing_candidate_" + randomUUID().replaceAll("-", "");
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
  const prior = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name < candidate).map(entry => entry.name).sort();
  for (const name of prior) await db.query(sql(name));
  await db.query(`
    INSERT INTO "User" (id, "githubId", login) VALUES ('one', -11, 'synthetic');
    INSERT INTO "Subscription" (id, "userId", plan, "updatedAt") VALUES ('s', 'one', 'pro', CURRENT_TIMESTAMP);
    INSERT INTO "BillingSnapshot" ("userId", "observedAt", digest) VALUES ('one', CURRENT_TIMESTAMP, repeat('a', 64));
    INSERT INTO "BillingAgreement" ("key", "userId", plan, interval, status, "amountCents", "periodEnd", "cancelAtPeriodEnd")
    VALUES (repeat('b', 64), 'one', 'pro', 'month', 'active', 1000, CURRENT_TIMESTAMP, false);
    INSERT INTO "BillingMovement" ("key", "agreementKey", "orderKey", at, plan, interval, kind, "amountCents", "taxCents")
    VALUES (repeat('c', 64), repeat('b', 64), repeat('d', 64), CURRENT_TIMESTAMP, 'pro', 'month', 'paid', 1100, 100)
  `);
  const legacy = async () => (await db.query(`
    SELECT to_jsonb(u) AS member, to_jsonb(s) AS rights, to_jsonb(b) AS snapshot, to_jsonb(a) AS agreement,
      to_jsonb(m) AS payment FROM "User" u, "Subscription" s, "BillingSnapshot" b, "BillingAgreement" a, "BillingMovement" m
  `)).rows;
  const before = await legacy();
  assert.equal(before.length, 1);
  await db.query('CREATE TABLE "BillingCandidateMovement" (id TEXT)');
  await assert.rejects(db.query(sql(candidate)), { code: "42P07" });
  await db.query("ROLLBACK");
  assert.equal((await db.query('SELECT to_regclass(\'"BillingCandidateScope"\') AS scope')).rows[0].scope, null);
  assert.deepEqual(await legacy(), before);
  await db.query('DROP TABLE "BillingCandidateMovement"');
  await db.query(sql(candidate));
  assert.deepEqual(await legacy(), before);
  const { rows } = await db.query(`
    SELECT (SELECT count(*)::int FROM "BillingCandidateScope") AS scopes,
      (SELECT count(*)::int FROM "BillingCandidateAgreement") AS agreements,
      (SELECT count(*)::int FROM "BillingCandidateOrder") AS orders,
      (SELECT count(*)::int FROM "BillingCandidateMovement") AS movements
  `);
  assert.deepEqual(rows, [{ scopes: 0, agreements: 0, orders: 0, movements: 0 }]);
});

function purchase({ organizationId, products }: Pick<OrganizationEvidence, "organizationId" | "products">,
  userId: string, suffix = userId, amount = 1100): PolarEvidence {
  const customer_id = "customer-" + suffix;
  const customer = { id: customer_id, external_id: userId, organization_id: organizationId, deleted_at: null };
  const product_id = products.pro.month;
  const product = {
    id: product_id, organization_id: organizationId, is_recurring: true, recurring_interval: "month", recurring_interval_count: 1,
  } as const;
  const subscription = {
    id: "contract-" + suffix, customer_id, product_id, recurring_interval: "month", recurring_interval_count: 1,
    currency: "usd", units: null, seats: null, created_at: created, modified_at: null,
  } as const;
  const tax = amount ? 100 : 0;
  const order = {
    id: "order-" + suffix, created_at: created, modified_at: null, customer, customer_id, product, product_id,
    subscription, subscription_id: subscription.id, currency: "usd", paid: true, status: "paid", billing_reason: "subscription_create",
    seats: null, units: null, subtotal_amount: amount - tax, discount_amount: 0, net_amount: amount - tax,
    tax_amount: tax, total_amount: amount, applied_balance_amount: 0, due_amount: amount,
    refunded_amount: 0, refunded_tax_amount: 0, items: [{
      id: "item-" + suffix, amount: amount - tax, tax_amount: tax, proration: false,
      product_price_id: "price-" + suffix, start_timestamp: null, end_timestamp: null,
    }],
  } as const;
  return {
    subscriptions: [{
      ...subscription, customer, product, amount: 1000, status: "active", current_period_start: created,
      current_period_end: new Date("2025-02-02T00:00:00Z"), started_at: created, ended_at: null, cancel_at_period_end: false,
      meters: [], prices: [{ id: "price-" + suffix, product_id, amount_type: "fixed", source: "catalog",
        price_currency: "usd", price_amount: 1000 }],
    }],
    orders: [{ ...order, items: [...order.items] }],
    payments: [{
      id: "payment-" + suffix, created_at: created, modified_at: null, organization_id: organizationId, order_id: order.id,
      amount, currency: "usd", status: "succeeded",
    }],
    refunds: [],
  };
}

function refund(evidence: PolarEvidence) {
  const { orders: [order], payments: [payment] } = evidence;
  order.status = "partially_refunded";
  order.refunded_amount = 300;
  order.refunded_tax_amount = 30;
  order.modified_at = modified;
  evidence.refunds.push({
    ...payment, id: "refund-" + order.id, created_at: modified, customer_id: order.customer_id,
    subscription_id: order.subscription_id, amount: 300, tax_amount: 30, dispute: null,
  });
}

async function fixture(t: TestContext) {
  const pool = connections(3);
  const [db, other, observer] = pool.all;
  const original = process.env;
  const organizationId = randomUUID();
  const products = { pro: { month: randomUUID(), year: randomUUID() }, max: { month: randomUUID(), year: randomUUID() } };
  const scope = { organizationId, products };
  const scopeKey = key("organization", organizationId);
  const users: string[] = [];
  const operators: number[] = [];
  t.after(async () => {
    process.env = original;
    try {
      await db.billingCandidateScope.deleteMany({ where: { key: scopeKey } });
      await db.user.deleteMany({ where: { id: { in: users } } });
      await db.adminOperator.deleteMany({ where: { githubId: { in: operators } } });
    } finally {
      await pool.disconnect();
    }
  });
  process.env = {
    NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production", ADMIN_REALM: "production",
    ADMIN_SERVICE_ORIGIN: "https://stagekeeper.dev", ADMIN_OWNER_GITHUB_ID: String(owner), ADMIN_OWNER_AUTH: "github",
    ADMIN_METRICS_EXCLUDED_GITHUB_IDS: String(excluded), DATABASE_URL: testDatabaseUrl(),
    STAGEKEEPER_BILLING_EVIDENCE_MODE: "apply", STAGEKEEPER_BILLING_CANDIDATE: "collect", POLAR_SERVER: "production",
    POLAR_OPENED_ON: "2025-01-01", POLAR_ACCESS_TOKEN: "polar_oat_synthetic_checkout_only",
    POLAR_WEBHOOK_SECRET: "synthetic-webhook-fixture", STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN: "polar_oat_synthetic_evidence_only",
    STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID: organizationId,
    POLAR_PRODUCT_PRO_MONTHLY: products.pro.month, POLAR_PRODUCT_PRO_YEARLY: products.pro.year,
    POLAR_PRODUCT_MAX_MONTHLY: products.max.month, POLAR_PRODUCT_MAX_YEARLY: products.max.year,
  };
  async function register(githubId: number, active: boolean) {
    await db.adminOperator.create({ data: { githubId, active } });
    operators.push(githubId);
  }
  await register(owner, true);
  await register(operator, false);
  async function member(githubId = -1 - users.length) {
    const id = randomUUID();
    await db.user.create({ data: { id, githubId, login: "synthetic", createdAt: new Date("2025-01-01T00:00:00Z") } });
    users.push(id);
    return id;
  }
  function evidence(...purchases: PolarEvidence[]): OrganizationEvidence {
    const members = new Map(purchases.map(p => [p.subscriptions[0].customer.external_id, p]));
    const rows = { subscriptions: 0, orders: 0, payments: 0, refunds: 0, disputes: 0 };
    for (const p of purchases) {
      rows.subscriptions += p.subscriptions.length;
      rows.orders += p.orders.length;
      rows.payments += p.payments.length;
      rows.refunds += p.refunds.length;
    }
    return { ...scope, members, requests: 9, rows };
  }
  async function start(client = db) {
    const attempt = await preflightOrganizationStore(client);
    assert.ok(attempt);
    return attempt;
  }
  async function save(input: OrganizationEvidence, client = db) {
    return storeOrganizationEvidence(client, await start(client), input, 10_000);
  }
  async function state() {
    return db.billingCandidateScope.findUnique({ where: { key: scopeKey }, include: {
      agreements: { orderBy: { key: "asc" }, include: {
        orders: { orderBy: { key: "asc" }, include: { movements: { orderBy: { key: "asc" } } } },
      } },
    } });
  }
  return { db, other, observer, scope, scopeKey, member, register, start, save, evidence, state };
}

it("stores only eligible members and preserves physical rows on replay and a late refund", capture, async t => {
  const f = await fixture(t);
  const paid = purchase(f.scope, await f.member());
  const free = purchase(f.scope, await f.member(), "free-trial", 0);
  const inputs = [paid, free, purchase(f.scope, await f.member(owner)),
    purchase(f.scope, await f.member(operator)), purchase(f.scope, await f.member(excluded))];
  await f.member();
  const input = () => f.evidence(...inputs);
  assert.deepEqual(await f.save(input()), { status: "applied", changed: 6, excluded: 3 });
  const before = await f.state();
  assert.ok(before);
  assert.equal(before.generation, BigInt(1));
  assert.equal(before.agreements.length, 2);
  const transactions = before.agreements.flatMap(a => a.orders.flatMap(o => o.movements));
  assert.deepEqual(transactions.map(m => [m.kind, m.amountCents, m.taxCents]).sort(), [["paid", 1100, 100], ["zero", 0, 0]]);
  const persisted = JSON.stringify(before.agreements);
  for (const id of [f.scope.organizationId, f.scope.products.pro.month, paid.subscriptions[0].id,
    paid.subscriptions[0].customer_id, paid.orders[0].id, paid.payments[0].id]) assert.ok(!persisted.includes(id));
  const versions = () => f.db.$queryRaw<{ key: string; version: string }[]>`
    SELECT key, xmin::text AS version FROM "BillingCandidateAgreement" WHERE "scopeKey" = ${f.scopeKey}
    UNION ALL SELECT o.key, o.xmin::text FROM "BillingCandidateOrder" o
      JOIN "BillingCandidateAgreement" a ON a.key = o."agreementKey" WHERE a."scopeKey" = ${f.scopeKey}
    UNION ALL SELECT m.key, m.xmin::text FROM "BillingCandidateMovement" m
      JOIN "BillingCandidateOrder" o ON o.key = m."orderKey"
      JOIN "BillingCandidateAgreement" a ON a.key = o."agreementKey" WHERE a."scopeKey" = ${f.scopeKey}
    ORDER BY key
  `;
  const original = await versions();
  assert.deepEqual(await f.save(f.evidence(...inputs.reverse())), { status: "unchanged", changed: 0, excluded: 3 });
  assert.deepEqual(await versions(), original);
  refund(paid);
  assert.deepEqual(await f.save(input()), { status: "applied", changed: 2, excluded: 3 });
  const changed = await versions();
  const untouched = original.filter(row => row.key !== key("order", paid.orders[0].id));
  assert.deepEqual(changed.filter(row => untouched.some(old => old.key === row.key)), untouched);
  assert.equal(changed.length, 7);
  const saved = await f.db.billingCandidateMovement.findUniqueOrThrow({ where: { key: key("refund", paid.refunds[0].id) } });
  assert.deepEqual([saved.kind, saved.amountCents, saved.taxCents, saved.at], ["refunded", 330, 30, modified]);
  assert.equal((await f.state())?.generation, BigInt(3));
});

it("holds missing, reassigned, duplicated, disputed, ineligible and regressing histories without changing the last candidate", capture, async t => {
  const f = await fixture(t);
  const member = await f.member();
  const another = await f.member();
  const initial = purchase(f.scope, member);
  const latest = structuredClone(initial);
  refund(latest);
  assert.equal((await f.save(f.evidence(latest))).status, "applied");
  const before = await f.state();
  const disputed = f.evidence(latest);
  disputed.rows.disputes = 1;
  const duplicate = structuredClone(latest);
  duplicate.payments.push(duplicate.payments[0]);
  const wrongTax = structuredClone(latest);
  wrongTax.orders[0].tax_amount = 0;
  const missingPayment = structuredClone(latest);
  missingPayment.payments.length = 0;
  const cases = [
    [f.evidence(), "conflict"], [f.evidence(initial), "conflict"],
    [f.evidence(purchase(f.scope, another, member)), "conflict"],
    [f.evidence(purchase(f.scope, randomUUID())), "missing_member"],
    [f.evidence(duplicate), "invalid"], [disputed, "invalid"], [f.evidence(wrongTax), "invalid"],
    [f.evidence(missingPayment), "invalid"],
  ] as const;
  for (const [input, status] of cases) {
    assert.equal((await f.save(input)).status, status);
    assert.deepEqual(await f.state(), before);
  }
  const attempt = await f.start();
  await f.register(-1, true);
  assert.equal((await storeOrganizationEvidence(f.db, attempt, f.evidence(latest), 10_000)).status, "conflict");
  assert.deepEqual(await f.state(), before);
});

it("rechecks the target and rejects a changed owner, database, organization, products or budget before writing", capture, async t => {
  const f = await fixture(t);
  const input = f.evidence(purchase(f.scope, await f.member()));
  const attempt = await f.start();
  const original = process.env;
  for (const change of [
    { STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID: randomUUID() }, { POLAR_PRODUCT_PRO_MONTHLY: randomUUID() },
    { DATABASE_URL: original.DATABASE_URL?.replace(/\/[^/]+$/, "/stagekeeper_test_other") },
    { ADMIN_OWNER_GITHUB_ID: String(operator) }, { ADMIN_METRICS_EXCLUDED_GITHUB_IDS: String(owner) },
  ]) {
    process.env = { ...original, ...change };
    assert.equal((await storeOrganizationEvidence(f.db, attempt, input, 10_000)).status, "closed");
  }
  process.env = original;
  assert.equal((await storeOrganizationEvidence(f.db, attempt, input, 9_999)).status, "unavailable");
  await f.db.adminOperator.update({ where: { githubId: owner }, data: { active: false } });
  assert.equal((await storeOrganizationEvidence(f.db, attempt, input, 10_000)).status, "closed");
  assert.equal(await f.state(), null);
  await f.db.adminOperator.update({ where: { githubId: owner }, data: { active: true } });
  assert.equal((await f.save(input)).status, "applied");
  const before = await f.state();
  for (const change of [{ STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID: randomUUID() }, { POLAR_PRODUCT_PRO_MONTHLY: randomUUID() }]) {
    process.env = { ...original, ...change };
    assert.equal(await preflightOrganizationStore(f.db), null);
    assert.deepEqual(await f.state(), before);
  }
});

it("serializes concurrent writes and fences the losing generation even after the winner releases its locks", capture, async t => {
  const f = await fixture(t);
  const first = await f.start();
  const second = await f.start(f.other);
  const input = f.evidence(purchase(f.scope, await f.member()));
  const barrier = checkpoint();
  const client = f.db.$extends({ query: { billingCandidateScope: { async upsert({ args, query }) {
    await barrier.hook();
    return query(args);
  } } } }) as unknown as PrismaClient;
  const winner = storeOrganizationEvidence(client, first, input, 10_000);
  try {
    await barrier.entered();
    assert.equal((await storeOrganizationEvidence(f.other, second, input, 10_000)).status, "unavailable");
    assert.equal(await f.state(), null);
  } finally {
    barrier.release();
  }
  assert.equal((await winner).status, "applied");
  const saved = await f.state();
  assert.equal((await storeOrganizationEvidence(f.other, second, input, 10_000)).status, "stale");
  assert.equal((await storeOrganizationEvidence(f.db, first, input, 10_000)).status, "stale");
  assert.deepEqual(await f.state(), saved);
});

it("rolls back the scope and changed contracts and orders when a movement insert fails, then retries the same attempt", capture, async t => {
  const f = await fixture(t);
  const paid = purchase(f.scope, await f.member());
  assert.equal((await f.save(f.evidence(paid))).status, "applied");
  const before = await f.state();
  refund(paid);
  paid.subscriptions[0].modified_at = modified;
  paid.subscriptions[0].cancel_at_period_end = true;
  const input = f.evidence(paid);
  const attempt = await f.start();
  const client = f.db.$extends({ query: { billingCandidateMovement: { createMany({ args, query }) {
    const rows = Array.isArray(args.data) ? args.data : [args.data];
    return query({ data: rows.map(row => ({ ...row, taxCents: row.amountCents + 1 })) });
  } } } }) as unknown as PrismaClient;
  assert.equal((await storeOrganizationEvidence(client, attempt, input, 10_000)).status, "unavailable");
  assert.deepEqual(await f.state(), before);
  assert.deepEqual(await storeOrganizationEvidence(f.db, attempt, input, 10_000), { status: "applied", changed: 3, excluded: 0 });
  const saved = await f.state();
  assert.equal(saved?.agreements[0].cancelAtPeriodEnd, true);
  assert.equal(saved?.agreements[0].orders[0].status, "partially_refunded");
  assert.equal(saved?.agreements[0].orders[0].movements.length, 2);
});

it("serializes deletion against a pending write, cascades private rows and refuses to recreate the deleted member", capture, async t => {
  const f = await fixture(t);
  const user = await f.member();
  const paid = purchase(f.scope, user);
  const surviving = purchase(f.scope, await f.member());
  const input = f.evidence(paid, surviving);
  const attempt = await f.start();
  const barrier = checkpoint();
  const client = f.db.$extends({ query: { billingCandidateScope: { async upsert({ args, query }) {
    await barrier.hook();
    return query(args);
  } } } }) as unknown as PrismaClient;
  const writing = storeOrganizationEvidence(client, attempt, input, 10_000);
  let deletion: Promise<unknown> | undefined;
  try {
    await barrier.entered();
    deletion = f.other.user.delete({ where: { id: user } }).then(row => row);
    await waitForDatabaseLock(f.observer);
  } finally {
    barrier.release();
  }
  assert.equal((await writing).status, "applied");
  await deletion;
  const after = await f.state();
  assert.equal(after?.agreements.length, 1);
  assert.equal(after?.agreements[0].userId, surviving.subscriptions[0].customer.external_id);
  assert.equal(await f.db.billingCandidateOrder.findUnique({ where: { key: key("order", paid.orders[0].id) } }), null);
  assert.equal(await f.db.billingCandidateMovement.findUnique({ where: { key: key("payment", paid.payments[0].id) } }), null);
  assert.equal((await f.save(input)).status, "missing_member");
  assert.deepEqual(await f.state(), after);
});
