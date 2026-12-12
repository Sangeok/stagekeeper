import assert from "node:assert/strict";
import { it } from "node:test";
import { billingViewOf } from "./view";

const end = new Date("2027-01-21T00:00:00.000Z");
const row = (overrides: Partial<Parameters<typeof billingViewOf>[1] & object> = {}) =>
  ({ plan: "pro", source: "polar", polarStatus: "active", currentPeriodEnd: end, cancelAtPeriodEnd: false, ...overrides });

it("shows nothing to buy or manage while checkout is closed", () => {
  assert.deepEqual(billingViewOf(false, row()), { kind: "closed" });
  assert.deepEqual(billingViewOf(false, null), { kind: "closed" });
});

it("offers plans to a Free account, including one that fell back from Polar", () => {
  assert.deepEqual(billingViewOf(true, null), { kind: "available" });
  assert.deepEqual(billingViewOf(true, row({ plan: "free", polarStatus: "canceled" })), { kind: "available" });
});

it("offers neither buying nor managing for a hand-set paid plan", () => {
  assert.deepEqual(billingViewOf(true, row({ source: "manual", polarStatus: null, currentPeriodEnd: null, cancelAtPeriodEnd: null })), { kind: "manual" });
});

it("tells a renewing, an ending and a past-due subscription apart", () => {
  const date = end.toISOString();
  assert.deepEqual(billingViewOf(true, row()), { kind: "subscribed", plan: "pro", state: "renews", date });
  assert.deepEqual(billingViewOf(true, row({ plan: "max", cancelAtPeriodEnd: true })), { kind: "subscribed", plan: "max", state: "ends", date });
  assert.deepEqual(billingViewOf(true, row({ polarStatus: "past_due", cancelAtPeriodEnd: true })), { kind: "subscribed", plan: "pro", state: "past_due", date });
});
