import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { productionEvidence } from "./evidence-sandbox";
import { OrganizationReadFailure, productionOrganizationConfig, readOrganizationEvidence } from "./organization-source";

const id = (n: number) => "00000000-0000-4000-8000-00000000000" + n;
const organizationId = id(5);
const products = { pro: { month: id(1), year: id(2) }, max: { month: id(3), year: id(4) } };
const catalog = [products.pro, products.max].flatMap(plan => Object.entries(plan).map(([interval, id]) => ({
  id, organization_id: organizationId, is_recurring: true, recurring_interval: interval, recurring_interval_count: 1,
})));
const production = {
  NODE_ENV: "production" as const, VERCEL: "1", VERCEL_ENV: "production",
  ADMIN_REALM: "production", ADMIN_SERVICE_ORIGIN: "https://stagekeeper.dev",
  ADMIN_OWNER_GITHUB_ID: "1", ADMIN_OWNER_AUTH: "github", DATABASE_URL: "postgresql://fixture.invalid/synthetic",
  POLAR_SERVER: "production", POLAR_OPENED_ON: "2025-11-01",
  POLAR_ACCESS_TOKEN: "polar_oat_synthetic_checkout_only", POLAR_WEBHOOK_SECRET: "synthetic-webhook-fixture",
  POLAR_PRODUCT_PRO_MONTHLY: products.pro.month, POLAR_PRODUCT_PRO_YEARLY: products.pro.year,
  POLAR_PRODUCT_MAX_MONTHLY: products.max.month, POLAR_PRODUCT_MAX_YEARLY: products.max.year,
  STAGEKEEPER_BILLING_EVIDENCE_MODE: "apply", STAGEKEEPER_BILLING_CANDIDATE: "collect",
  STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN: "polar_oat_synthetic_evidence_only",
  STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID: organizationId,
};

function records(members: number, ordersPerMember = 1) {
  const created_at = "2025-11-02T00:00:00Z";
  const object = { created_at, modified_at: null, currency: "usd" };
  const product = catalog[0];
  const subscriptions = Array.from({ length: members }, (_, index) => {
    const customer = {
      id: "customer-" + index, external_id: "member-" + index, organization_id: organizationId,
      deleted_at: null, email: "private@example.invalid",
    };
    const subscription = {
      ...object, id: "subscription-" + index, customer_id: customer.id, product_id: product.id,
      recurring_interval: "month", recurring_interval_count: 1, units: null,
    };
    return {
      ...subscription, product, customer, status: "active", amount: 1000,
      current_period_start: created_at, current_period_end: "2025-12-02T00:00:00Z",
      started_at: created_at, ended_at: null, cancel_at_period_end: false, meters: [],
      prices: [{ id: "price", product_id: product.id, amount_type: "fixed", source: "catalog", price_currency: "usd", price_amount: 1000 }],
    };
  });
  const orders = subscriptions.flatMap(subscription => Array.from({ length: ordersPerMember }, (_, index) => ({
    ...object, id: "order-" + subscription.id + "-" + index, customer: subscription.customer,
    customer_id: subscription.customer_id, product, product_id: product.id, subscription, subscription_id: subscription.id,
    billing_reason: "subscription_cycle", units: null, status: "paid", paid: true,
    subtotal_amount: 1000, discount_amount: 0, net_amount: 1000, tax_amount: 0, total_amount: 1000,
    due_amount: 1000, applied_balance_amount: 0, refunded_amount: 0, refunded_tax_amount: 0,
    items: [{ id: "item-" + subscription.id + "-" + index, amount: 1000, tax_amount: 0, proration: false,
      product_price_id: "price", start_timestamp: null, end_timestamp: null }],
  })));
  const payments = orders.map(order => ({
    ...object, id: "payment-" + order.id, order_id: order.id, organization_id: organizationId,
    status: "succeeded", amount: 1000, method_metadata: { last4: "synthetic-card" },
  }));
  const refunds = orders.slice(0, 120).map(order => ({
    ...object, id: "refund-" + order.id, order_id: order.id, organization_id: organizationId,
    customer_id: order.customer_id, subscription_id: order.subscription_id, status: "failed",
    amount: 100, tax_amount: 0, dispute: null,
  }));
  const disputes: { id: string; organization_id: string; order_id: string }[] = [];
  return { subscriptions, orders, payments, refunds, disputes };
}

