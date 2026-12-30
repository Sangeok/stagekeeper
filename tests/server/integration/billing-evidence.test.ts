import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { billingMetricsIn } from "../../../src/server/admin/billing-metrics";
import {
  reconcileBillingEvidence, runBillingEvidenceBatch, runProductionBillingCandidate, runProductionBillingEvidence,
} from "../../../src/server/billing/api.server";
import { createPolarGateway, parseSubscriptions } from "../../../src/server/billing/polar";
import { syncSubscription } from "../../../src/server/billing/sync";
import { processPolarWebhook } from "../../../src/server/billing/webhook";
import { changeUserPlan } from "../../../src/server/projects/api";
import { loadModule } from "../fixtures/load-module";
import { checkpoint, connections, testDatabaseUrl } from "./support";

const databases = ["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"];
const testUrl = new URL(testDatabaseUrl());
const synthetic = databases.includes(testUrl.pathname.slice(1))
  && ["localhost", "127.0.0.1", "[::1]"].includes(testUrl.hostname);
const capture = { skip: synthetic ? false : "Billing evidence requires a loopback synthetic database." };

const org = "example-org";
const products = { pro: { month: "pro-month", year: "pro-year" }, max: { month: "max-month", year: "max-year" } };
const memberCreatedAt = new Date("2025-11-01T00:00:00.000Z");
const created = "2025-11-02T00:00:00.000Z";
const observed = new Date("2025-11-18T00:00:00.000Z");
const newer = new Date("2025-11-19T00:00:00.000Z");
const changed = new Date("2025-11-20T00:00:00.000Z");
const key = (kind: string, id: string) => createHash("sha256").update(`${kind}:${id}`).digest("hex");
const page = (items: unknown[], max_page = items.length ? 1 : 0, total_count = items.length) =>
  ({ items, pagination: { max_page, total_count } });

async function setup(t: TestContext) {
  const pool = connections(1);
  const [db] = pool.all;
  const environment = process.env;
  const env = {
    DATABASE_URL: environment.DATABASE_URL,
    ADMIN_REALM: environment.ADMIN_REALM,
    STAGEKEEPER_LOCAL_BILLING_LEDGER: environment.STAGEKEEPER_LOCAL_BILLING_LEDGER,
  };
  Object.assign(environment, { DATABASE_URL: testDatabaseUrl(), ADMIN_REALM: "local", STAGEKEEPER_LOCAL_BILLING_LEDGER: "1" });
  const users: string[] = [];
  const deliveryIds: string[] = [];
  t.after(async () => {
    try {
      await db.polarWebhookDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      for (const [name, value] of Object.entries(env)) {
        if (value === undefined) delete environment[name];
        else environment[name] = value;
      }
      await pool.disconnect();
    }
  });
  async function addMember() {
    const user = await db.user.create({ data: {
      id: randomUUID(), login: "synthetic-billing-member",
      githubId: -Math.floor(Math.random() * 2_000_000_000), createdAt: memberCreatedAt,
    } });
    users.push(user.id);
    return user.id;
  }
  return { db, addMember, deliveryIds, users, userId: await addMember() };
}

function records(userId: string, suffix = userId, catalog = { organizationId: org, products }) {
  const { organizationId: org, products } = catalog;
  const id = (name: string) => name + "-" + suffix;
  const object = (name: string, created_at = created) => ({ id: id(name), created_at, modified_at: null });
  const customer = {
    id: id("customer"), external_id: userId, organization_id: org, deleted_at: null,
    email: "fixture-pii@example.invalid", billing_address: { city: "fixture-address" },
  };
  const product = (id: string, recurring_interval: string) => ({
    id, organization_id: org, is_recurring: true, recurring_interval, recurring_interval_count: 1,
  });
  const currentProduct = product(products.max.year, "year");
  const historicalProduct = product(products.pro.month, "month");
  const contract = (name: string, product_id: string, recurring_interval: string) => ({
    ...object(name), customer_id: customer.id, product_id, recurring_interval, recurring_interval_count: 1, currency: "usd", units: null,
  });
  const upgraded = contract("agreement", currentProduct.id, currentProduct.recurring_interval);
  const trial = contract("trial", historicalProduct.id, historicalProduct.recurring_interval);
  const subscription = (basis: typeof upgraded, product: typeof currentProduct, status: string, amount: number) => ({
    ...basis, customer, product, status, amount, current_period_start: created, current_period_end: "2026-11-02T00:00:00Z",
    started_at: created as string | null, ended_at: null as string | null, cancel_at_period_end: true, meters: [],
    prices: [{ id: id("price"), product_id: product.id, amount_type: "fixed", source: "catalog", price_currency: "USD", price_amount: amount }],
  });
  const order = (name: string, subscription: typeof upgraded, subtotal: number, discount: number, tax: number) => ({
    ...object(name, "2025-11-04T00:00:00.000Z"), customer, customer_id: customer.id,
    product: historicalProduct, product_id: historicalProduct.id, subscription, subscription_id: subscription.id,
    currency: "usd", billing_reason: "subscription_create", units: null, paid: true, status: "paid",
    subtotal_amount: subtotal, discount_amount: discount, net_amount: subtotal - discount, tax_amount: tax,
    total_amount: subtotal - discount + tax, due_amount: subtotal - discount + tax, applied_balance_amount: 0,
    refunded_amount: 0, refunded_tax_amount: 0,
    items: [{ id: id(name + "-item"), amount: subtotal, tax_amount: tax, proration: false,
      product_price_id: id("historical-price"), start_timestamp: null, end_timestamp: null }],
  });
  const paidOrder = order("order", upgraded, 1200, 100, 100);
  const trialOrder = order("zero-order", trial, 0, 0, 0);
  const payment = (name: string, status: string, created_at: string, order_id = paidOrder.id, amount = paidOrder.due_amount) => ({
    ...object(name, created_at), status, organization_id: org, order_id, amount, currency: "usd",
    processor_metadata: { card_number: "synthetic-card-marker" },
  });
  const refund = (name: string, status: string, created_at: string, amount: number, tax_amount: number) => ({
    ...payment(name, status, created_at, paidOrder.id, amount), customer_id: customer.id, subscription_id: upgraded.id, tax_amount, dispute: null,
  });
  return {
    subscriptions: [subscription(upgraded, currentProduct, "active", 29000), subscription(trial, historicalProduct, "trialing", 1200)],
    orders: [{ ...paidOrder, status: "partially_refunded", refunded_amount: 400, refunded_tax_amount: 40 }, trialOrder],
    payments: [
      payment("failed", "failed", "2025-11-04T14:59:59.000Z"),
      payment("paid", "succeeded", "2025-11-04T15:00:00.000Z"),
      payment("pending", "pending", "2025-11-04T14:59:59.500Z"),
      payment("zero", "succeeded", "2025-11-04T15:00:00.000Z", trialOrder.id, 0),
    ],
    refunds: [
      refund("refund-first", "succeeded", "2025-11-06T14:59:59.000Z", 300, 30),
      refund("refund-second", "succeeded", "2025-11-06T15:00:00.000Z", 100, 10),
      refund("refund-pending", "pending", "2025-11-06T15:01:00.000Z", 45, 0),
      refund("refund-failed", "failed", "2025-11-06T15:02:00.000Z", 65, 0),
      refund("refund-canceled", "canceled", "2025-11-06T15:03:00.000Z", 55, 0),
    ],
    disputes: [] as { id: string; order_id: string; organization_id: string }[],
  };
}

type Records = ReturnType<typeof records>;
type Resource = keyof Records;
type Overrides = Partial<Record<Resource, (pageNumber: number) => Response | Promise<Response>>>;
type Transport = Parameters<typeof reconcileBillingEvidence>[0]["transport"];

const earlyStart = "2025-11-01T23:59:59.001Z";

