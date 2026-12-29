import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { billingBatchTarget } from "./evidence-batch";
import { SandboxEvidence, sandboxCredentials } from "./evidence-sandbox";
import { readPolarEvidence } from "./evidence-source";

const id = (n: number) => "00000000-0000-4000-8000-00000000000" + n;
const organizationId = id(5);
const products = { pro: { month: id(1), year: id(2) }, max: { month: id(3), year: id(4) } };
const credentials = {
  NODE_ENV: "test" as const,
  STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN: "polar_oat_synthetic_batch_test_only",
  STAGEKEEPER_POLAR_SANDBOX_ORGANIZATION_ID: organizationId,
  STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_MONTHLY: products.pro.month,
  STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_YEARLY: products.pro.year,
  STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_MONTHLY: products.max.month,
  STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_YEARLY: products.max.year,
};

it("requires a dedicated read token and five distinct sandbox identifiers without checkout fallbacks", () => {
  const parsed = sandboxCredentials(credentials);
  assert.equal(parsed?.organizationId, organizationId);
  assert.deepEqual(parsed?.products, products);
  for (const name of Object.keys(credentials).filter(key => key !== "NODE_ENV")) {
    assert.equal(sandboxCredentials({ ...credentials, [name]: undefined }), undefined, name);
    assert.equal(sandboxCredentials({ ...credentials, [name]: " " }), undefined, name);
  }
  for (const change of [
    { STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN: "invalid" },
    { STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN: undefined, POLAR_ACCESS_TOKEN: credentials.STAGEKEEPER_POLAR_SANDBOX_READ_TOKEN },
    { STAGEKEEPER_POLAR_SANDBOX_ORGANIZATION_ID: products.max.year },
    { STAGEKEEPER_POLAR_SANDBOX_PRODUCT_PRO_MONTHLY: "not-a-uuid" },
    { STAGEKEEPER_POLAR_SANDBOX_PRODUCT_MAX_MONTHLY: products.pro.year },
  ]) assert.equal(sandboxCredentials({ ...credentials, ...change }), undefined);
});

it("rejects deployed, checkout-enabled, remote and ambiguous batch targets before opening storage", () => {
  const url = "postgresql://fixture@127.0.0.1:54736/stagekeeper_test_suite";
  const env = {
    NODE_ENV: "test" as const, DATABASE_URL: url, TEST_DATABASE_URL: url,
    ADMIN_REALM: "local", STAGEKEEPER_LOCAL_BILLING_LEDGER: "1",
  };
  const target = billingBatchTarget(env);
  assert.equal(target?.role, "fixture");
  assert.equal(target?.host, "127.0.0.1");
  assert.equal(target?.port, 54736);
  for (const change of [
    { TEST_DATABASE_URL: undefined },
    { TEST_DATABASE_URL: url.replace("suite", "ci") },
    { NODE_ENV: "production" as const },
    { VERCEL_ENV: "preview" },
    { ADMIN_OWNER_GITHUB_ID: "1" },
    { POLAR_SERVER: "sandbox" },
    { POLAR_ACCESS_TOKEN: "" },
    { HARNESS_PUBLIC_URL: "https://example.invalid" },
    { ADMIN_SERVICE_ORIGIN: "http://127.0.0.1.example.invalid" },
  ]) assert.equal(billingBatchTarget({ ...env, ...change }), null);
  for (const invalid of [
    url.replace("fixture@", ""), url.replace(":54736", ""), url.replace("127.0.0.1", "db.invalid"),
    url + "?", url + "#", url + "?host=db.invalid",
  ]) assert.equal(billingBatchTarget({ ...env, DATABASE_URL: invalid, TEST_DATABASE_URL: invalid }), null);
});

const origin = "https://sandbox-api.polar.sh";
const catalog = [
  [products.pro.month, "month"], [products.pro.year, "year"],
  [products.max.month, "month"], [products.max.year, "year"],
].map(([id, recurring_interval]) => ({
  id, organization_id: organizationId, is_recurring: true, recurring_interval, recurring_interval_count: 1,
}));

function sandbox(t: TestContext, respond = (request: Request) => {
  const path = new URL(request.url).pathname;
  const product = catalog.find(row => path === "/v1/products/" + row.id);
  return Response.json(product ?? { items: [], pagination: { max_page: 0, total_count: 0 } });
}) {
  const requests: Request[] = [];
  const fetch = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const request = new Request(input);
    requests.push(request);
    return respond(request);
  });
  const source = new SandboxEvidence({ organizationId, products, accessToken: "synthetic" });
  return { source, requests, fetch };
}