type Records = ReturnType<typeof records>;
function fixture(t: TestContext, rows = records(0)) {
  const original = process.env;
  process.env = { ...production };
  t.after(() => { process.env = original; });
  const requests: Request[] = [];
  const fetch = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const request = new Request(input);
    requests.push(request);
    const url = new URL(request.url);
    const [, , resource, id] = url.pathname.split("/");
    if (resource === "products") return Response.json(catalog.find(item => item.id === id));
    const items = rows[resource as keyof Records];
    const start = (Number(url.searchParams.get("page")) - 1) * 100;
    return Response.json({
      items: items.slice(start, start + 100),
      pagination: { total_count: items.length, max_page: Math.ceil(items.length / 100) },
    });
  });
  return { requests, fetch };
}

function failure(reason: OrganizationReadFailure["reason"], requests: number) {
  return (error: unknown) => error instanceof OrganizationReadFailure && error.reason === reason && error.requests === requests;
}

it("requires explicit collection, production scope and separate read credentials before any provider call", async t => {
  const { fetch } = fixture(t);
  assert.deepEqual(productionOrganizationConfig(), { organizationId, products });
  for (const change of [
    { STAGEKEEPER_BILLING_CANDIDATE: "" }, { STAGEKEEPER_BILLING_CANDIDATE: "compare" },
    { STAGEKEEPER_BILLING_CANDIDATE: "Collect" }, { STAGEKEEPER_BILLING_EVIDENCE_MODE: "dry-run" },
    { VERCEL_ENV: "preview" }, { VERCEL_TARGET_ENV: "preview" }, { ADMIN_OWNER_GITHUB_ID: "" },
    { DATABASE_URL: "" }, { POLAR_SERVER: "sandbox" }, { STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN: "" },
    { STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN: production.POLAR_ACCESS_TOKEN },
    { STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID: products.pro.month },
  ]) {
    process.env = { ...production, ...change };
    assert.equal(productionOrganizationConfig(), null);
    await assert.rejects(readOrganizationEvidence(70_000), failure("closed", 0));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

it("reads only four catalog items and five organization lists even for an empty organization", async t => {
  const { requests, fetch } = fixture(t);
  const result = await readOrganizationEvidence(70_000);
  assert.deepEqual(result, {
    organizationId, products, members: new Map(), requests: 9,
    rows: { subscriptions: 0, orders: 0, payments: 0, refunds: 0, disputes: 0 },
  });
  assert.deepEqual(requests.map(request => new URL(request.url).pathname), [
    ...catalog.map(product => "/v1/products/" + product.id),
    "/v1/subscriptions/", "/v1/orders/", "/v1/payments/", "/v1/refunds/", "/v1/disputes/",
  ]);
  for (const [index, request] of requests.entries()) {
    const url = new URL(request.url);
    assert.equal(url.origin, "https://api.polar.sh");
    assert.equal(request.method, "GET");
    assert.equal(request.redirect, "error");
    assert.equal(request.credentials, "omit");
    assert.equal(request.cache, "no-store");
    assert.equal(request.headers.get("Polar-Organization"), organizationId);
    assert.equal(request.headers.get("Polar-Version"), "2026-10");
    assert.ok(request.headers.get("Authorization") === "Bearer " + production.STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN);
    assert.deepEqual(Object.fromEntries(url.searchParams), index < 4 ? {} : {
      organization_id: organizationId, page: "1", limit: "100", sorting: index === 4 ? "-started_at" : "-created_at",
    });
  }
  const { transport } = await productionEvidence()!.verifyProducts();
  await assert.rejects(transport(new Request(requests[4].url.replace("api.polar.sh", "billing-evidence.invalid"), {
    headers: requests[4].headers,
  })), /Production read denied/);
  assert.equal(fetch.mock.callCount(), 13);
});

it("separates two members by verified subscription and order links and strips private metadata", async t => {
  const rows = records(2);
  rows.orders.reverse();
  rows.refunds.reverse();
  fixture(t, rows);
  const result = await readOrganizationEvidence(70_000);
  const first = result.members.get("member-0");
  const second = result.members.get("member-1");
  assert.equal(result.members.size, 2);
  assert.equal(first?.payments[0].order_id, first?.orders[0].id);
  assert.equal(first?.refunds[0].customer_id, "customer-0");
  assert.equal(second?.payments[0].order_id, second?.orders[0].id);
  assert.equal(second?.refunds[0].customer_id, "customer-1");
  assert.equal(first?.orders[0].subscription_id, "subscription-0");
  assert.equal(second?.orders[0].subscription_id, "subscription-1");
  assert.doesNotMatch(JSON.stringify([...result.members]), /private@example|synthetic-card/);
});

it("rejects conflicting members, orphaned orders or payments, foreign organizations and disputed rows", async t => {
  const rows = records(2);
  const { fetch } = fixture(t, rows);
  for (const change of [
    (rows: Records) => { rows.subscriptions[0].customer.external_id = "member-1"; },
    (rows: Records) => { rows.subscriptions[0].customer.id = "customer-1"; },
    (rows: Records) => { rows.subscriptions[0].customer.organization_id = id(6); },
    (rows: Records) => { rows.orders[0].product = { ...catalog[0], organization_id: id(6) }; },
    (rows: Records) => { rows.orders[0].subscription_id = rows.subscriptions[1].id; },
    (rows: Records) => { rows.orders[0].subscription = { ...rows.subscriptions[0], customer_id: "customer-1" }; },
    (rows: Records) => { rows.orders[0].subscription = { ...rows.subscriptions[0], product_id: id(6) }; },
    (rows: Records) => { rows.payments[0].order_id = "absent"; },
    (rows: Records) => { rows.payments[0].organization_id = id(6); },
    (rows: Records) => { rows.refunds[0].customer_id = "customer-1"; },
    (rows: Records) => { rows.refunds[0].subscription_id = "subscription-1"; },
    (rows: Records) => { rows.refunds[0].organization_id = id(6); },
    (rows: Records) => { rows.disputes.push({ id: "dispute", organization_id: organizationId, order_id: rows.orders[0].id }); },
  ]) {
    Object.assign(rows, records(2));
    change(rows);
    const before = fetch.mock.callCount();
    await assert.rejects(readOrganizationEvidence(70_000), failure("invalid", 9));
    assert.equal(fetch.mock.callCount() - before, 9);
  }
});

it("refuses incomplete, duplicate or changing pages without starting the next resource", async t => {
  const rows = records(101);
  const { fetch } = fixture(t, rows);
  for (const change of ["duplicate", "missing", "count", "pages"]) {
    const before = fetch.mock.callCount();
    fetch.mock.mockImplementationOnce(async () => Response.json({
      items: change === "missing" ? [] : [rows.subscriptions[change === "duplicate" ? 0 : 100]],
      pagination: { total_count: change === "count" ? 102 : 101, max_page: change === "pages" ? 3 : 2 },
    }), before + 5);
    await assert.rejects(readOrganizationEvidence(70_000), failure("invalid", 6));
    assert.equal(fetch.mock.callCount() - before, 6);
  }
});

it("reads 5,720 rows in 63 calls and reports all 5,728 rows when eight disputes block collection", async t => {
  const rows = records(500, 5);
  rows.payments.push(...rows.payments.slice(0, 100).map(row => ({ ...row, id: "failed-" + row.id, status: "failed" })));
  const { fetch } = fixture(t, rows);
  const result = await readOrganizationEvidence(70_000);
  assert.equal(result.requests, 63);
  assert.equal(result.members.size, 500);
  assert.deepEqual(result.rows, { subscriptions: 500, orders: 2500, payments: 2600, refunds: 120, disputes: 0 });
  assert.equal(result.members.get("member-0")?.payments.length, 10);
  assert.equal(result.members.get("member-499")?.payments.length, 5);
  rows.disputes.push(...rows.orders.slice(0, 8).map(order => ({
    id: "dispute-" + order.id, organization_id: organizationId, order_id: order.id,
  })));
  await assert.rejects(readOrganizationEvidence(70_000), error => {
    assert.ok(error instanceof OrganizationReadFailure);
    assert.deepEqual(error.rows, { ...result.rows, disputes: 8 });
    return failure("invalid", 63)(error);
  });
  assert.equal(fetch.mock.callCount(), 126);
});

it("counts retries against the same 80-call limit and never sends the 81st request", async t => {
  const { fetch } = fixture(t, records(7101, 0));
  assert.equal((await readOrganizationEvidence(70_000)).requests, 80);
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 503, headers: { "Retry-After": "0" } }), 80);
  await assert.rejects(readOrganizationEvidence(70_000), failure("budget", 80));
  assert.equal(fetch.mock.callCount(), 160);
});