function sandboxPurchase(rows: Records, scenario: "initial" | "renewal"): Records {
  const taxed = scenario === "renewal";
  const billingStart = taxed ? "2025-11-02T00:30:00.000Z" : earlyStart;
  const subscription = {
    ...rows.subscriptions[1], status: "canceled", started_at: earlyStart, current_period_start: billingStart,
    current_period_end: "2025-12-02T00:00:00.000Z",
    ended_at: taxed ? "2025-11-02T00:40:00.000Z" : "2025-11-02T00:00:30.000Z",
  };
  const order = {
    ...rows.orders[0], subscription, subscription_id: subscription.id, created_at: "2025-11-02T00:00:00.250Z",
    status: "paid", subtotal_amount: 1200, discount_amount: 0, tax_amount: taxed ? 100 : 0,
    net_amount: taxed ? 1100 : 1200, total_amount: 1200, due_amount: 1200, refunded_amount: 0, refunded_tax_amount: 0,
    items: [{ ...rows.orders[0].items[0], product_price_id: subscription.prices[0].id, tax_amount: 0 }],
  };
  const payment = { ...rows.payments[1], created_at: "2025-11-01T23:59:58.950Z" };
  const result = { ...rows, subscriptions: [subscription], orders: [order], payments: [payment], refunds: [] };
  if (taxed) {
    const renewal = {
      ...order, id: "renewal-" + order.id, billing_reason: "subscription_cycle", created_at: billingStart,
      items: [{ ...order.items[0], id: "renewal-" + order.items[0].id }],
    };
    result.orders.push(renewal);
    result.payments.push({ ...payment, id: "renewal-" + payment.id, order_id: renewal.id, created_at: billingStart });
  }
  return result;
}

function source(
  userId: string, rows: Records, overrides: Overrides = {}, calls?: string[],
  endpoint = { host: "billing-evidence.invalid", organizationId: org },
): Transport {
  return async request => {
    const url = new URL(request.url);
    const resource = url.pathname.split("/")[2] as Resource;
    assert.ok(Object.hasOwn(rows, resource));
    assert.equal(url.host, endpoint.host);
    assert.equal(request.headers.get("Polar-Version"), "2026-10");
    assert.equal(request.method, "GET");
    assert.equal(url.searchParams.get("organization_id"), endpoint.organizationId);
    if (resource === "payments") assert.equal(url.searchParams.get("customer_id"), rows.subscriptions[0].customer_id);
    else if (resource === "disputes") assert.deepEqual(url.searchParams.getAll("order_id").sort(), rows.orders.map(order => order.id).sort());
    else assert.equal(url.searchParams.get("external_customer_id"), userId);
    const number = Number(url.searchParams.get("page"));
    calls?.push(resource + "/" + number);
    return overrides[resource]?.(number) ?? Response.json(page(rows[resource]));
  };
}

function reconcile(userId: string, transport: Transport, observedAt = observed) {
  return reconcileBillingEvidence({ organizationId: org, products, transport }, { userId, observedAt });
}

async function batchFixture(t: TestContext, target: "sandbox" | "production" = "sandbox") {
  const original = process.env;
  const organizationId = randomUUID();
  const products = {
    pro: { month: randomUUID(), year: randomUUID() },
    max: { month: randomUUID(), year: randomUUID() },
  };
  process.env = {
    NODE_ENV: "test",
    TEST_DATABASE_URL: testDatabaseUrl(),
    STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN: "polar_oat_synthetic_batch_test_only",
    STAGEKEEPER_POLAR_SANDBOX_ORGANIZATION_ID: organizationId,
    STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_MONTHLY: products.pro.month,
    STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_YEARLY: products.pro.year,
    STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_MONTHLY: products.max.month,
    STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_YEARLY: products.max.year,
  };
  t.after(() => { process.env = original; });
  const { db, userId, users, addMember } = await setup(t);
  assert.equal(await db.user.count(), 1, "Batch integration requires an empty test population");
  const host = target === "production" ? "api.polar.sh" : "sandbox-api.polar.sh";
  const intervals = new Map<string, string>([
    [products.pro.month, "month"], [products.pro.year, "year"],
    [products.max.month, "month"], [products.max.year, "year"],
  ]);
  const sources = new Map<string, Transport>();
  const visits: string[] = [];
  let organizationRows: Records | undefined;
  function supply(id: string, rows: Records, overrides: Overrides = {}) {
    const transport = source(id, rows, overrides, undefined, { host, organizationId });
    sources.set(id, transport);
    sources.set(rows.subscriptions[0].customer_id, transport);
    for (const order of rows.orders) sources.set(order.id, transport);
  }
  const fetch = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, "https://" + host);
    assert.equal(request.method, "GET");
    assert.equal(request.headers.get("Polar-Version"), "2026-10");
    if (target === "production") {
      assert.equal(request.redirect, "error");
      assert.equal(request.credentials, "omit");
      assert.equal(request.headers.get("Polar-Organization"), organizationId);
      assert.ok(request.headers.get("Authorization") === "Bearer " + process.env.STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN);
    }
    const [, version, resource, id] = url.pathname.split("/");
    assert.equal(version, "v1");
    if (resource === "products") {
      assert.ok(intervals.has(id));
      return Response.json({
        id, organization_id: organizationId, is_recurring: true,
        recurring_interval: intervals.get(id), recurring_interval_count: 1,
      });
    }
    const external = url.searchParams.get("external_customer_id");
    const ref = external ?? url.searchParams.get("customer_id") ?? url.searchParams.get("order_id");
    if (organizationRows) {
      assert.equal(ref, null);
      assert.equal(url.searchParams.get("organization_id"), organizationId);
      assert.ok(Object.hasOwn(organizationRows, resource));
      return Response.json(page(organizationRows[resource as Resource]));
    }
    assert.ok(ref);
    if (resource === "subscriptions") visits.push(ref);
    const transport = sources.get(ref);
    if (transport) return transport(request);
    assert.ok(users.includes(ref));
    assert.ok(["subscriptions", "orders", "refunds"].includes(resource));
    assert.equal(url.searchParams.get("organization_id"), organizationId);
    return Response.json(page([]));
  });
  const run = (limit: number, offset = 0) => runBillingEvidenceBatch({ confirmation: "sandbox", limit, offset });
  const ledger = (id: string) => db.billingSnapshot.findUnique({ where: { userId: id }, include: {
    agreements: { orderBy: { key: "asc" }, include: { movements: { orderBy: { key: "asc" } } } },
  } });
  const summary = async (asOf: Date) => {
    const period = { from: "2025-11-01", until: "2025-11-20" };
    const result = await db.$transaction(tx => billingMetricsIn(tx, period, ["billing.metrics"], asOf, target === "production"), {
      isolationLevel: "RepeatableRead",
    });
    assert.equal(result.status, 200);
    assert.ok(result.data);
    return result.data;
  };
  return {
    db, userId, addMember, visits, fetch, supply, run, ledger, summary, organizationId, products,
    supplyOrganization: (rows: Records) => { organizationRows = rows; },
    evidence: (id: string) => records(id, id, { organizationId, products }),
  };
}

async function productionFixture(t: TestContext, candidate = false) {
  assert.ok(process.env.DATABASE_URL === testDatabaseUrl(), "Production fixture requires the isolated database at module load");
  const f = await batchFixture(t, "production");
  const owner = 1_900_000_001;
  const operators: number[] = [];
  t.after(async () => {
    if (candidate) await f.db.billingCandidateScope.deleteMany({ where: { key: key("organization", f.organizationId) } });
    await f.db.adminOperator.deleteMany({ where: { githubId: { in: operators } } });
    await f.db.$disconnect();
  });
  async function register(githubId: number, active: boolean) {
    await f.db.adminOperator.create({ data: { githubId, active, permissions: ["billing.metrics"] } });
    operators.push(githubId);
  }
  await register(owner, true);
  process.env = {
    NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    ADMIN_REALM: "production", ADMIN_SERVICE_ORIGIN: "https://stagekeeper.dev",
    HARNESS_PUBLIC_URL: "https://stagekeeper.dev", ADMIN_OWNER_GITHUB_ID: String(owner), ADMIN_OWNER_AUTH: "github",
    DATABASE_URL: testDatabaseUrl(), TEST_DATABASE_URL: testDatabaseUrl(),
    STAGEKEEPER_BILLING_EVIDENCE_MODE: "apply",
    STAGEKEEPER_BILLING_CANDIDATE: candidate ? "collect" : undefined,
    POLAR_SERVER: "production", POLAR_OPENED_ON: "2025-11-01",
    POLAR_ACCESS_TOKEN: "polar_oat_synthetic_checkout_only", POLAR_WEBHOOK_SECRET: "synthetic-webhook-fixture",
    POLAR_PRODUCT_PRO_MONTHLY: f.products.pro.month, POLAR_PRODUCT_PRO_YEARLY: f.products.pro.year,
    POLAR_PRODUCT_MAX_MONTHLY: f.products.max.month, POLAR_PRODUCT_MAX_YEARLY: f.products.max.year,
    STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN: "polar_oat_synthetic_evidence_only",
    STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID: f.organizationId,
  };
  return { ...f, register, owner, refresh: (remainingMs = 70_000) => runProductionBillingEvidence(remainingMs) };
}

