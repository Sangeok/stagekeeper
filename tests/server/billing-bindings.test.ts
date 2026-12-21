import assert from "node:assert/strict";
import { it } from "node:test";
import { loadModule } from "./fixtures/load-module";

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const open = {
  POLAR_ACCESS_TOKEN: "polar_oat_test", POLAR_WEBHOOK_SECRET: "s".repeat(32), POLAR_SERVER: "sandbox", POLAR_OPENED_ON: "2026-12-20",
  POLAR_PRODUCT_PRO_MONTHLY: id(1), POLAR_PRODUCT_PRO_YEARLY: id(2), POLAR_PRODUCT_MAX_MONTHLY: id(3), POLAR_PRODUCT_MAX_YEARLY: id(4),
};
type Row = { plan: string; source: string; polarSubscriptionId: string | null; polarStatus: string | null; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean | null };
type Listed = { id: string; status: string; productId: string; interval: string; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean };

class PolarUnavailable extends Error {}

function billing(options: { env?: Record<string, string>; row?: Row | null; listed?: Listed[]; deleteFails?: boolean; polarRows?: string[]; restricted?: boolean; restrictOnList?: boolean; orderId?: string } = {}) {
  const calls: unknown[] = [];
  const deliveryIds = new Set<string>();
  const passes: { userId: string; source: string; orderId: string; position: number }[] = [];
  let row = options.row ?? null;
  let restrictedAt = options.restricted ? new Date(0) : null;
  const gateway = {
    firstPaidOrderId: async () => options.orderId ?? null,
    verifyWebhook: async () => ({ kind: "event", userId: "u" }),
    listSubscriptions: async (userId: string) => {
      calls.push(["list", userId]);
      if (options.restrictOnList) restrictedAt = new Date(0);
      return options.listed ?? [];
    },
    createCheckout: async (input: unknown) => { calls.push(["checkout", input]); return "https://sandbox.polar.sh/checkout/abc"; },
    createPortalSession: async (input: unknown) => { calls.push(["portal", input]); return "https://sandbox.polar.sh/portal/xyz"; },
    deleteCustomer: async (userId: string) => { calls.push(["delete", userId]); if (options.deleteFails) throw new PolarUnavailable(); },
  };
  const loaded = loadModule<typeof import("../../src/server/billing/api.server")>("src/server/billing/api.server.ts", {
    "@/server/db": { prisma: { user: { findUnique: async () => ({ id: "u", restrictedAt, subscription: row }) }, usageResetPass: {
      findUnique: async () => passes[0] ?? null,
      createMany: async ({ data }: { data: typeof passes }) => { passes.push(...data); },
    }, subscription: {
      findUnique: async () => row,
      findMany: async (query: { where: { source: string }; take: number }) => { calls.push(["rows", query.where, query.take]); return (options.polarRows ?? []).map((userId) => ({ userId })); },
    }, polarWebhookDelivery: {
      findUnique: async ({ where: { id } }: { where: { id: string } }) => deliveryIds.has(id) ? { id } : null,
      createMany: async ({ data }: { data: { id: string }[] }) => data.forEach(({ id }) => deliveryIds.add(id)),
      deleteMany: async () => ({ count: 3 }),
    } } },
    "@/server/projects/api": { changeUserPlan: async (_db: unknown, input: { plan: string; billing: { subscription: Listed | null } }) => {
      calls.push(["plan", input.plan]);
      row = { plan: input.plan, source: "polar", polarSubscriptionId: input.billing.subscription?.id ?? null, polarStatus: input.billing.subscription?.status ?? null,
        currentPeriodEnd: input.billing.subscription?.currentPeriodEnd ?? null, cancelAtPeriodEnd: input.billing.subscription?.cancelAtPeriodEnd ?? null };
    } },
    "@/server/public-url": { siteUrl: () => new URL("https://stagekeeper.test") },
    "./polar": { createPolarGateway: () => gateway, PolarUnavailable },
  }, { process: { env: options.env ?? open }, URL, JSON, console: { warn: () => undefined, error: () => undefined } });
  return { calls, passes, ...loaded };
}
const paid = (productId: string): Listed => ({ id: "s1", status: "active", productId, interval: "month", currentPeriodEnd: new Date("2027-01-21"), cancelAtPeriodEnd: false });
const polarRow: Row = { plan: "pro", source: "polar", polarSubscriptionId: "s1", polarStatus: "active", currentPeriodEnd: new Date("2027-01-21"), cancelAtPeriodEnd: false };
const manualRow: Row = { plan: "max", source: "manual", polarSubscriptionId: null, polarStatus: null, currentPeriodEnd: null, cancelAtPeriodEnd: null };

