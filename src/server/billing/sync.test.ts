import assert from "node:assert/strict";
import { it } from "node:test";
import type { BillingConfig } from "./config";
import type { PolarSubscription } from "./polar";
import { syncSubscription } from "./sync";

const config: BillingConfig = {
  accessToken: "polar_oat_test", webhookSecret: "s".repeat(32), server: "sandbox", openedOn: "2026-12-20",
  products: { pro: { month: "pro-m", year: "pro-y" }, max: { month: "max-m", year: "max-y" } },
};
const now = new Date("2026-12-21T00:00:00.000Z");
const subscription = (id: string, productId: string, status = "active", end = "2027-01-21T00:00:00.000Z", cancelAtPeriodEnd = false): PolarSubscription =>
  ({ id, status, productId, interval: productId.endsWith("-y") ? "year" : "month", currentPeriodEnd: new Date(end), cancelAtPeriodEnd });

function fixture(listed: PolarSubscription[] | Error, source: string | null) {
  const changes: unknown[] = [];
  return {
    changes,
    run: () => syncSubscription({
      config, readSource: async () => source,
      gateway: { listSubscriptions: async () => { if (listed instanceof Error) throw listed; return listed; } },
      changePlan: async (input) => { changes.push(input); },
    }, "u", now),
  };
}

it("gives the plan of an active, trialing or past-due subscription and records its facts", async () => {
  for (const status of ["active", "trialing", "past_due"]) {
    const f = fixture([subscription("s1", "pro-y", status)], null);
    assert.deepEqual(await f.run(), { plan: "pro", changed: true, paidCount: 1 });
    assert.deepEqual(f.changes, [{ userId: "u", plan: "pro", billing: { syncedAt: now, subscription: {
      id: "s1", status, interval: "year", currentPeriodEnd: new Date("2027-01-21T00:00:00.000Z"), cancelAtPeriodEnd: false,
    } } }]);
  }
});

it("keeps the plan while a cancellation waits for the period end", async () => {
  const f = fixture([subscription("s1", "max-m", "active", "2027-01-21T00:00:00.000Z", true)], "polar");
  assert.equal((await f.run()).plan, "max");
  assert.equal((f.changes[0] as { billing: { subscription: { cancelAtPeriodEnd: boolean } } }).billing.subscription.cancelAtPeriodEnd, true);
});

it("prefers Max over Pro, then the later period end", async () => {
  const mixed = fixture([subscription("a", "pro-m", "active", "2028-01-01T00:00:00.000Z"), subscription("b", "max-m")], "polar");
  assert.deepEqual(await mixed.run(), { plan: "max", changed: true, paidCount: 2 });
  const same = fixture([subscription("a", "pro-m", "active", "2027-01-01T00:00:00.000Z"), subscription("b", "pro-y", "active", "2027-06-01T00:00:00.000Z")], "polar");
  await same.run();
  assert.equal((same.changes[0] as { billing: { subscription: { id: string } } }).billing.subscription.id, "b");
});

it("moves a Polar-sourced account to Free when no paid subscription is left", async () => {
  for (const listed of [[], [subscription("s1", "pro-m", "canceled")], [subscription("s1", "pro-m", "unpaid")], [subscription("s1", "other-product")]]) {
    const f = fixture(listed, "polar");
    assert.deepEqual(await f.run(), { plan: "free", changed: true, paidCount: 0 });
    assert.equal((f.changes[0] as { plan: string }).plan, "free");
  }
  const ended = fixture([subscription("s1", "pro-m", "canceled")], "polar");
  await ended.run();
  assert.equal((ended.changes[0] as { billing: { subscription: { status: string } } }).billing.subscription.status, "canceled");
});

it("leaves a hand-set plan and an account without a plan row alone", async () => {
  for (const source of ["manual", null]) {
    const f = fixture([subscription("s1", "pro-m", "canceled")], source);
    assert.deepEqual(await f.run(), { plan: null, changed: false, paidCount: 0 });
    assert.deepEqual(f.changes, []);
  }
});

it("lets a Polar subscription replace a hand-set plan", async () => {
  const f = fixture([subscription("s1", "pro-m")], "manual");
  assert.equal((await f.run()).plan, "pro");
});

it("changes nothing when Polar cannot be read", async () => {
  const f = fixture(new Error("unreachable"), "polar");
  await assert.rejects(f.run(), /unreachable/);
  assert.deepEqual(f.changes, []);
});