it("reconciles paged historical orders once and stores only hashed references and payment facts", capture, async t => {
  const { db, userId } = await setup(t);
  const rows = records(userId);
  const manual = await db.subscription.create({ data: { userId, plan: "pro", source: "manual" } });
  const calls: string[] = [];
  const transport = source(userId, rows, {
    payments: number => Response.json(page(number === 1 ? rows.payments.slice(0, 2) : rows.payments.slice(1), 2, 4)),
  }, calls);
  assert.equal(await reconcile(userId, transport), "applied");
  assert.deepEqual(calls, ["subscriptions/1", "orders/1", "payments/1", "payments/2", "refunds/1", "disputes/1"]);
  const snapshot = await db.billingSnapshot.findUniqueOrThrow({ where: { userId } });
  assert.deepEqual(Object.keys(snapshot).sort(), ["digest", "observedAt", "userId"]);
  assert.match(snapshot.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(snapshot.observedAt, observed);
  assert.equal(await reconcile(userId, source(userId, { ...rows, payments: [...rows.payments].reverse() })), "unchanged");
  assert.deepEqual(await db.billingSnapshot.findUnique({ where: { userId } }), snapshot);

  const contract = await db.billingAgreement.findUniqueOrThrow({ where: { key: key("subscription", rows.subscriptions[0].id) } });
  assert.deepEqual(contract, {
    key: key("subscription", rows.subscriptions[0].id), userId, plan: "max", interval: "year", status: "active",
    amountCents: 29000, startedAt: new Date(created), endedAt: null, periodEnd: new Date("2026-11-02T00:00:00Z"), cancelAtPeriodEnd: true,
  });
  assert.equal(await db.billingAgreement.count({ where: { userId } }), 2);
  const movement = await db.billingMovement.findMany({ where: { agreement: { userId } }, orderBy: { at: "asc" } });
  assert.deepEqual(movement.map(({ kind, amountCents, taxCents }) => [kind, amountCents, taxCents]), [
    ["failed", 1200, 0], ["pending", 1200, 0], ["paid", 1200, 100], ["refunded", 330, 30], ["refunded", 110, 10],
    ["refund_pending", 45, 0], ["refund_failed", 65, 0], ["refund_failed", 55, 0],
  ]);
  const paid = movement.find(row => row.kind === "paid")!;
  const firstRefund = movement.find(row => row.kind === "refunded")!;
  assert.deepEqual(paid, {
    key: key("payment", rows.payments[1].id), agreementKey: contract.key, orderKey: key("order", rows.orders[0].id),
    at: new Date(rows.payments[1].created_at), plan: "pro", interval: "month", kind: "paid", amountCents: 1200, taxCents: 100,
  });
  const koreaDay = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: "Asia/Seoul" });
  assert.deepEqual([koreaDay.format(paid.at), koreaDay.format(firstRefund.at), koreaDay.format(movement[4].at)], ["2025-11-05", "2025-11-06", "2025-11-07"]);
  assert.doesNotMatch(JSON.stringify([snapshot, contract, movement]), /fixture-pii|fixture-address|synthetic-card-marker|order-\w{8}|customer-\w{8}/);
  await assert.rejects(db.billingMovement.create({ data: { ...paid, key: key("payment", randomUUID()) } }), { code: "P2002" });
  assert.deepEqual(await db.subscription.findUnique({ where: { userId } }), manual);
});

it("rejects malformed ownership, relationships, prices, money, time, or incomplete pages without changing the ledger", capture, async t => {
  const { db, userId } = await setup(t);
  const original = records(userId);
  assert.equal(await reconcile(userId, source(userId, original)), "applied");
  const readLedger = () => db.billingSnapshot.findUnique({ where: { userId }, include: {
    agreements: { orderBy: { key: "asc" }, include: { movements: { orderBy: { key: "asc" } } } },
  } });
  const before = await readLedger();
  const invalid: [string, (rows: Records) => void][] = [
    ["wrong external customer", rows => { rows.subscriptions[0].customer.external_id = "another-member"; }],
    ["wrong organization", rows => { rows.orders[0].product = { ...rows.orders[0].product, organization_id: "another-org" }; }],
    ["wrong subscription", rows => { rows.orders[0].subscription_id = "unlinked"; }],
    ["wrong order", rows => { rows.payments[0].order_id = "unlinked"; }],
    ["wrong refund owner", rows => { rows.refunds[0].customer_id = "another-customer"; }],
    ["unknown currency", rows => { rows.payments[0].currency = "eur"; }],
    ["unknown product", rows => { rows.subscriptions[0].product_id = "unknown-product"; }],
    ["wrong interval", rows => { rows.subscriptions[0].recurring_interval = "month"; }],
    ["unsupported price", rows => { rows.subscriptions[0].prices[0].amount_type = "metered_unit"; }],
    ["applied balance", rows => { rows.orders[0].applied_balance_amount = 100; }],
    ["wrong tax", rows => { rows.orders[0].tax_amount = 99; }],
    ["wrong discount", rows => { rows.orders[0].discount_amount = 99; }],
    ["fractional cents", rows => { rows.payments[1].amount = 1200.5; }],
    ["partial collection", rows => { rows.payments[1].amount = 1199; }],
    ["positive on free order", rows => { rows.payments[3].amount = 1; }],
    ["positive on unpaid order", rows => { rows.orders[0].paid = false; rows.orders[0].status = "pending"; }],
    ["missing positive attempt", rows => { rows.payments[1].status = "failed"; }],
    ["second positive attempt", rows => { rows.payments[0].status = "succeeded"; }],
    ["missing start with positive payment", rows => { rows.subscriptions[0].started_at = null; }],
    ["missing end with positive payment", rows => { rows.subscriptions[0].status = "canceled"; }],
    ["future payment", rows => { rows.payments[1].created_at = "2025-11-30T00:00:00Z"; }],
    ["prior to member creation", rows => { rows.payments[1].created_at = "2025-10-31T00:00:00Z"; }],
    ["no time zone", rows => { rows.payments[1].created_at = "2025-11-08T00:00:00"; }],
    ["refund prior to charge", rows => { rows.refunds[0].created_at = "2025-11-04T14:59:59Z"; }],
    ["refund total mismatch", rows => { rows.orders[0].refunded_amount = 500; }],
    ["refund tax mismatch", rows => { rows.orders[0].refunded_tax_amount = 39; }],
    ["refund aggregate exceeds principal", rows => {
      rows.refunds[0].amount = 1100;
      rows.orders[0].refunded_amount = 1200;
    }],
    ["dispute", rows => { rows.disputes.push({ id: "dispute", organization_id: org, order_id: rows.orders[0].id }); }],
    ["conflicting duplicate", rows => { rows.payments.push({ ...rows.payments[1], amount: rows.payments[1].amount + 1 }); }],
  ];
  for (const [name, mutate] of invalid) {
    const bad = records(userId);
    mutate(bad);
    assert.equal(await reconcile(userId, source(userId, bad), newer), "invalid", name);
    assert.deepEqual(await readLedger(), before, name);
  }

  const partial = source(userId, original, {
    refunds: number => Response.json(page(number === 1 ? original.refunds.slice(0, 2) : [], 2, original.refunds.length)),
  });
  assert.equal(await reconcile(userId, partial, newer), "invalid");
  const inconsistent = source(userId, original, {
    refunds: number => Response.json(page(original.refunds, 2, number === 1 ? original.refunds.length : original.refunds.length + 1)),
  });
  assert.equal(await reconcile(userId, inconsistent, newer), "invalid");
  const unavailable = source(userId, original, { disputes: () => new Response("", { status: 503 }) });
  assert.equal(await reconcile(userId, unavailable, newer), "unavailable");
  assert.equal(await reconcile(userId, source(userId, original), new Date("2025-10-31T00:00:00Z")), "invalid");
  assert.deepEqual(await readLedger(), before);
});