it("does nothing with Polar while a setting is missing", async () => {
  const closed = billing({ env: { ...open, POLAR_ACCESS_TOKEN: "" } });
  assert.equal(closed.checkoutOpenedOn(), null);
  assert.deepEqual(plain(await closed.billingView("u")), { kind: "closed" });
  assert.deepEqual(plain(await closed.startCheckout({ userId: "u", plan: "pro", ip: null })), { ok: false, code: "closed" });
  assert.deepEqual(plain(await closed.openPortal("u")), { ok: false, code: "closed" });
  assert.equal(await closed.handlePolarWebhook({ body: "{}", headers: {} }), "closed");
  assert.equal(await closed.syncUserSubscription("u"), false);
  assert.equal(await closed.reconcilePolarSubscriptions(), null);
  assert.deepEqual(plain(closed.calls), []);
});

it("creates a checkout for the plan's monthly and yearly products after reading Polar first", async () => {
  const fixture = billing();
  assert.equal(fixture.checkoutOpenedOn(), "2026-12-20");
  assert.deepEqual(plain(await fixture.startCheckout({ userId: "u", plan: "max", ip: "203.0.113.7" })), { ok: true, url: "https://sandbox.polar.sh/checkout/abc" });
  assert.deepEqual(plain(fixture.calls), [["list", "u"], ["checkout", {
    userId: "u", productIds: [id(3), id(4)], ip: "203.0.113.7",
    successUrl: "https://stagekeeper.test/billing?checkout_id={CHECKOUT_ID}", returnUrl: "https://stagekeeper.test/billing",
  }]]);
});

it("sends an account that already pays to the portal instead of a second checkout", async () => {
  const fixture = billing({ listed: [paid(id(1))] });
  assert.deepEqual(plain(await fixture.startCheckout({ userId: "u", plan: "max", ip: null })), { ok: true, url: "https://sandbox.polar.sh/portal/xyz" });
  assert.deepEqual(plain(fixture.calls.map((call) => (call as unknown[])[0])), ["list", "plan", "portal"]);
});

it("sells nothing over a hand-set paid plan", async () => {
  const fixture = billing({ row: manualRow });
  assert.deepEqual(plain(await fixture.startCheckout({ userId: "u", plan: "pro", ip: null })), { ok: false, code: "manual" });
  assert.deepEqual(plain(fixture.calls), [["list", "u"]]);
});

it("blocks checkout for a restricted account before any provider call and rechecks after subscription sync", async () => {
  const input = { userId: "u", plan: "pro", ip: null } as const;
  const restricted = billing({ restricted: true });
  assert.deepEqual(plain(await restricted.startCheckout(input)), { ok: false, code: "closed" });
  assert.deepEqual(restricted.calls, []);
  const becameRestricted = billing({ restrictOnList: true });
  assert.deepEqual(plain(await becameRestricted.startCheckout(input)), { ok: false, code: "closed" });
  assert.deepEqual(plain(becameRestricted.calls), [["list", "u"]]);
});