it("retries rate limits and server errors at most twice, stops on authentication and redacts failure contents", async t => {
  const { fetch } = fixture(t);
  const status = (code: number) => async () => new Response("private-marker", { status: code, headers: { "Retry-After": "0" } });
  fetch.mock.mockImplementationOnce(status(429), 0);
  fetch.mock.mockImplementationOnce(status(503), 1);
  assert.equal((await readOrganizationEvidence(70_000)).requests, 11);
  fetch.mock.mockImplementationOnce(status(429), 11);
  fetch.mock.mockImplementationOnce(status(500), 12);
  fetch.mock.mockImplementationOnce(status(599), 13);
  await assert.rejects(readOrganizationEvidence(70_000), failure("unavailable", 3));
  for (const code of [401, 403, 400, 302]) {
    fetch.mock.mockImplementationOnce(status(code), fetch.mock.callCount());
    await assert.rejects(readOrganizationEvidence(70_000), error => {
      assert.doesNotMatch(String(error), /private-marker/);
      return failure(code === 401 || code === 403 ? "auth" : "unavailable", 1)(error);
    });
  }
  assert.equal(fetch.mock.callCount(), 18);
});

it("stops on a foreign catalog item, redirect, malformed response or transport error without retry", async t => {
  const { fetch } = fixture(t);
  const redirected = Response.json(catalog[0]);
  Object.defineProperty(redirected, "redirected", { value: true });
  for (const [reason, respond] of [
    ["invalid", async () => Response.json({ ...catalog[0], organization_id: id(6) })],
    ["unavailable", async () => redirected],
    ["invalid", async () => new Response("private-marker")],
    ["unavailable", async () => { throw new Error("private-marker"); }],
  ] as const) {
    fetch.mock.mockImplementationOnce(respond, fetch.mock.callCount());
    await assert.rejects(readOrganizationEvidence(70_000), error => {
      assert.doesNotMatch(String(error), /private-marker/);
      return failure(reason, 1)(error);
    });
  }
  assert.equal(fetch.mock.callCount(), 4);
});