it("serializes equal observations, discards late evidence, and rolls back replacement if a write conflicts", capture, async t => {
  const { db, userId, addMember } = await setup(t);
  const rows = records(userId);
  const other = await addMember();
  const otherRows = records(other);
  const update = source(userId, rows);
  assert.equal(await reconcile(userId, update), "applied");
  assert.equal(await reconcile(other, source(other, otherRows)), "applied");

  const collision = source(other, records(other, userId));
  const otherSnapshot = await db.billingSnapshot.findUniqueOrThrow({ where: { userId: other } });
  assert.equal(await reconcile(other, collision, newer), "unavailable");
  assert.deepEqual(await db.billingSnapshot.findUnique({ where: { userId: other } }), otherSnapshot);
  assert.equal(await db.billingMovement.count({ where: { agreement: { userId: other } } }), 8);

  const checkpointBeforeNewest = checkpoint();
  const older = reconcile(userId, source(userId, rows, {
    subscriptions: async () => {
      await checkpointBeforeNewest.hook();
      return Response.json(page(rows.subscriptions));
    },
  }), newer);
  try {
    await checkpointBeforeNewest.entered();
    assert.equal(await reconcile(userId, update, changed), "applied");
  } finally {
    checkpointBeforeNewest.release();
  }
  assert.equal(await older, "stale");

  const later = new Date("2025-11-21T00:00:00Z");
  const identical = await Promise.all([reconcile(userId, update, later), reconcile(userId, update, later)]);
  assert.deepEqual(identical.sort(), ["applied", "unchanged"]);
  const sameTime = new Date("2025-11-22T00:00:00Z");
  const amended = records(userId);
  amended.subscriptions[0].cancel_at_period_end = false;
  const conflict = await Promise.all([reconcile(userId, update, sameTime), reconcile(userId, source(userId, amended), sameTime)]);
  assert.deepEqual(conflict.sort(), ["applied", "conflict"]);
  assert.deepEqual((await db.billingSnapshot.findUniqueOrThrow({ where: { userId } })).observedAt, sameTime);
  assert.equal(await db.billingMovement.count({ where: { agreement: { userId } } }), 8);
});

it("keeps empty observations and removes all archived evidence when the member is deleted during a read", capture, async t => {
  const { db, userId, addMember } = await setup(t);
  const emptyUser = await addMember();
  const empty: Transport = async () => Response.json(page([]));
  assert.equal(await reconcile(emptyUser, empty), "applied");
  assert.equal(await db.billingAgreement.count({ where: { userId: emptyUser } }), 0);
  assert.deepEqual((await db.billingSnapshot.findUniqueOrThrow({ where: { userId: emptyUser } })).observedAt, observed);
  assert.equal(await reconcile(emptyUser, empty), "unchanged");
  const rows = records(userId);
  assert.equal(await reconcile(userId, source(userId, rows)), "applied");

  const delayed = checkpoint();
  const deleting = reconcile(userId, source(userId, rows, {
    orders: async () => {
      await delayed.hook();
      return Response.json(page(rows.orders));
    },
  }), newer);
  try {
    await delayed.entered();
    await db.user.delete({ where: { id: userId } });
  } finally {
    delayed.release();
  }
  assert.equal(await deleting, "missing_member");
  assert.equal(await db.billingSnapshot.findUnique({ where: { userId } }), null);
  assert.equal(await db.billingAgreement.count({ where: { userId } }), 0);
  assert.equal(await db.billingMovement.count({ where: { orderKey: key("order", rows.orders[0].id) } }), 0);
  let reads = 0;
  const unexpected = async () => { reads++; return Response.json(page([])); };
  assert.equal(await reconcile(userId, unexpected), "missing_member");
  process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER = "0";
  assert.equal(await reconcile(emptyUser, unexpected), "closed");
  assert.equal(reads, 0);
});

it("uses verified deliveries to trigger entitlement sync and separately reconciles repeated orders and missed refunds", capture, async t => {
  const { db, userId, deliveryIds } = await setup(t);
  const rows = records(userId);
  const bytes = Buffer.from("standard-webhooks-synthetic-test-only");
  const config = {
    products, accessToken: "polar_oat_synthetic", webhookSecret: "whsec_" + bytes.toString("base64"),
    server: "sandbox" as const, openedOn: "2025-11-01",
  };
  const gateway = createPolarGateway(config);
  const [initialOrder] = rows.orders;
  const noRefunds = { ...rows, orders: [{
    ...initialOrder, status: "paid", refunded_amount: 0, refunded_tax_amount: 0,
  }, ...rows.orders.slice(1)], refunds: [] };
  const listed = parseSubscriptions(page(rows.subscriptions));
  assert.ok(listed);

  const sign = (type: string, data: object, now = new Date()) => {
    const body = JSON.stringify({ type, timestamp: now.toISOString(), data });
    const id = randomUUID();
    deliveryIds.push(id);
    const timestamp = Math.floor(now.getTime() / 1000);
    const signature = createHmac("sha256", bytes).update(`${id}.${timestamp}.${body}`).digest("base64");
    return { body, now, headers: { "webhook-id": id, "webhook-timestamp": String(timestamp), "webhook-signature": "v1," + signature } };
  };

  let syncs = 0;
  const reconciliations: string[] = [];
  const deps = {
    db, gateway, sync: async (id: string) => {
      syncs++;
      await syncSubscription({
        config,
        gateway: { listSubscriptions: async (member: string) => { assert.equal(member, userId); return listed; } },
        readSource: async (member: string) => (await db.subscription.findUnique({ where: { userId: member } }))?.source ?? null,
        changePlan: input => changeUserPlan(db, input),
      }, id, observed);
      reconciliations.push(await reconcile(id, source(userId, noRefunds)));
    },
  };

  const notification = sign("subscription.updated", { customer: { external_id: userId }, order_id: initialOrder.id });
  const tampered = { ...notification, body: notification.body.replace(initialOrder.id, "unverified") };
  assert.equal(await processPolarWebhook(deps, tampered), "rejected");
  assert.equal(await db.subscription.findUnique({ where: { userId } }), null);
  assert.equal(await db.billingSnapshot.findUnique({ where: { userId } }), null);
  assert.equal(await db.polarWebhookDelivery.findUnique({ where: { id: notification.headers["webhook-id"] } }), null);
  assert.equal(await processPolarWebhook(deps, notification), "applied");
  assert.equal(await processPolarWebhook(deps, notification), "duplicate");
  assert.equal(await processPolarWebhook(deps, sign("order.paid", { customer: { external_id: userId }, id: initialOrder.id })), "applied");
  assert.deepEqual(reconciliations, ["applied", "unchanged"]);
  const entitlement = await db.subscription.findUniqueOrThrow({ where: { userId } });
  assert.equal(entitlement.source, "polar");
  assert.equal(entitlement.plan, "max");
  const movements = { where: { agreement: { userId } } };
  assert.deepEqual((await db.billingMovement.findMany({ ...movements, orderBy: { at: "asc" } })).map(row => row.kind), ["failed", "pending", "paid"]);

  const refundNotice = sign("refund.updated", { id: rows.refunds[0].id, customer_id: rows.refunds[0].customer_id, order_id: initialOrder.id });
  assert.equal(await processPolarWebhook(deps, refundNotice), "ignored");
  assert.equal(syncs, 2);
  assert.equal(await db.billingMovement.count(movements), 3);
  assert.equal(await reconcile(userId, source(userId, rows), newer), "applied");
  assert.equal(await db.billingMovement.count({ where: { agreement: { userId }, kind: "paid" } }), 1);
  assert.equal(await db.billingMovement.count({ where: { agreement: { userId }, kind: "refunded" } }), 2);
  assert.deepEqual(await db.subscription.findUnique({ where: { userId } }), entitlement);
});

it("distinguishes an empty batch from a complete refresh without contacting Polar", capture, async t => {
  const f = await batchFixture(t);
  await f.db.user.delete({ where: { id: f.userId } });
  assert.deepEqual(await f.run(1), {
    status: "empty", total: 0, applied: 0, unchanged: 0, deferred: 0, failed: 0, remaining: 0, requests: 0,
  });
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.equal(await f.db.billingSnapshot.count(), 0);
});

