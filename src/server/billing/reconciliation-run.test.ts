import assert from "node:assert/strict";
import { it } from "node:test";
import type { Sources } from "./reconciliation-facts";
import { createReconciliationLedger } from "./reconciliation-publish";
import { activity, canShareSubscription, createRangeSchedule, observeReconciliation, runReconciliation } from "./reconciliation-run";
import { sources, type ReconcileScope } from "./reconciliation-scope";
import type { SourceRow } from "./reconciliation-store";

const target = { organizationId: "org", environment: "sandbox" } as const;
const period = { from: 0, until: 1000 };
const products = [
  { ...target, id: "pro-month", interval: "month" },
  { ...target, id: "pro-year", interval: "year" },
  { ...target, id: "max-month", interval: "month" },
  { ...target, id: "max-year", interval: "year" },
] as const;
const paid = Array.from({ length: 10 }, (_, i) => ({ id: "member-" + i, customerId: "customer-" + i }));

function sample(corrected = false): Sources {
  const subscription = paid.map((member, index) => ({
    id: "contract-" + index, memberId: member.id, customerId: member.customerId,
    productId: "pro-month", priceId: "price", interval: "month" as const,
    amountCents: BigInt(1100), taxCents: BigInt(100), currency: "usd", status: "active",
    occurredAt: 1, effectiveFrom: 1, effectiveUntil: 1000,
  }));
  const order = Array.from({ length: 40 }, (_, index) => {
    const contract = subscription[index % 10];
    return {
      ...contract, id: "order-" + index, subscriptionId: contract.id, occurredAt: 10, itemCount: 1,
      status: index ? "paid" : "partially_refunded", refundedCents: BigInt(index ? 0 : 550),
      refundedTaxCents: BigInt(index ? 0 : 50),
    };
  });
  const payment = Array.from({ length: 45 }, (_, index) => {
    const entry = order[index % 40];
    return {
      ...entry, id: "payment-" + index, orderId: entry.id,
      status: index < 40 ? "succeeded" : "failed", occurredAt: index === 1 && corrected ? 80 : 20 + index,
    };
  });
  const refund = [220, 330].map((gross, index) => ({
    ...payment[0], id: "refund-" + index, paymentId: payment[0].id, occurredAt: 70 + index,
    amountCents: BigInt(gross), taxCents: BigInt(gross / 11),
  }));
  return { subscription, order, payment, refund, dispute: [] };
}

function fixture(free: number) {
  let now = 1000;
  const clock = () => now;
  const ledger = createReconciliationLedger({
    target, period, leaseMs: 60_000, clock, products: new Map(products.map(p => [p.id, p.interval])),
    members: [...paid, ...Array.from({ length: free }, (_, i) => ({ id: "free-" + i, customerId: "other-" + i }))],
  });
  function options(rows: Sources, expected: Sources, latency = 1) {
    const asOf = now;
    function page(scope: ReconcileScope, cursor: number, data: Sources) {
      now += latency;
      const start = (cursor - 1) * 100;
      const source = data[scope.source];
      const next = start + 100 < source.length ? cursor + 1 : null;
      return { scope, asOf, cursor, next, rows: source.slice(start, start + 100) };
    }
    return {
      ledger, clock, wait: (ms: number) => { now += ms; }, deadline: now + 70_000, products,
      product: (id: string) => {
        now += latency;
        return { status: 200 as const, data: products.find(p => p.id === id)! };
      },
      page: (scope: ReconcileScope, cursor: number) => ({ status: 200 as const, data: page(scope, cursor, rows) }),
      independent: (scope: ReconcileScope, cursor: number) => {
        const { rows, ...position } = page(scope, cursor, expected);
        return { status: 200 as const, data: { ...position, expectedRows: rows } };
      },
    };
  }
  return { options, ledger, advance: (ms: number) => { now += ms; } };
}

it("keeps the same request and write counts with up to 100,000 additional free members", () => {
  for (const free of [0, 1, 10, 11, 100, 1000, 10_000, 100_000]) {
    const { options, ledger } = fixture(free);
    const runs = [false, false, true, true].map(changed =>
      runReconciliation(options(sample(changed), sample(changed))));
    for (const run of runs) {
      assert.equal(run.status, "verified");
      assert.deepEqual(run.calls, { product: 4, page: 5, detail: 0, independent: 5 });
      assert.equal(run.count, 14);
      assert.equal(run.sourceRows, 97);
      assert.equal(run.waitMs, 14);
    }
    assert.deepEqual(runs.map(run => run.sourceChanges), [97, 0, 1, 0]);
    assert.deepEqual(runs.map(run => run.changedFacts), [52, 0, 1, 0]);
    assert.equal(ledger.read().facts.length, 52);
    assert.equal(ledger.read().publication.payments?.value, BigInt(40));
    assert.equal(ledger.read().publication.payers?.value, BigInt(10));
    assert.equal(ledger.read().publication.refundedCents?.value, BigInt(550));
  }
});

