import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { it } from "node:test";
import type { BillingConfig } from "./config";
import { createPolarGateway, parseSubscriptions, qualifyingOrderId, secureUrl, webhookUserId } from "./polar";

const secret = "polar-webhook-secret-for-tests-0123456789";
const config: BillingConfig = {
  accessToken: "polar_oat_test", webhookSecret: secret, server: "sandbox", openedOn: "2026-12-20",
  products: { pro: { month: "pro-m", year: "pro-y" }, max: { month: "max-m", year: "max-y" } },
};
const item = { id: "s1", status: "active", product_id: "pro-m", recurring_interval: "month", current_period_end: "2027-01-21T00:00:00Z", cancel_at_period_end: false, extra: "ignored" };
const page = (items: unknown[], maxPage = 1) => ({ items, pagination: { total_count: items.length, max_page: maxPage } });

function signed(body: string, at = Math.floor(Date.now() / 1000), key = secret): Record<string, string> {
  const id = "msg_test";
  const signature = createHmac("sha256", Buffer.from(key, "utf8")).update(`${id}.${at}.${body}`).digest("base64");
  return { "webhook-id": id, "webhook-timestamp": String(at), "webhook-signature": `v1,${signature}` };
}
const event = (type: string, externalId: string | null = "u") =>
  JSON.stringify({ type, timestamp: "2026-12-21T00:00:00Z", data: { id: "s1", status: "active", customer: { id: "c1", external_id: externalId } } });

it("reads only the subscription fields the plan decision uses", () => {
  assert.deepEqual(parseSubscriptions(page([item])), [{
    id: "s1", status: "active", productId: "pro-m", interval: "month", currentPeriodEnd: new Date("2027-01-21T00:00:00Z"), cancelAtPeriodEnd: false,
  }]);
  assert.deepEqual(parseSubscriptions(page([{ ...item, current_period_end: null }]))?.[0].currentPeriodEnd, null);
  assert.deepEqual(parseSubscriptions(page([])), []);
});

it("refuses a list it cannot fully trust", () => {
  for (const broken of [
    null, {}, { items: [item] }, page([{ ...item, status: undefined }]), page([{ ...item, product_id: "" }]),
    page([{ ...item, current_period_end: "soon" }]), page([{ ...item, cancel_at_period_end: "no" }]), page([item], 2),
  ]) assert.equal(parseSubscriptions(broken), null);
});

it("takes the user from the event's customer and nowhere else", () => {
  assert.equal(webhookUserId(JSON.parse(event("subscription.updated"))), "u");
  assert.equal(webhookUserId(JSON.parse(event("subscription.updated", null))), null);
  assert.equal(webhookUserId({ data: { external_customer_id: "u" } }), null);
});

it("follows only an https address", () => {
  assert.equal(secureUrl("https://sandbox.polar.sh/checkout/abc"), "https://sandbox.polar.sh/checkout/abc");
  for (const value of ["http://polar.sh/x", "javascript:alert(1)", "/billing", "", undefined, 3]) assert.equal(secureUrl(value), null);
});

it("accepts a correctly signed subscription event", async () => {
  const body = event("subscription.updated");
  assert.deepEqual(await createPolarGateway(config).verifyWebhook(body, signed(body)), { kind: "event", userId: "u" });
});

it("rejects a changed body, another secret, an old timestamp and missing headers", async () => {
  const gateway = createPolarGateway(config);
  const body = event("subscription.updated");
  const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
  assert.deepEqual(await gateway.verifyWebhook(body.replace('"u"', '"other"'), signed(body)), { kind: "invalid" });
  assert.deepEqual(await gateway.verifyWebhook(body, signed(body, undefined, "another-secret-another-secret-0000")), { kind: "invalid" });
  assert.deepEqual(await gateway.verifyWebhook(body, signed(body, tenMinutesAgo)), { kind: "invalid" });
  assert.deepEqual(await gateway.verifyWebhook(body, {}), { kind: "invalid" });
});

it("names a signed event of a type it does not know as unknown, not invalid", async () => {
  const body = event("stagekeeper.unknown_event");
  assert.deepEqual(await createPolarGateway(config).verifyWebhook(body, signed(body)), { kind: "unknown" });
});

it("requires a positive paid order for this account and a recognized subscription product", () => {
  const paid = { id: "o", product_id: "pro-m", subscription_id: "s", customer: { external_id: "u" }, status: "paid", paid: true, total_amount: 1200 };
  assert.equal(qualifyingOrderId(paid, "u", config), "o");
  assert.equal(qualifyingOrderId({ ...paid, product_id: "max-y" }, "u", config), "o");
  assert.equal(qualifyingOrderId(paid, "other", config), null);
  for (const invalid of [{ status: "pending" }, { status: "refunded" }, { paid: false }, { total_amount: 0 },
    { subscription_id: null }, { product_id: "other" }, { customer: null }]) {
    assert.equal(qualifyingOrderId({ ...paid, ...invalid }, "u", config), null);
  }
});