it("refreshes missing members before older evidence and releases totals only after full coverage", capture, async t => {
  const f = await batchFixture(t);
  const paid = f.userId;
  const manual = await f.addMember();
  const free = await f.addMember();
  t.mock.timers.enable({ apis: ["Date"], now: changed });
  const rows = f.evidence(paid);
  const access = await f.db.subscription.create({ data: {
    userId: paid, plan: "max", source: "polar", polarSubscriptionId: rows.subscriptions[0].id,
  } });
  const grant = await f.db.subscription.create({ data: { userId: manual, plan: "pro", source: "manual" } });
  const prior = records(paid);
  prior.orders[0] = { ...prior.orders[0], status: "paid", refunded_amount: 0, refunded_tax_amount: 0 };
  prior.refunds = [];
  assert.equal(await reconcile(paid, source(paid, prior)), "applied");
  assert.equal(await reconcile(manual, async () => Response.json(page([])), newer), "applied");
  f.supply(paid, rows, {
    payments: number => Response.json(page(number === 1 ? rows.payments.slice(0, 2) : rows.payments.slice(1), 2, 4)),
  });
  const missing = await f.summary(newer);
  assert.equal(missing.coverage?.covered, 2);
  assert.equal(missing.data, null);
  assert.deepEqual(await f.run(1), {
    status: "partial", total: 3, applied: 1, unchanged: 0, deferred: 0, failed: 0, remaining: 2, requests: 7,
  });
  assert.ok(f.visits[0] === free);
  assert.equal((await f.ledger(free))?.agreements.length, 0);
  const incomplete = await f.summary(changed);
  assert.equal(incomplete.state, "withheld");
  assert.equal(incomplete.coverage?.stale, 1);
  assert.equal(incomplete.data, null);

  assert.deepEqual(await f.run(3), {
    status: "complete", total: 3, applied: 2, unchanged: 1, deferred: 0, failed: 0, remaining: 0, requests: 16,
  });
  assert.ok(f.visits[1] === paid && f.visits[2] === manual && f.visits[3] === free);
  assert.deepEqual(await f.run(3), {
    status: "complete", total: 3, applied: 0, unchanged: 3, deferred: 0, failed: 0, remaining: 0, requests: 16,
  });
  const boundary = new Date(changed.getTime() + 36 * 3_600_000);
  const ready = await f.summary(boundary);
  assert.equal(ready.state, "ready");
  assert.equal(ready.coverage?.covered, 3);
  assert.equal(ready.data?.period.payments, 1);
  assert.equal(ready.data?.period.paidCents, 1200);
  assert.equal(ready.data?.period.refunds, 2);
  assert.equal(ready.data?.period.refundedCents, 440);
  assert.equal(ready.data?.current.arrCents, 29000);
  assert.equal(ready.data?.current.manualPaidPlans, 1);
  const expired = await f.summary(new Date(boundary.getTime() + 1));
  assert.equal(expired.state, "withheld");
  assert.equal(expired.coverage?.stale, 3);
  assert.equal(expired.data, null);
  assert.deepEqual(await f.db.subscription.findUnique({ where: { userId: paid } }), access);
  assert.deepEqual(await f.db.subscription.findUnique({ where: { userId: manual } }), grant);
  assert.equal(await f.db.subscription.findUnique({ where: { userId: free } }), null);
});

it("preserves subsecond starts and counts tax-inclusive initial and renewal charges only once across refreshes", capture, async t => {
  const f = await batchFixture(t);
  const other = await f.addMember();
  f.supply(f.userId, sandboxPurchase(f.evidence(f.userId), "initial"));
  f.supply(other, sandboxPurchase(f.evidence(other), "renewal"));
  t.mock.timers.enable({ apis: ["Date"], now: newer });

  const first = await f.run(2);
  assert.equal(first.status, "complete");
  assert.equal(first.applied, 2);
  const original = await f.ledger(f.userId);
  const renewal = await f.ledger(other);
  assert.equal(original?.agreements[0].startedAt?.getTime(), Date.parse(earlyStart));
  assert.equal(renewal?.agreements[0].startedAt?.getTime(), Date.parse(earlyStart));
  assert.deepEqual(original?.agreements[0].movements.map(row => [row.kind, row.amountCents, row.taxCents]), [
    ["paid", 1200, 0],
  ]);
  assert.deepEqual(renewal?.agreements[0].movements.map(row => [row.kind, row.amountCents, row.taxCents]), [
    ["paid", 1200, 100], ["paid", 1200, 100],
  ]);
  const repeat = await f.run(2);
  assert.equal(repeat.status, "complete");
  assert.equal(repeat.unchanged, 2);
  assert.deepEqual(await f.ledger(other), renewal);
  t.mock.timers.tick(1000);
  assert.equal((await f.run(2)).applied, 2);
  const summary = await f.summary(new Date());
  assert.equal(summary.state, "ready");
  assert.equal(summary.data?.period.payments, 3);
  assert.equal(summary.data?.period.paidCents, 3600);
  assert.equal(summary.data?.period.paidTaxCents, 200);
  assert.equal(summary.data?.period.refunds, 0);
  assert.equal(await f.db.billingMovement.count(), 3);
});

it("counts a partial refund against the tax-inclusive charge without duplicating the refunded tax", capture, async t => {
  const f = await batchFixture(t);
  const rows = f.evidence(f.userId);
  const refund = rows.refunds[0];
  const purchase = sandboxPurchase(rows, "renewal");
  const [order] = purchase.orders;
  order.status = "partially_refunded";
  order.refunded_amount = 300;
  order.refunded_tax_amount = 30;
  purchase.refunds = [{ ...refund, subscription_id: order.subscription_id }];
  f.supply(f.userId, purchase);
  t.mock.timers.enable({ apis: ["Date"], now: newer });
  assert.equal((await f.run(1)).status, "complete");
  const summary = await f.summary(newer);
  assert.equal(summary.data?.period.refunds, 1);
  assert.equal(summary.data?.period.refundedCents, 330);
  assert.equal(summary.data?.period.refundedTaxCents, 30);
  const before = await f.ledger(f.userId);
  t.mock.timers.tick(1000);
  order.refunded_tax_amount = 31;
  assert.equal((await f.run(1)).deferred, 1);
  assert.deepEqual(await f.ledger(f.userId), before);
});

it("retains the previous ledger when timestamps or tax-inclusive charges exceed the accepted boundaries", capture, async t => {
  const f = await batchFixture(t);
  const sample = () => sandboxPurchase(f.evidence(f.userId), "renewal");
  t.mock.timers.enable({ apis: ["Date"], now: observed });
  f.supply(f.userId, sample());
  assert.equal((await f.run(1)).status, "complete");
  const before = await f.ledger(f.userId);
  t.mock.timers.tick(1000);
  const invalid: [string, (rows: Records) => void][] = [
    ["one second early", rows => { rows.subscriptions[0].started_at = "2025-11-01T23:59:59.000Z"; }],
    ["before signup", rows => {
      const subscription = rows.subscriptions[0];
      subscription.created_at = "2025-11-01T00:00:00.100Z";
      subscription.started_at = "2025-10-31T23:59:59.999Z";
    }],
    ["different early period start", rows => { rows.subscriptions[0].current_period_start = "2025-11-01T23:59:59.002Z"; }],
    ["period ends at creation", rows => {
      rows.subscriptions[0].current_period_start = earlyStart;
      rows.subscriptions[0].current_period_end = created;
    }],
    ["future start", rows => {
      rows.subscriptions[0].started_at = "2025-11-19T00:00:00.000Z";
      rows.subscriptions[0].ended_at = null;
    }],
    ["end before start", rows => { rows.subscriptions[0].ended_at = "2025-11-01T23:59:59.000Z"; }],
    ["future end", rows => { rows.subscriptions[0].ended_at = "2025-11-19T00:00:00.000Z"; }],
    ["tax counted twice", rows => { rows.orders[0].items[0].tax_amount = 100; }],
    ["discount", rows => { rows.orders[0].discount_amount = 100; }],
    ["proration", rows => { rows.orders[1].items[0].proration = true; }],
    ["applied balance", rows => { rows.orders[0].applied_balance_amount = 1; }],
    ["subscription update", rows => { rows.orders[0].billing_reason = "subscription_update"; }],
    ["inconsistent gross amount", rows => { rows.orders[0].items[0].amount = 1199; }],
    ["inconsistent net amount", rows => { rows.orders[0].net_amount = 1099; }],
    ["zero net amount", rows => {
      rows.orders[0].net_amount = 0;
      rows.orders[0].tax_amount = 1200;
    }],
    ["wrong catalog price", rows => { rows.orders[0].items[0].product_price_id = "other-price"; }],
    ["wrong fixed amount", rows => { rows.subscriptions[0].prices[0].price_amount = 1199; }],
    ["wrong catalog product", rows => {
      const order = rows.orders[0];
      order.product = f.evidence(f.userId).subscriptions[0].product;
      order.product_id = order.product.id;
    }],
    ["multiple items", rows => { rows.orders[0].items.push({ ...rows.orders[0].items[0], id: "another-item" }); }],
    ["wrong collection", rows => { rows.payments[0].amount = 1300; }],
    ["duplicate charge", rows => { rows.payments.push({ ...rows.payments[0], id: "another-payment" }); }],
    ["unconfirmed refund", rows => {
      rows.orders[0].status = "partially_refunded";
      rows.orders[0].refunded_amount = 100;
    }],
  ];
  for (const [name, mutate] of invalid) {
    const rows = sample();
    mutate(rows);
    f.supply(f.userId, rows);
    const result = await f.run(1);
    assert.equal(result.status, "partial", name);
    assert.equal(result.deferred, 1, name);
    assert.equal(result.applied, 0, name);
    assert.deepEqual(await f.ledger(f.userId), before, name);
  }
});