function large(counts: readonly number[]): Sources {
  const rows = (count: number): SourceRow[] => Array.from({ length: count }, (_, id) => ({
    id: String(id), status: "active", occurredAt: 1, currency: "usd", amountCents: BigInt(0), taxCents: BigInt(0),
  }));
  return {
    subscription: rows(counts[0]), order: rows(counts[1]), payment: rows(counts[2]),
    refund: rows(counts[3]), dispute: rows(counts[4]),
  };
}

it("stops before publication on time or request limits and preserves the last completed ledger", () => {
  for (const [counts, latency, calls, pages, evidence] of [
    [[500, 2500, 2600, 120, 8], 1000, 60, 56, 0],
    [[500, 2500, 2600, 120, 8], 500, 80, 59, 17],
    [[1000, 5000, 5200, 250, 10], 500, 80, 76, 0],
    [[1000, 5000, 5200, 250, 10], 1000, 60, 56, 0],
  ] as const) {
    const { ledger, options } = fixture(0);
    const first = runReconciliation(options(sample(), sample()));
    assert.equal(first.status, "verified");
    const prior = ledger.read();
    const failed = runReconciliation(options(large(counts), large(counts), latency));
    assert.equal(failed.status, "budget");
    assert.equal(failed.count, calls);
    assert.equal(failed.waitMs, calls * latency);
    assert.equal(failed.calls.page, pages);
    assert.equal(failed.calls.independent, evidence);
    assert.equal(failed.changedFacts, 0);
    assert.equal(failed.sourceChanges, 0);
    assert.equal(failed.lastVerifiedAt, first.lastVerifiedAt);
    assert.deepEqual(ledger.read(), { ...prior, failure: "budget" });
  }
});

it("retains page progress on interruption, then acquires a new generation and rechecks the entire range", () => {
  const { ledger, options, advance } = fixture(0);
  const failed = runReconciliation(options(large([500, 2500, 2600, 120, 8]), sample(), 1000));
  assert.equal(failed.status, "budget");
  assert.deepEqual(failed.progress.find(item => item.source === "payment"),
    { source: "payment", generation: 1, cursor: 26, candidates: 2500 });
  assert.equal(failed.lastVerifiedAt, null);
  assert.deepEqual(ledger.read().publication, {});
  const recovered = runReconciliation(options(sample(), sample()));
  assert.equal(recovered.status, "verified");
  assert.equal(recovered.changedFacts, 52);
  assert.deepEqual(recovered.progress.map(item => item.generation), [2, 2, 2, 2, 2]);
  assert.equal(recovered.lastVerifiedAt, 61_014);
  assert.equal(ledger.read().failure, undefined);
  advance(1);
  assert.equal(runReconciliation(options(sample(), sample())).changedFacts, 0);
});

function partition(from: number): Sources {
  const subscription = Array.from({ length: 125 }, (_, index) => {
    const account = paid[index % paid.length];
    return {
      id: "contract-" + from + "-" + index, memberId: account.id, customerId: account.customerId,
      productId: "pro-month", priceId: "price", interval: "month" as const,
      amountCents: BigInt(1100), taxCents: BigInt(100), currency: "usd", status: "active",
      occurredAt: from + 1, effectiveFrom: from + 1, effectiveUntil: from + 1000,
    };
  });
  const order = Array.from({ length: 625 }, (_, index) => {
    const contract = subscription[index % subscription.length];
    return {
      ...contract, id: "order-" + from + "-" + index, subscriptionId: contract.id, occurredAt: from + 10,
      itemCount: 1, status: index < 30 ? "partially_refunded" : "paid",
      refundedCents: BigInt(index < 30 ? 110 : 0), refundedTaxCents: BigInt(index < 30 ? 10 : 0),
    };
  });
  const payment = Array.from({ length: 652 }, (_, index) => {
    const entry = order[index % order.length];
    return {
      ...entry, id: "payment-" + from + "-" + index, orderId: entry.id,
      occurredAt: from + 20, status: index < 625 ? "succeeded" : "failed",
    };
  });
  const refund = payment.slice(0, 30).map((entry, index) => ({
    ...entry, id: "refund-" + from + "-" + index, paymentId: entry.id, occurredAt: from + 30,
    amountCents: BigInt(110), taxCents: BigInt(10),
  }));
  return { subscription, order, payment, refund, dispute: [] };
}

