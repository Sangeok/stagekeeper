import assert from "node:assert/strict";
import { it } from "node:test";
import { InvalidBillingEvidence, readPolarEvidence } from "./evidence-source";
import { localBillingTarget } from "./evidence-store";

const env = {
  STAGEKEEPER_LOCAL_BILLING_LEDGER: "1",
  ADMIN_REALM: "local",
  DATABASE_URL: "postgresql://127.0.0.1:54736/stagekeeper_test_suite",
};

it("opens test storage only for the explicit local realm, opt-in, and loopback synthetic names", () => {
  for (const database of ["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"]) {
    assert.equal(localBillingTarget({ ...env, DATABASE_URL: "postgresql://[::1]:5432/" + database })?.database, database);
  }
  for (const changed of [
    { STAGEKEEPER_LOCAL_BILLING_LEDGER: "true" },
    { ADMIN_REALM: "preview" },
    { DATABASE_URL: undefined },
    { DATABASE_URL: "postgresql://ordinary.invalid/stagekeeper_test_suite" },
    { DATABASE_URL: "postgresql://127.0.0.1/stagekeeper_test_unknown" },
    { DATABASE_URL: "postgresql://127.0.0.1/stagekeeper_test_suite?host=ordinary.invalid" },
    { DATABASE_URL: "postgresql://127.0.0.1/stagekeeper_test_suite?dbname=stagekeeper" },
    { DATABASE_URL: "postgresql://127.0.0.1/stagekeeper_test_suite#fragment" },
    { DATABASE_URL: "https://127.0.0.1/stagekeeper_test_suite" },
  ]) assert.equal(localBillingTarget({ ...env, ...changed }), null);
});

it("uses the installed SDK read paths and version and returns an empty account without unscoped payment calls", async () => {
  const calls: string[] = [];
  const result = await readPolarEvidence("org", "member", async request => {
    const url = new URL(request.url);
    assert.equal(url.origin, "https://billing-evidence.invalid");
    assert.equal(request.method, "GET");
    assert.equal(request.headers.get("Polar-Version"), "2026-10");
    assert.equal(request.headers.get("Polar-Organization"), "org");
    assert.equal(request.headers.get("Authorization"), "Bearer synthetic");
    assert.equal(url.searchParams.get("external_customer_id"), "member");
    assert.equal(url.searchParams.get("organization_id"), "org");
    assert.equal(url.searchParams.get("page"), "1");
    assert.equal(url.searchParams.get("limit"), "100");
    calls.push(url.pathname);
    return Response.json({ items: [], pagination: { max_page: 0, total_count: 0 } });
  });
  assert.deepEqual(calls, ["/v1/subscriptions/", "/v1/orders/", "/v1/refunds/"]);
  assert.deepEqual(result, { subscriptions: [], orders: [], payments: [], refunds: [] });
});

it("fails before requesting further pages when the provider's reported scope exceeds the limits", async () => {
  for (const pagination of [
    { max_page: 41, total_count: 1 },
    { max_page: 1, total_count: 2_001 },
    { max_page: 2, total_count: 1 },
    { max_page: 0, total_count: 1 },
  ]) {
    let calls = 0;
    await assert.rejects(readPolarEvidence("org", "member", async () => {
      calls++;
      return Response.json({ items: [], pagination });
    }), InvalidBillingEvidence);
    assert.equal(calls, 1);
  }
});

it("aborts an unresponsive injected transport at the read deadline", async () => {
  let signal: AbortSignal | undefined;
  await assert.rejects(readPolarEvidence("org", "member", request => {
    signal = request.signal;
    return new Promise(() => undefined);
  }), /exceeded its time limit/);
  assert.equal(signal?.aborted, true);
});