it("preserves prior evidence on invalid data and a rate limit and allows a later member to advance", capture, async t => {
  const f = await batchFixture(t);
  const other = await f.addMember();
  t.mock.timers.enable({ apis: ["Date"], now: changed });
  assert.equal(await reconcile(f.userId, source(f.userId, records(f.userId))), "applied");
  assert.equal(await reconcile(other, async () => Response.json(page([])), newer), "applied");
  const before = await f.ledger(f.userId);
  const rows = f.evidence(f.userId);
  f.supply(f.userId, rows, { refunds: () => Response.json(page([])) });
  const rejected = await f.run(1);
  assert.equal(rejected.status, "partial");
  assert.equal(rejected.deferred, 1);
  assert.equal(rejected.remaining, 2);
  assert.deepEqual(await f.ledger(f.userId), before);
  const next = await f.run(1, 1);
  assert.equal(next.applied, 1);
  assert.ok(f.visits[1] === other);
  assert.equal((await f.ledger(other))?.observedAt.getTime(), changed.getTime());

  f.supply(f.userId, rows, { orders: () => new Response(null, { status: 429 }) });
  assert.deepEqual(await f.run(2), {
    status: "stopped", total: 2, applied: 0, unchanged: 0, deferred: 0, failed: 1, remaining: 2, requests: 6,
  });
  assert.equal(f.visits.length, 3);
  assert.deepEqual(await f.ledger(f.userId), before);
  assert.equal((await f.summary(changed)).state, "withheld");
  f.supply(f.userId, rows);
  assert.equal((await f.run(2)).status, "complete");
  assert.equal((await f.summary(changed)).state, "ready");
});

it("keeps paid history when a successful sandbox read returns an empty account", capture, async t => {
  const f = await batchFixture(t);
  assert.equal(await reconcile(f.userId, source(f.userId, records(f.userId))), "applied");
  const before = await f.ledger(f.userId);
  const result = await f.run(1);
  assert.equal(result.status, "partial");
  assert.equal(result.deferred, 1);
  assert.equal(result.remaining, 1);
  assert.deepEqual(await f.ledger(f.userId), before);
});

it("discards a delayed batch after a newer observation commits during the read", capture, async t => {
  const f = await batchFixture(t);
  const rows = f.evidence(f.userId);
  const delayed = checkpoint();
  f.supply(f.userId, rows, {
    subscriptions: async () => {
      await delayed.hook();
      return Response.json(page(rows.subscriptions));
    },
  });
  t.mock.timers.enable({ apis: ["Date"], now: observed });
  const earlier = f.run(1);
  try {
    await delayed.entered();
    t.mock.timers.tick(1000);
    const updated = f.evidence(f.userId);
    updated.subscriptions[0].cancel_at_period_end = false;
    f.supply(f.userId, updated);
    assert.equal((await f.run(1)).status, "complete");
  } finally {
    delayed.release();
  }
  const late = await earlier;
  assert.equal(late.status, "partial");
  assert.equal(late.deferred, 1);
  assert.equal(late.applied, 0);
  const ledger = await f.ledger(f.userId);
  assert.equal(ledger?.observedAt.getTime(), observed.getTime() + 1000);
  assert.equal(ledger?.agreements.find(row => row.plan === "max")?.cancelAtPeriodEnd, false);
});

it("does not restore deleted evidence or mark a new member as covered during a batch", capture, async t => {
  const f = await batchFixture(t);
  assert.equal(await reconcile(f.userId, source(f.userId, records(f.userId))), "applied");
  const delayed = checkpoint();
  const rows = f.evidence(f.userId);
  f.supply(f.userId, rows, {
    orders: async () => {
      await delayed.hook();
      return Response.json(page(rows.orders));
    },
  });
  const pending = f.run(1);
  try {
    await delayed.entered();
    await f.db.user.delete({ where: { id: f.userId } });
    await f.addMember();
  } finally {
    delayed.release();
  }
  const result = await pending;
  assert.equal(result.status, "partial");
  assert.equal(result.total, 1);
  assert.equal(result.deferred, 1);
  assert.equal(result.remaining, 1);
  assert.equal(await f.db.billingSnapshot.count(), 0);
  assert.equal(await f.db.billingMovement.count(), 0);
  assert.equal((await f.run(1)).status, "complete");
  assert.equal(await f.db.billingSnapshot.count(), 1);
});

it("stops at the shared 80-request limit and resumes with the missing member", capture, async t => {
  const f = await batchFixture(t);
  for (let i = 0; i < 25; i++) await f.addMember();
  const result = await f.run(26);
  assert.deepEqual(result, {
    status: "stopped", total: 26, applied: 25, unchanged: 0, deferred: 0, failed: 1, remaining: 1, requests: 80,
  });
  assert.equal(f.fetch.mock.callCount(), 80);
  assert.equal(await f.db.billingSnapshot.count(), 25);
  const missing = f.visits[25];
  assert.equal(await f.ledger(missing), null);
  const retry = await f.run(1);
  assert.equal(retry.applied, 1);
  assert.ok(f.visits[26] === missing);
  assert.equal(await f.db.billingSnapshot.count(), 26);
});

it("blocks candidate I/O for inactive settings and budgets, and checks the actual database and active owner before reading Polar", capture, async t => {
  const f = await productionFixture(t, true);
  const valid = process.env;
  const connect = t.mock.method(pg.Pool.prototype, "connect");
  for (const change of [
    { STAGEKEEPER_BILLING_CANDIDATE: undefined }, { STAGEKEEPER_BILLING_CANDIDATE: "collect " },
    { STAGEKEEPER_BILLING_EVIDENCE_MODE: "dry-run" }, { STAGEKEEPER_LOCAL_BILLING_LEDGER: "1" },
    { VERCEL: undefined }, { VERCEL_ENV: "preview" }, { VERCEL_TARGET_ENV: "preview" },
    { ADMIN_REALM: "local" }, { ADMIN_OWNER_AUTH: undefined }, { ADMIN_SERVICE_ORIGIN: "https://example.invalid" },
    { POLAR_SERVER: "sandbox" }, { STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN: valid.POLAR_ACCESS_TOKEN },
  ]) {
    process.env = { ...valid, ...change };
    assert.equal((await runProductionBillingCandidate(90_000)).status, "closed", Object.keys(change).join(","));
  }
  process.env = valid;
  for (const remaining of [69_999, NaN, Infinity]) {
    assert.equal((await runProductionBillingCandidate(remaining)).status, "budget");
  }
  assert.equal(connect.mock.callCount(), 0);
  connect.mock.restore();

  process.env = { ...valid, DATABASE_URL: valid.DATABASE_URL?.replace(/\/[^/]+$/, "/stagekeeper_test_other") };
  assert.equal((await runProductionBillingCandidate(90_000)).status, "closed");
  process.env = valid;
  await f.db.adminOperator.update({ where: { githubId: f.owner }, data: { active: false } });
  assert.equal((await runProductionBillingCandidate(90_000)).status, "closed");
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.equal(await f.db.billingCandidateScope.count(), 0);
});

it("abandons collection when preflight consumes the read budget or the configured organization changes", capture, async t => {
  const f = await productionFixture(t, true);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const probe = observeQueries(t, sql => { if (sql.includes("current_database()")) now += 1_001; });
  assert.equal((await runProductionBillingCandidate(71_000)).status, "budget");
  probe.mock.restore();
  const changed = observeQueries(t, sql => {
    if (sql.includes("current_database()")) process.env.STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID = randomUUID();
  });
  assert.equal((await runProductionBillingCandidate(90_000)).status, "closed");
  changed.mock.restore();
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.equal(await f.db.billingCandidateScope.count(), 0);
});