it("shares an 80-call budget across four complete ranges and keeps finished ranges on the next cycle", () => {
  let now = 10_000;
  const clock = () => now;
  const ranges = [0, 1000, 2000, 3000].map(from => {
    const period = { from, until: from + 1000 };
    const ledger = createReconciliationLedger({
      target, period, clock, leaseMs: 60_000, members: paid, products: new Map(products.map(p => [p.id, p.interval])),
    });
    return { ledger, scope: { ...target, ...period, source: "payment" as const } };
  });
  const schedule = createRangeSchedule(ranges);
  const observed = new Map(ranges.map(({ scope }) => [scope.from, partition(scope.from)]));
  const independent = new Map(ranges.map(({ scope }) => [scope.from, partition(scope.from)]));
  function cycle(cycleStartedAt = 10_000, remaining = 70_000) {
    const asOf = now;
    function page(scope: ReconcileScope, cursor: number, data: ReadonlyMap<number, Sources>) {
      now += 500;
      const rows = data.get(scope.from)![scope.source];
      const start = (cursor - 1) * 100;
      return { scope, cursor, asOf, next: start + 100 < rows.length ? cursor + 1 : null, rows: rows.slice(start, start + 100) };
    }
    return schedule({
      cycleStartedAt, clock, deadline: now + remaining, wait: ms => { now += ms; }, products,
      product: id => {
        now += 500;
        return { status: 200, data: products.find(p => p.id === id)! };
      },
      page: (scope, cursor) => ({ status: 200, data: page(scope, cursor, observed) }),
      independent: (scope, cursor) => {
        const { rows, ...position } = page(scope, cursor, independent);
        return { status: 200, data: { ...position, expectedRows: rows } };
      },
    });
  }
  const initial = cycle();
  assert.equal(initial.status, "budget");
  assert.equal(initial.count, 80);
  assert.equal(initial.completed, 2);
  assert.equal(initial.lastVerifiedAt, null);
  assert.deepEqual(initial.attempted.map(scope => scope.from), [3000, 0]);
  assert.equal(ranges[3].ledger.read().publication.paidCents?.verifiedAt, 30_000);
  now += 24 * 3_600_000;
  const recovered = cycle();
  assert.equal(recovered.status, "verified");
  assert.equal(recovered.count, 80);
  assert.equal(recovered.completed, 4);
  assert.equal(recovered.lastVerifiedAt, 30_000);
  assert.deepEqual(recovered.attempted.map(scope => scope.from), [2000, 1000]);
  assert.equal(ranges[3].ledger.read().publication.paidCents?.verifiedAt, 30_000);
  assert.equal(ranges[0].ledger.read().publication.paidCents?.verifiedAt, 50_000);
  assert.equal(ranges.reduce((sum, range) => sum + range.ledger.read().facts.length, 0), 3120);
  assert.equal([...observed.values()].reduce((sum, rows) => sum + sources.reduce((n, key) => n + rows[key].length, 0), 0), 5728);
  assert.equal(cycle().count, 0);
  now = 30_000 + 36 * 3_600_000;
  assert.equal(cycle().lastVerifiedAt, 30_000);
  now++;
  const stale = cycle(10_000, 69_999);
  assert.equal(stale.completed, 3);
  assert.equal(stale.status, "skipped");
  assert.equal(stale.lastVerifiedAt, null);
  const refresh = cycle();
  assert.equal(refresh.status, "verified");
  assert.equal(refresh.count, 80);
  assert.deepEqual(refresh.attempted.map(scope => scope.from), [3000, 0]);
  const nextCycle = now;
  const restart = cycle(nextCycle);
  assert.equal(restart.completed, 2);
  assert.equal(restart.lastVerifiedAt, null);
  assert.equal(cycle(nextCycle).completed, 4);
  assert.equal(cycle(nextCycle).lastVerifiedAt, nextCycle + 20_000);
  assert.throws(() => createRangeSchedule([ranges[0], ranges[2]]), /Invalid reconciliation ranges/);
});

