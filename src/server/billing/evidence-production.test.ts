import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { productionEvidence } from "./evidence-sandbox";

function reader(t: TestContext) {
  const original = process.env;
  const id = (n: number) => "00000000-0000-4000-8000-00000000000" + n;
  process.env = {
    NODE_ENV: "production", POLAR_SERVER: "production", POLAR_OPENED_ON: "2025-11-01",
    POLAR_ACCESS_TOKEN: "polar_oat_synthetic_checkout_only", POLAR_WEBHOOK_SECRET: "synthetic-webhook-fixture",
    POLAR_PRODUCT_PRO_MONTHLY: id(1), POLAR_PRODUCT_PRO_YEARLY: id(2),
    POLAR_PRODUCT_MAX_MONTHLY: id(3), POLAR_PRODUCT_MAX_YEARLY: id(4),
    STAGEKEEPER_BILLING_EVIDENCE_MODE: "apply",
    STAGEKEEPER_POLAR_EVIDENCE_READ_TOKEN: "polar_oat_synthetic_evidence_only",
    STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID: id(5),
  };
  t.after(() => { process.env = original; });
  const source = productionEvidence();
  assert.ok(source);
  return source;
}

it("limits production requests to five seconds and stops all reads at the shared sixty-second deadline", async t => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const timeout = t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  const fetch = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(new Request(input).url);
    assert.equal(url.origin, "https://api.polar.sh");
    elapsed = elapsed === 0 ? 59_999 : 60_000;
    return Response.json({
      id: url.pathname.split("/").at(-1), organization_id: process.env.STAGEKEEPER_POLAR_EVIDENCE_ORGANIZATION_ID,
      is_recurring: true, recurring_interval: elapsed === 59_999 ? "month" : "year", recurring_interval_count: 1,
    });
  });
  const source = reader(t);
  await assert.rejects(source.verifyProducts(), /Production read denied/);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(source.requests, 2);
  assert.deepEqual(timeout.mock.calls.map(call => call.arguments[0]), [5000, 1]);
});

it("halts production before reading members on a foreign product organization or a redirect", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    id: process.env.POLAR_PRODUCT_PRO_MONTHLY, organization_id: "other",
    is_recurring: true, recurring_interval: "month", recurring_interval_count: 1,
  }));
  await assert.rejects(reader(t).verifyProducts(), /Production product mismatch/);
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 302 }));
  await assert.rejects(reader(t).verifyProducts(), /Production read failed/);
  assert.equal(fetch.mock.callCount(), 2);
});