it("collects an organization above the member cap, preserves existing rights and keeps the last candidate on failure", capture, async t => {
  const f = await productionFixture(t, true);
  const scope = { key: key("organization", f.organizationId) };
  for (let index = 0; index < 10; index++) await f.addMember();
  const manual = await f.db.subscription.create({ data: { userId: f.userId, plan: "pro", source: "manual" } });
  const rows = f.evidence(f.userId);
  f.supplyOrganization(rows);
  const cleanup = { attemptsDeleted: 0, deliveriesDeleted: 0, connectionsExpired: 0, credentialsRotated: 0, cleanupComplete: true, cleanupBatches: 4 };
  const { GET } = loadModule<typeof import("../../../src/app/api/cron/github-maintenance/route")>(
    "src/app/api/cron/github-maintenance/route.ts", {
      "@/server/github/api.server": { maintainGitHubConnections: async () => cleanup },
      "@/server/account/api.server": { purgeAccountDeletionRecords: async () => 0 },
    }, { process, Buffer, Response },
  );
  const info = t.mock.method(console, "info", () => undefined);
  const warn = t.mock.method(console, "warn", () => undefined);
  process.env.CRON_SECRET = "synthetic-maintenance-secret".repeat(2);
  const response = await GET(new Request("https://stagekeeper.test/api/cron/github-maintenance", {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), cleanup);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(warn.mock.calls[0].arguments[1].status, "over-limit");
  assert.equal(info.mock.callCount(), 1);
  const first = info.mock.calls[0].arguments[1] as Awaited<ReturnType<typeof runProductionBillingCandidate>>;
  const paths = f.fetch.mock.calls.map(call => new URL(new Request(call.arguments[0]).url).pathname.split("/")[2]);
  assert.deepEqual(paths, ["products", "products", "products", "products", "subscriptions", "orders", "payments", "refunds", "disputes"]);
  const { elapsedMs, ...counts } = first;
  assert.deepEqual(counts, {
    status: "applied", requests: 9, rows: { subscriptions: 2, orders: 2, payments: 4, refunds: 5, disputes: 0 },
    changed: 13, excluded: 0,
  });
  assert.ok(elapsedMs >= 0);
  const replay = await runProductionBillingCandidate(90_000);
  assert.equal(replay.status, "unchanged");
  assert.equal(replay.changed, 0);
  assert.equal(replay.requests, 9);
  assert.equal(await f.db.billingCandidateAgreement.count({ where: { scopeKey: scope.key } }), 2);
  const movement = await f.db.billingCandidateMovement.findUniqueOrThrow({ where: { key: key("payment", rows.payments[1].id) } });
  assert.deepEqual([movement.kind, movement.amountCents, movement.taxCents], ["paid", 1200, 100]);
  assert.equal(await f.db.billingSnapshot.count(), 0);
  assert.deepEqual(await f.db.subscription.findUnique({ where: { userId: f.userId } }), manual);

  const prior = await f.db.billingCandidateScope.findUniqueOrThrow({ where: scope });
  f.fetch.mock.mockImplementationOnce(async () => new Response("private fixture detail", { status: 401 }));
  const denied = await runProductionBillingCandidate(90_000);
  assert.equal(denied.status, "auth");
  assert.equal(denied.requests, 1);
  assert.equal(f.fetch.mock.callCount(), 19);
  assert.deepEqual(await f.db.billingCandidateScope.findUnique({ where: scope }), prior);
  assert.doesNotMatch(JSON.stringify([first, replay, denied]), /fixture-pii|private fixture detail|polar_oat_|customer-|order-/);
  assert.ok(!JSON.stringify([first, replay, denied]).includes(f.userId));
  assert.ok(!JSON.stringify([first, replay, denied]).includes(f.organizationId));
});

it("keeps the production refresh closed on invalid configuration or inactive ownership and skips a short budget", capture, async t => {
  const f = await productionFixture(t);
  const valid = process.env;
  const connect = t.mock.method(pg.Pool.prototype, "connect");
  delete process.env.STAGEKEEPER_BILLING_EVIDENCE_MODE;
  assert.equal((await f.refresh()).status, "closed");
  assert.equal(connect.mock.callCount(), 0);
  process.env.STAGEKEEPER_BILLING_EVIDENCE_MODE = "apply";
  assert.equal((await f.refresh(69_999)).status, "skipped");
  assert.equal(connect.mock.callCount(), 0);
  connect.mock.restore();
  const invalid = [
    { STAGEKEEPER_BILLING_EVIDENCE_MODE: "apply " },
    { STAGEKEEPER_LOCAL_BILLING_LEDGER: "1" },
    { VERCEL: undefined }, { VERCEL_ENV: "preview" }, { NODE_ENV: "test" as const },
    { ADMIN_REALM: "local" }, { ADMIN_OWNER_AUTH: undefined }, { ADMIN_OWNER_GITHUB_ID: "1" },
    { ADMIN_SERVICE_ORIGIN: "https://example.invalid" }, { HARNESS_PUBLIC_URL: "https://example.invalid" },
    { ADMIN_METRICS_EXCLUDED_GITHUB_IDS: "12,invalid" },
    { DATABASE_URL: valid.DATABASE_URL?.replace(/\/[^/]+$/, "/stagekeeper_test_other") },
    { POLAR_SERVER: "sandbox" }, { POLAR_PRODUCT_MAX_YEARLY: undefined },
    { STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID: undefined },
    { STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN: undefined },
    { STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN: valid.POLAR_ACCESS_TOKEN },
    { STAGEKEEPER_POLAR_SANDBOX_ORGANIZATION_ID: f.organizationId },
  ];
  for (const change of invalid) {
    process.env = { ...valid, ...change };
    assert.equal((await f.refresh()).status, "closed", Object.keys(change).join(","));
  }
  process.env = valid;
  await f.db.adminOperator.update({ where: { githubId: f.owner }, data: { active: false } });
  assert.equal((await f.refresh()).status, "closed");
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.equal(await f.db.billingSnapshot.count(), 0);
});

it("allows a new connection taking over one second to plan an empty and a populated dry run", capture, async t => {
  const f = await productionFixture(t);
  process.env.STAGEKEEPER_BILLING_EVIDENCE_MODE = "dry-run";
  await f.db.user.update({ where: { id: f.userId }, data: { githubId: f.owner } });
  const connect = pg.Pool.prototype.connect;
  const delayed = t.mock.method(pg.Pool.prototype, "connect", async function (this: pg.Pool) {
    const client = await Reflect.apply(connect, this, []);
    await delay(1100);
    return client;
  });
  const empty = await f.refresh();
  delayed.mock.restore();
  assert.equal(delayed.mock.callCount(), 1);
  assert.equal(empty.status, "empty");
  assert.equal(empty.total, 0);
  assert.equal(empty.minimumRequests, 0);
  assert.ok(!Object.hasOwn(empty, "failure"));
  await f.addMember();
  const plan = await f.refresh();
  assert.equal(plan.status, "dry-run");
  assert.equal(plan.total, 1);
  assert.equal(plan.minimumRequests, 7);
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.equal(await f.db.billingSnapshot.count(), 0);
});

function observeQueries(t: TestContext, after: (sql: string) => void | Promise<void>) {
  const query = pg.Client.prototype.query;
  return t.mock.method(pg.Client.prototype, "query", async function (this: pg.Client, input: pg.QueryConfig | string) {
    const result = await Reflect.apply(query, this, [input]);
    await after(typeof input === "string" ? input : input.text);
    return result;
  });
}

function assertSelectionFailure(
  result: Awaited<ReturnType<typeof runProductionBillingEvidence>>, stage: string, reason: string,
) {
  assert.equal(result.status, "stopped");
  assert.equal(result.failed, 1);
  assert.equal(result.requests, 0);
  assert.equal(result.applied, 0);
  assert.equal(result.failure?.stage, stage);
  assert.equal(result.failure?.reason, reason);
  assert.ok(Number.isSafeInteger(result.failure?.elapsedMs) && result.failure!.elapsedMs >= 0);
  assert.deepEqual(Object.keys(result.failure!).sort(), ["elapsedMs", "reason", "stage"]);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-private|SELECT|password|polar_oat_/);
}