it("distinguishes an unstarted run, rejected ownership, missing evidence and authentication failure", () => {
  const unstarted = fixture(0);
  const skipped = runReconciliation({ ...unstarted.options(sample(), sample()), deadline: 70_999 });
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.count, 0);
  assert.deepEqual(skipped.progress, []);
  const mismatch = fixture(0);
  const wrong = runReconciliation({
    ...mismatch.options(sample(), sample()),
    product: () => ({ status: 200, data: { ...products[0], organizationId: "other" } }),
  });
  assert.equal(wrong.status, "failed");
  assert.equal(wrong.count, 1);
  assert.equal(wrong.lastVerifiedAt, null);
  assert.equal(mismatch.ledger.read().failure, "incomplete");
  const missing = fixture(0);
  const data = sample();
  const incomplete = runReconciliation(missing.options(data, { ...sample(), payment: data.payment.slice(1) }));
  assert.equal(incomplete.status, "failed");
  assert.equal(incomplete.count, 14);
  assert.equal(incomplete.changedFacts, 0);
  assert.deepEqual(missing.ledger.read().publication, {});
  assert.equal(missing.ledger.read().failure, "incomplete");
  for (const status of [401, 403]) {
    const denied = fixture(0);
    const result = runReconciliation({
      ...denied.options(sample(), sample()), page: () => ({ status }),
      authority: { calls: 3, retries: 1, waitMs: 42, intervals: [{ from: 1000, until: 1020 }] },
    });
    assert.equal(result.status, "auth");
    assert.equal(result.count, 5);
    assert.equal(result.retries, 0);
    assert.equal(result.totalCalls, 8);
    assert.equal(result.authorityRetries, 1);
    assert.equal(result.authorityWaitMs, 42);
    assert.equal(result.lastVerifiedAt, null);
    assert.equal(denied.ledger.read().failure, "incomplete");
  }
});

it("detects missing or failed ledger work independently of the maintenance status at 04:00 KST", () => {
  const hour = 3_600_000;
  const scheduled = Date.parse("2026-12-29T18:00:00Z");
  const check = scheduled + hour;
  const maintenance = { startedAt: scheduled, httpStatus: 200 };
  assert.equal(observeReconciliation(check - 1, null).alert, false);
  assert.deepEqual(observeReconciliation(check, null),
    { scheduledAt: scheduled, status: "missing", alert: true, recover: false, freshness: "unknown" });
  assert.equal(observeReconciliation(check, null, maintenance).status, "skipped");
  assert.equal(observeReconciliation(check, null, { ...maintenance, status: "failed" }).alert, true);
  assert.equal(observeReconciliation(check, null, { ...maintenance, httpStatus: 503, status: "verified" }).status, "failed");
  assert.equal(observeReconciliation(scheduled, null, { ...maintenance, status: "auth" }).alert, true);
  assert.equal(observeReconciliation(check, scheduled, { ...maintenance, status: "verified" }).alert, false);
  assert.equal(observeReconciliation(check, check - 30 * hour + 1).recover, false);
  assert.equal(observeReconciliation(check, check - 30 * hour).recover, true);
  assert.equal(observeReconciliation(check, check - 36 * hour).freshness, "fresh");
  assert.equal(observeReconciliation(check, check - 36 * hour - 1).freshness, "stale");
});

it("shares only complete subscription evidence with identical run, scope, permission, instant and fields", () => {
  const scope = { ...target, ...period, source: sources[0] };
  const request = { scope, run: 1, asOf: 1000, permission: "subscription", complete: true, fields: ["id", "status"] } as const;
  assert.equal(canShareSubscription(request, { ...request, fields: ["status", "id"] }), true);
  for (const other of [
    { ...request, run: 2 }, { ...request, asOf: 999 }, { ...request, complete: false },
    { ...request, fields: ["id"] }, { ...request, permission: "billing" } as const,
    { ...request, scope: { ...scope, organizationId: "other" } },
    { ...request, scope: { ...scope, environment: "production" } } as const,
    { ...request, scope: { ...scope, from: 1 } },
  ]) assert.equal(canShareSubscription(request, other), false);
});

it("counts database activity by interval union and separates subscription work from ledger work", () => {
  const ledger = [{ from: 50, until: 70 }, { from: 5, until: 25 }, { from: 20, until: 30 }];
  const authority = [{ from: 0, until: 20 }, { from: 60, until: 90 }];
  assert.deepEqual(activity(ledger, authority), { ledgerMs: 45, authorityMs: 50, combinedMs: 70, overlapMs: 25 });
  assert.deepEqual(activity(ledger, [{ from: 0, until: 90 }]),
    { ledgerMs: 45, authorityMs: 90, combinedMs: 90, overlapMs: 45 });
});