it("allows restricted members to manage only their existing paid Polar contract", async () => {
  for (const row of [null, manualRow, { ...polarRow, polarSubscriptionId: null }, { ...polarRow, polarStatus: "revoked" }]) {
    const fixture = billing({ restricted: true, row });
    assert.deepEqual(plain(await fixture.billingView("u", true)), { kind: "closed" });
    assert.deepEqual(plain(await fixture.openPortal("u")), { ok: false, code: "closed" });
    assert.deepEqual(fixture.calls, []);
  }
  const subscribed = billing({ restricted: true, row: polarRow });
  assert.equal((await subscribed.billingView("u", true)).kind, "subscribed");
  assert.deepEqual(plain(await subscribed.openPortal("u")), { ok: true, url: "https://sandbox.polar.sh/portal/xyz" });
  assert.deepEqual(plain(subscribed.calls), [["portal", { userId: "u", returnUrl: "https://stagekeeper.test/billing" }]]);
});

it("asks Polar to delete the customer only for an account with Polar facts", async () => {
  const subscriber = billing({ row: polarRow });
  await subscriber.endPolarCustomer("u");
  assert.deepEqual(plain(subscriber.calls), [["delete", "u"]]);
  for (const row of [null, manualRow]) {
    const other = billing({ row });
    await other.endPolarCustomer("u");
    assert.deepEqual(plain(other.calls), []);
  }
});

it("stops the deletion when Polar fails or when checkout is closed over a subscriber", async () => {
  await assert.rejects(billing({ row: polarRow, deleteFails: true }).endPolarCustomer("u"));
  const closed = billing({ row: polarRow, env: {} });
  await assert.rejects(closed.endPolarCustomer("u"));
  assert.deepEqual(plain(closed.calls), []);
});

it("re-reads up to 200 Polar-sourced accounts a day and removes expired deliveries", async () => {
  const fixture = billing({ polarRows: ["a", "b"] });
  assert.deepEqual(plain(await fixture.reconcilePolarSubscriptions()), { checked: 2, failed: 0, purged: 3 });
  assert.deepEqual(plain(fixture.calls), [["rows", { source: "polar" }, 200], ["list", "a"], ["list", "b"]]);
});

it("issues three passes only once for a confirmed order, never just for a plan", async () => {
  for (const product of [id(1), id(4)]) {
    const fixture = billing({ listed: [paid(product)], orderId: "paid-order", polarRows: ["u"] });
    await fixture.syncUserSubscription("u");
    await fixture.syncUserSubscription("u");
    await fixture.reconcilePolarSubscriptions();
    assert.deepEqual(plain(fixture.passes), [1, 2, 3].map(position => ({
      userId: "u", source: "first_payment", grantKey: "first_payment", position, orderId: "paid-order",
    })));
  }
  for (const options of [{ row: manualRow }, { listed: [paid(id(2))] }]) {
    const fixture = billing(options);
    await fixture.syncUserSubscription("u");
    assert.deepEqual(fixture.passes, []);
  }
});

it("can grant first-payment passes through webhook or maintenance and keeps retries idempotent", async () => {
  for (const first of ["webhook", "maintenance"] as const) {
    const f = billing({ listed: [paid(id(1))], orderId: "first-paid", polarRows: ["u"] });
    const delivery = { body: "{}", headers: { "webhook-id": "fixture-delivery" } };
    if (first === "webhook") assert.equal(await f.handlePolarWebhook(delivery), "applied");
    else assert.deepEqual(plain(await f.reconcilePolarSubscriptions()), { checked: 1, failed: 0, purged: 3 });
    const passes = [1, 2, 3].map(position => ({
      userId: "u", source: "first_payment", grantKey: "first_payment", position, orderId: "first-paid",
    }));
    assert.deepEqual(plain(f.passes), passes);
    assert.equal(await f.handlePolarWebhook(delivery), first === "webhook" ? "duplicate" : "applied");
    assert.deepEqual(plain(await f.reconcilePolarSubscriptions()), { checked: 1, failed: 0, purged: 3 });
    assert.deepEqual(plain(f.passes), passes);
  }
});