it("checks all four products before sending scoped SDK reads to the fixed sandbox origin", async t => {
  const { source, requests } = sandbox(t);
  const verified = await source.verifyProducts();
  const result = await readPolarEvidence(organizationId, "member", verified.transport);
  assert.deepEqual(result, { subscriptions: [], orders: [], payments: [], refunds: [] });
  assert.deepEqual(requests.map(request => new URL(request.url).pathname), [
    ...catalog.map(row => "/v1/products/" + row.id), "/v1/subscriptions/", "/v1/orders/", "/v1/refunds/",
  ]);
  assert.equal(source.requests, 7);
  for (const request of requests) {
    assert.equal(new URL(request.url).origin, origin);
    assert.equal(request.method, "GET");
    assert.equal(request.redirect, "error");
    assert.equal(request.credentials, "omit");
    assert.equal(request.cache, "no-store");
    assert.equal(request.headers.get("Polar-Version"), "2026-10");
    assert.equal(request.headers.get("Polar-Organization"), organizationId);
  }
  for (const request of requests.slice(4)) {
    const query = new URL(request.url).searchParams;
    assert.equal(query.get("organization_id"), organizationId);
    assert.equal(query.get("external_customer_id"), "member");
  }
});

it("stops product verification on the first mismatched organization, identity or recurring term", async t => {
  for (const mismatch of [
    { organization_id: id(6) }, { id: id(6) }, { is_recurring: false },
    { recurring_interval: "month" }, { recurring_interval_count: 2 },
  ]) {
    let calls = 0;
    const { source, fetch } = sandbox(t, () => {
      const item = catalog[calls++];
      return Response.json(calls === 2 ? { ...item, ...mismatch } : item);
    });
    await assert.rejects(source.verifyProducts(), /Sandbox product mismatch/);
    fetch.mock.restore();
    assert.equal(calls, 2);
    assert.equal(source.requests, 2);
  }
});

it("refuses foreign origins, writes, unscoped reads and inconsistent headers before fetch", async t => {
  const { source, requests } = sandbox(t);
  const { transport } = await source.verifyProducts();
  const headers = { "Polar-Organization": organizationId, "Polar-Version": "2026-10" };
  const path = "/v1/orders/?organization_id=" + organizationId + "&external_customer_id=member";
  const internal = "https://billing-evidence.invalid" + path;
  for (const request of [
    new Request("https://api.polar.sh" + path, { headers }),
    new Request(origin + path, { headers }),
    new Request(origin + "/v1/products/" + id(6), { headers }),
    new Request(internal, { method: "POST", headers }),
    new Request(internal.replace("/orders/", "/customers/"), { headers }),
    new Request(internal.replace("&external_customer_id=member", ""), { headers }),
    new Request(internal + "&organization_id=" + organizationId, { headers }),
    new Request(internal.replace(organizationId, id(6)), { headers }),
    new Request(internal, { headers: { ...headers, "Polar-Organization": id(6) } }),
    new Request(internal, { headers: { ...headers, "Polar-Version": "2027-01" } }),
  ]) await assert.rejects(transport(request), /Sandbox read denied/);
  assert.equal(requests.length, 4);
  assert.equal(source.requests, 4);
});

it("rejects redirects, mismatched response URLs and failed reads without retrying", async t => {
  const redirected = Response.json(catalog[0]);
  Object.defineProperty(redirected, "redirected", { value: true });
  const foreign = Response.json(catalog[0]);
  Object.defineProperty(foreign, "url", { value: "https://example.invalid/" });
  for (const response of [redirected, foreign, ...[302, 401, 403, 429, 503].map(status => new Response(null, { status }))]) {
    const { source, requests, fetch } = sandbox(t, () => response);
    await assert.rejects(source.verifyProducts(), /Sandbox read failed/);
    fetch.mock.restore();
    assert.equal(requests.length, 1);
    assert.equal(source.requests, 1);
  }
});

it("aborts a stalled response body at the request deadline without starting another read", { timeout: 2000 }, async t => {
  const controller = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", () => controller.signal);
  const reading = Promise.withResolvers<void>();
  const { source, requests } = sandbox(t, () => new Response(new ReadableStream({
    pull() { reading.resolve(); },
  }, { highWaterMark: 0 })));
  const pending = source.verifyProducts();
  await reading.promise;
  assert.equal(timeout.mock.calls[0].arguments[0], 5000);
  controller.abort();
  await assert.rejects(pending, /Sandbox request expired/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, true);
});