it("distinguishes a delayed transaction start from a four-second timeout inside the read-only body", capture, async t => {
  const f = await productionFixture(t);
  process.env.STAGEKEEPER_BILLING_EVIDENCE_MODE = "dry-run";
  const connect = pg.Pool.prototype.connect;
  const rolledBack = checkpoint();
  const rollback = observeQueries(t, async sql => {
    if (sql === "ROLLBACK") await rolledBack.hook();
  });
  const delayed = t.mock.method(pg.Pool.prototype, "connect", async function (this: pg.Pool) {
    const client = await Reflect.apply(connect, this, []);
    await delay(5100);
    return client;
  });
  try {
    const start = await f.refresh();
    assertSelectionFailure(start, "start", "transaction-start");
    assert.ok(start.failure!.elapsedMs >= 4990);
    await rolledBack.entered();
  } finally {
    rolledBack.release();
    rollback.mock.restore();
    delayed.mock.restore();
  }
  const body = observeQueries(t, async sql => {
    if (sql.includes("current_database()")) await delay(4100);
  });
  const expired = await f.refresh();
  body.mock.restore();
  assertSelectionFailure(expired, "count", "transaction-body");
  assert.ok(expired.failure!.elapsedMs >= 3990);
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.equal(await f.db.billingSnapshot.count(), 0);
});

it("reports only the failed selection stage and safe reason when PostgreSQL rejects a read", capture, async t => {
  const f = await productionFixture(t);
  const errors = [
    ["SET TRANSACTION READ ONLY", "read-only", "57014", "sql-cancelled"],
    ["current_database()", "scope", "42501", "sql-permission"],
    ["count(*)::int AS total", "count", "55P03", "sql-lock"],
    ["ORDER BY snapshot", "list", "08006", "sql-connection"],
    ["count(*)::int AS total", "count", "42P01", "sql-other"],
    ["current_database()", "scope", undefined, "other"],
    ["COMMIT", "finish", undefined, "other"],
  ] as const;
  for (const [sql, stage, code, reason] of errors) {
    const failed = observeQueries(t, statement => {
      if (!statement.includes(sql)) return;
      const error = new Error("synthetic-private password SELECT polar_oat_sensitive");
      throw code ? Object.assign(error, { code, severity: "ERROR" }) : error;
    });
    const result = await f.refresh();
    failed.mock.restore();
    assertSelectionFailure(result, stage, reason);
  }
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.equal(await f.db.billingSnapshot.count(), 0);
});

it("keeps the final coverage check on the one-second start budget after saving evidence", capture, async t => {
  const f = await productionFixture(t);
  const connect = pg.Pool.prototype.connect;
  const rolledBack = checkpoint();
  const rollback = observeQueries(t, async sql => {
    if (sql === "ROLLBACK") await rolledBack.hook();
  });
  let acquisitions = 0;
  const delayed = t.mock.method(pg.Pool.prototype, "connect", async function (this: pg.Pool) {
    const client = await Reflect.apply(connect, this, []);
    if (++acquisitions === 3) await delay(1100);
    return client;
  });
  try {
    const result = await f.refresh();
    assert.equal(result.status, "stopped");
    assert.equal(result.applied, 1);
    assert.equal(result.failed, 1);
    assert.ok(!Object.hasOwn(result, "failure"));
    await rolledBack.entered();
  } finally {
    rolledBack.release();
    rollback.mock.restore();
    delayed.mock.restore();
  }
  assert.equal(await f.db.billingSnapshot.count(), 1);
});

it("plans the eligible population without provider calls or writes and stops above the apply limit", capture, async t => {
  const f = await productionFixture(t);
  await f.db.user.update({ where: { id: f.userId }, data: { githubId: f.owner } });
  assert.equal((await f.refresh()).status, "empty");
  process.env.STAGEKEEPER_BILLING_EVIDENCE_MODE = "dry-run";
  delete process.env.STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN;
  delete process.env.POLAR_ACCESS_TOKEN;
  assert.equal((await f.refresh()).status, "empty");
  for (let i = 0; i < 11; i++) await f.addMember();
  const plan = await f.refresh();
  assert.equal(plan.status, "dry-run");
  assert.equal(plan.total, 11);
  assert.equal(plan.minimumRequests, 37);
  assert.equal(plan.remaining, 11);
  process.env.STAGEKEEPER_BILLING_EVIDENCE_MODE = "apply";
  process.env.POLAR_ACCESS_TOKEN = "polar_oat_synthetic_checkout_only";
  process.env.STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN = "polar_oat_synthetic_evidence_only";
  assert.equal((await f.refresh()).status, "over-limit");
  assert.equal(f.fetch.mock.callCount(), 0);
  assert.equal(await f.db.billingSnapshot.count(), 0);
});

it("refreshes only eligible production accounts and preserves entitlements and totals on retry", capture, async t => {
  const f = await productionFixture(t);
  const paid = f.userId;
  const manual = await f.addMember();
  const free = await f.addMember();
  const operator = await f.addMember();
  const inactive = await f.addMember();
  const excluded = await f.addMember();
  await f.register(f.owner + 1, false);
  await f.db.user.update({ where: { id: operator }, data: { githubId: f.owner } });
  await f.db.user.update({ where: { id: inactive }, data: { githubId: f.owner + 1 } });
  await f.db.user.update({ where: { id: excluded }, data: { githubId: f.owner + 2 } });
  process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS = String(f.owner + 2);
  const rows = f.evidence(paid);
  f.supply(paid, rows);
  await f.db.subscription.createMany({ data: [
    { userId: paid, source: "polar", plan: "max", polarSubscriptionId: rows.subscriptions[0].id },
    { userId: manual, source: "manual", plan: "pro" },
  ] });
  const before = await f.db.subscription.findMany({ orderBy: { userId: "asc" } });
  t.mock.timers.enable({ apis: ["Date"], now: changed });
  assert.deepEqual(await f.refresh(), {
    status: "complete", total: 3, minimumRequests: 13, applied: 3, unchanged: 0, deferred: 0, failed: 0, remaining: 0, requests: 15,
  });
  assert.equal(f.visits.length, 3);
  assert.ok([paid, free, manual].every(id => f.visits.includes(id)));
  assert.equal(await f.db.billingSnapshot.count({ where: { userId: { in: [operator, inactive, excluded] } } }), 0);
  assert.equal((await f.refresh()).unchanged, 3);
  t.mock.timers.tick(1000);
  assert.equal((await f.refresh()).status, "complete");
  const summary = await f.summary(new Date());
  assert.equal(summary.state, "ready");
  assert.equal(summary.coverage?.covered, 3);
  assert.equal(summary.data?.period.payments, 1);
  assert.equal(summary.data?.period.refunds, 2);
  assert.equal(summary.data?.period.paidCents, 1200);
  assert.equal(summary.data?.period.refundedCents, 440);
  assert.deepEqual(await f.db.subscription.findMany({ orderBy: { userId: "asc" } }), before);
});

it("stops production reads on a rate limit without replacing the oldest ledger or advancing later accounts", capture, async t => {
  const f = await productionFixture(t);
  const rows = f.evidence(f.userId);
  t.mock.timers.enable({ apis: ["Date"], now: observed });
  f.supply(f.userId, rows);
  assert.equal((await f.refresh()).status, "complete");
  const before = await f.ledger(f.userId);
  const later = await f.addMember();
  const next = await f.db.billingSnapshot.create({ data: { userId: later, observedAt: newer, digest: key("snapshot", later) } });
  f.supply(f.userId, rows, { orders: () => new Response(null, { status: 429 }) });
  t.mock.timers.tick(2 * 86_400_000);
  const result = await f.refresh();
  assert.equal(result.status, "stopped");
  assert.equal(result.failed, 1);
  assert.equal(result.remaining, 2);
  assert.equal(result.requests, 6);
  assert.equal(f.visits.length, 2);
  assert.ok(f.visits[1] === f.userId);
  assert.deepEqual(await f.ledger(f.userId), before);
  assert.deepEqual(await f.db.billingSnapshot.findUnique({ where: { userId: later } }), next);
});

it("checks production operator eligibility again after a delayed provider read", capture, async t => {
  const f = await productionFixture(t);
  const rows = f.evidence(f.userId);
  const delayed = checkpoint();
  f.supply(f.userId, rows, {
    orders: async () => {
      await delayed.hook();
      return Response.json(page(rows.orders));
    },
  });
  const pending = f.refresh();
  try {
    await delayed.entered();
    await f.db.user.update({ where: { id: f.userId }, data: { githubId: f.owner + 1 } });
    await f.register(f.owner + 1, false);
  } finally {
    delayed.release();
  }
  const result = await pending;
  assert.equal(result.status, "partial");
  assert.equal(result.deferred, 1);
  assert.equal(result.applied, 0);
  assert.equal(await f.ledger(f.userId), null);
  assert.equal((await f.refresh()).status, "empty");
});