it("reserves ten seconds, rejects an unaffordable Retry-After and discards a response arriving at sixty seconds", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(Date, "now", () => Date.UTC(2026, 0, 1) + now);
  const { fetch } = fixture(t);
  for (const remaining of [69_999, NaN, Infinity]) {
    await assert.rejects(readOrganizationEvidence(remaining), failure("budget", 0));
  }
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }), 0);
  await assert.rejects(readOrganizationEvidence(70_000), failure("budget", 1));
  const date = new Date(Date.now() + 61_000).toUTCString();
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 503, headers: { "Retry-After": date } }), 1);
  await assert.rejects(readOrganizationEvidence(70_000), failure("budget", 1));
  fetch.mock.mockImplementationOnce(async () => {
    now = 60_000;
    return Response.json({ items: [], pagination: { total_count: 0, max_page: 0 } });
  }, 10);
  await assert.rejects(readOrganizationEvidence(120_000), failure("budget", 9));
  assert.equal(fetch.mock.callCount(), 11);
});

it("aborts a stalled product response and retries within the shared request limit", { timeout: 2000 }, async t => {
  const first = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  timeout.mock.mockImplementationOnce(() => first.signal, 0);
  const reading = Promise.withResolvers<void>();
  const { fetch } = fixture(t);
  fetch.mock.mockImplementationOnce(async () => new Response(new ReadableStream({
    pull() { reading.resolve(); },
  }, { highWaterMark: 0 })), 0);
  const pending = readOrganizationEvidence(70_000);
  await reading.promise;
  assert.equal(timeout.mock.calls[0].arguments[0], 5_000);
  first.abort();
  assert.equal((await pending).requests, 10);
  assert.equal(new Request(fetch.mock.calls[0].arguments[0]).signal.aborted, true);
  assert.equal(fetch.mock.callCount(), 10);
});
