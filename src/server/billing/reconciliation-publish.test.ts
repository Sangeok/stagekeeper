import assert from "node:assert/strict";
import { it } from "node:test";
import type { Sources } from "./reconciliation-facts";
import { createReconciliationLedger } from "./reconciliation-publish";
import type { IndependentSnapshot } from "./reconciliation-store";

const target = { organizationId: "org", environment: "sandbox" } as const;
const period = { from: 0, until: 100 };
const members = [..."abcdefghij"].map(id => ({ id, customerId: "customer-" + id }));
const products = new Map([["monthly", "month"]] as const);

function sample(): Sources {
  const accounts = [
    ["a", 1100, 100], ["b", 2200, 200], ["c", 5500, 500], ["d", 11000, 1000],
  ] as const;
  const subscription = accounts.map(([memberId, gross, tax]) => ({
    id: "contract-" + memberId, memberId, customerId: "customer-" + memberId,
    productId: "monthly", priceId: "price-" + memberId, interval: "month" as const,
    occurredAt: 1, effectiveFrom: 1, effectiveUntil: 100, status: "active",
    amountCents: BigInt(gross), taxCents: BigInt(tax), currency: "usd",
  }));
  const order = [...subscription, subscription[0]].map((price, index) => ({
    ...price, id: "order-" + index, subscriptionId: price.id, itemCount: 1,
    occurredAt: 10 + index, status: index === 2 ? "partially_refunded" : "paid",
    refundedCents: BigInt(index === 2 ? 880 : 0), refundedTaxCents: BigInt(index === 2 ? 80 : 0),
  }));
  const payment = order.map((entry, index) => ({
    ...entry, id: "payment-" + index, orderId: entry.id, occurredAt: 20 + index, status: "succeeded",
  }));
  const refund = [330, 550].map((gross, index) => ({
    ...payment[2], id: "refund-" + index, paymentId: payment[2].id, occurredAt: 30 + index,
    amountCents: BigInt(gross), taxCents: BigInt(index === 0 ? 30 : 50),
  }));
  return { subscription, order, payment, refund, dispute: [] };
}

function fixture(approved = false, from = 0, until = 100, roster = members, evidenceUntil?: number) {
  let now = until;
  let beforeCommit: (() => void) | undefined;
  const ledger = createReconciliationLedger({
    target, period: { from, until }, historyFrom: 0, evidenceUntil, members: roster, products, leaseMs: 10,
    approvedPeriods: approved ? [period] : [],
    clock: () => {
      const action = beforeCommit;
      beforeCommit = undefined;
      action?.();
      return now;
    },
  });
  function stage(rows: Sources = sample(), expected: Sources = sample()) {
    const run = ledger.begin(now)!;
    const proofs = {} as Record<keyof Sources, IndependentSnapshot>;
    for (const lease of run.leases) {
      const { scope } = lease;
      assert.equal(ledger.savePage(lease, { scope, asOf: now, rows: rows[scope.source], cursor: 1, next: null }), true);
      proofs[scope.source] = { scope, asOf: now, expectedRows: expected[scope.source] };
    }
    return { run, proofs };
  }
  return {
    ledger, stage, advance: (ms: number) => { now += ms; },
    interrupt: (action: () => void) => { beforeCommit = action; },
  };
}

it("reconciles five payments from four of ten members and two refunds with independent tax totals", () => {
  const { ledger, stage } = fixture();
  const { run, proofs } = stage();
  assert.equal(ledger.read().facts.length, 0);
  assert.deepEqual(ledger.read().publication, {});
  assert.deepEqual(ledger.publish(run, proofs), { changed: 11, holds: {}, unknownImpact: false });
  const totals = ledger.read().publication;
  assert.equal(totals.payments?.value, BigInt(5));
  assert.equal(totals.payers?.value, BigInt(4));
  assert.equal(totals.paidCents?.value, BigInt(20900));
  assert.equal(totals.paidTaxCents?.value, BigInt(1900));
  assert.equal(totals.refunds?.value, BigInt(2));
  assert.equal(totals.refundedCents?.value, BigInt(880));
  assert.equal(totals.refundedTaxCents?.value, BigInt(80));
  assert.equal(totals.paidCents!.value - totals.paidTaxCents!.value
    - (totals.refundedCents!.value - totals.refundedTaxCents!.value), BigInt(18200));
  assert.equal(totals.paidCents?.verifiedAt, 100);
  assert.equal(ledger.publish(run, proofs), null);
});

it("counts a late refund by its own event date even when its order and payment precede the period", () => {
  const { ledger, stage } = fixture(false, 30);
  const { run, proofs } = stage();
  assert.equal(ledger.publish(run, proofs)?.changed, 11);
  assert.equal(ledger.read().publication.paidCents?.value, BigInt(0));
  assert.equal(ledger.read().publication.refundedCents?.value, BigInt(880));
});

it("requires the independent order evidence to agree on separately charged tax before publishing", () => {
  const { ledger, stage } = fixture();
  const rows = sample();
  const order = {
    ...rows.order[1], itemCents: BigInt(2000), itemTaxCents: BigInt(200),
    subtotalCents: BigInt(2000), netCents: BigInt(2000),
  };
  const charged = {
    ...rows,
    subscription: rows.subscription.map(row => row.id === order.subscriptionId
      ? { ...row, amountCents: BigInt(2000), taxCents: BigInt(0) } : row),
    order: rows.order.map(row => row.id === order.id ? order : row),
  };
  const { run, proofs } = stage(charged, charged);
  const altered = {
    ...proofs, order: { ...proofs.order, expectedRows: charged.order.map(row => row.id === order.id
      ? { ...order, itemTaxCents: BigInt(201) } : row) },
  };
  assert.equal(ledger.publish(run, altered), null);
  assert.deepEqual(ledger.read().publication, {});
  assert.deepEqual(ledger.publish(run, proofs), { changed: 11, holds: {}, unknownImpact: false });
  assert.equal(ledger.read().publication.paidCents?.value, BigInt(20900));
  assert.equal(ledger.read().facts.find(f => f.id === order.subscriptionId)?.amountCents, BigInt(2000));
});

it("verifies refunds at and after the report end without counting them in the report", () => {
  const { ledger, stage, advance } = fixture(false, 0, 30, members, 32);
  advance(2);
  const { run, proofs } = stage();
  assert.ok(run.leases.every(lease => lease.scope.until === 32));
  assert.deepEqual(ledger.publish(run, proofs), { changed: 11, holds: {}, unknownImpact: false });
  const { facts, publication } = ledger.read();
  assert.deepEqual(facts.filter(f => f.kind === "refund").map(f => f.occurredAt), [30, 31]);
  assert.equal(publication.payments?.value, BigInt(5));
  assert.equal(publication.refunds?.value, BigInt(0));
  assert.equal(publication.refundedCents?.value, BigInt(0));
  assert.equal(publication.refundedTaxCents?.value, BigInt(0));
});

it("withholds unverified refunds when the default evidence scope stops at the report end", () => {
  const { ledger, stage } = fixture(false, 0, 30);
  const rows = { ...sample(), refund: [] };
  const { run, proofs } = stage(rows, rows);
  assert.ok(run.leases.every(lease => lease.scope.until === 30));
  assert.equal(ledger.publish(run, proofs)?.holds.refundedCents, "incomplete");
  assert.equal(ledger.read().publication.refunds, undefined);
  assert.equal(ledger.read().publication.payments?.value, BigInt(5));
});

it("rejects an evidence range that truncates the reporting period or has an invalid boundary", () => {
  for (const end of [29, 30.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    const { ledger } = fixture(false, 0, 30, members, end);
    assert.equal(ledger.begin(30), null);
    assert.deepEqual(ledger.read().publication, {});
  }
});

it("uses verified notifications only to request a fresh scan and retains arrivals beyond its starting sequence", () => {
  const { ledger, stage, advance } = fixture();
  const event = { id: "later", memberId: "c", source: "refund", targetId: "refund-1", verified: true } as const;
  assert.equal(ledger.notify({ ...event, verified: false }), false);
  assert.equal(ledger.notify(event), true);
  assert.equal(ledger.notify(event), false);
  assert.deepEqual(ledger.read().publication, {});
  const first = stage();
  assert.equal(ledger.notify({ ...event, id: "earlier", targetId: "refund-0" }), true);
  assert.equal(ledger.publish(first.run, first.proofs)?.changed, 11);
  assert.deepEqual(ledger.read().pending.map(row => row.id), ["earlier"]);
  assert.equal(ledger.notify(event), false);
  advance(1);
  const rows = sample();
  const second = stage({ ...rows, payment: [...rows.payment].reverse(), refund: [...rows.refund].reverse() });
  assert.equal(ledger.publish(second.run, second.proofs)?.changed, 0);
  assert.equal(ledger.read().pending.length, 0);
  assert.equal(ledger.read().publication.paidCents?.value, BigInt(20900));
});

it("preserves the whole prior result after missing evidence, an interrupted commit, and a displaced generation", () => {
  const { ledger, stage, advance, interrupt } = fixture();
  const initial = stage();
  assert.equal(ledger.publish(initial.run, initial.proofs)?.changed, 11);
  const prior = ledger.read();
  advance(1);
  const rows = sample();
  const missing = stage({ ...rows, payment: rows.payment.slice(1) });
  assert.equal(ledger.publish(missing.run, missing.proofs), null);
  assert.deepEqual(ledger.read(), { ...prior, failure: "incomplete" });
  advance(10);
  const interrupted = stage();
  interrupt(() => { throw new Error("interrupted"); });
  assert.throws(() => ledger.publish(interrupted.run, interrupted.proofs), /interrupted/);
  assert.deepEqual(ledger.read(), { ...prior, failure: "incomplete" });
  advance(10);
  const recovered = stage();
  assert.equal(ledger.publish(interrupted.run, interrupted.proofs), null);
  assert.equal(ledger.publish(recovered.run, recovered.proofs)?.changed, 0);
  assert.equal(ledger.read().publication.paidCents?.verifiedAt, 121);
  const current = ledger.read();
  assert.equal(current.failure, undefined);
  ledger.fail(interrupted.run, "budget");
  assert.equal(ledger.publish(missing.run, missing.proofs), null);
  assert.deepEqual(ledger.read(), current);
});

it("preserves the previous refund amounts and clock on a tax error while advancing verified payments", () => {
  const { ledger, stage, advance } = fixture();
  const initial = stage();
  assert.equal(ledger.publish(initial.run, initial.proofs)?.changed, 11);
  advance(1);
  const invalid = () => {
    const rows = sample();
    return { ...rows, refund: [{ ...rows.refund[0], taxCents: BigInt(31) }, rows.refund[1]] };
  };
  const next = stage(invalid(), invalid());
  ledger.fail(next.run, "budget");
  assert.equal(ledger.publish(next.run, next.proofs)?.holds.refundedCents, "incomplete");
  assert.equal(ledger.read().failure, undefined);
  assert.equal(ledger.read().publication.paidCents?.verifiedAt, 101);
  assert.equal(ledger.read().publication.refundedCents?.verifiedAt, 100);
  assert.equal(ledger.read().publication.refundedCents?.value, BigInt(880));
});

it("withholds the entire result on an unlinked late refund without advancing any successful metric", () => {
  const { ledger, stage, advance } = fixture();
  const initial = stage();
  assert.equal(ledger.publish(initial.run, initial.proofs)?.changed, 11);
  const previous = ledger.read().publication;
  advance(1);
  const unlinked = () => {
    const rows = sample();
    return { ...rows, refund: [{ ...rows.refund[0], orderId: "missing" }] };
  };
  const next = stage(unlinked(), unlinked());
  ledger.fail(next.run, "budget");
  assert.deepEqual(ledger.publish(next.run, next.proofs), { changed: 0, holds: {}, unknownImpact: true });
  assert.equal(ledger.read().failure, undefined);
  assert.deepEqual(ledger.read().publication, previous);
  assert.equal(ledger.read().unknownImpact, true);
});

it("withholds the whole period when a previously verified fact disappears or its owner changes", () => {
  for (const change of ["missing", "reassigned"]) {
    const { ledger, stage, advance } = fixture();
    const initial = stage();
    assert.equal(ledger.publish(initial.run, initial.proofs)?.changed, 11);
    const previous = ledger.read();
    advance(1);
    const corrected = () => {
      const rows = sample();
      return {
        ...rows,
        payment: change === "missing" ? rows.payment.slice(1)
          : [{ ...rows.payment[0], memberId: "b", customerId: "customer-b" }, ...rows.payment.slice(1)],
      };
    };
    const next = stage(corrected(), corrected());
    assert.deepEqual(ledger.publish(next.run, next.proofs), { changed: 0, holds: {}, unknownImpact: true });
    assert.deepEqual(ledger.read().facts, previous.facts);
    assert.deepEqual(ledger.read().publication, previous.publication);
  }
});

it("removes a departing member's pending events, staged and published rows at the final check", () => {
  const { ledger, stage, advance, interrupt } = fixture();
  const initial = stage();
  assert.equal(ledger.publish(initial.run, initial.proofs)?.changed, 11);
  const event = { id: "event", memberId: "b", source: "payment", targetId: "payment-1", verified: true } as const;
  assert.equal(ledger.notify(event), true);
  advance(1);
  const next = stage();
  interrupt(() => ledger.removeMember("b"));
  assert.equal(ledger.publish(next.run, next.proofs), null);
  const result = ledger.read();
  assert.equal(result.failure, undefined);
  assert.equal(result.facts.filter(fact => fact.memberId === "b").length, 0);
  assert.equal(result.pending.length, 0);
  assert.equal(result.receivedCount, 0);
  assert.deepEqual(result.publication, {});
  for (const lease of next.run.leases) {
    const scope = ledger.readScope(lease.scope)!;
    assert.equal(scope.publication?.rows.some(row => row.memberId === "b") ?? false, false);
    if (lease.scope.source !== "refund" && lease.scope.source !== "dispute") assert.equal(scope.candidateCount, 0);
  }
  assert.equal(ledger.notify(event), false);
  assert.equal(ledger.begin(111), null);
});

it("checks membership again before the first page can commit and rejects replay after removal", () => {
  const { ledger, interrupt } = fixture();
  const run = ledger.begin(100)!;
  const lease = run.leases.find(item => item.scope.source === "payment")!;
  const page = { scope: lease.scope, asOf: 100, rows: [sample().payment[1]], cursor: 1, next: null };
  interrupt(() => ledger.removeMember("b"));
  assert.equal(ledger.savePage(lease, page), false);
  assert.equal(ledger.readScope(lease.scope)?.candidateCount, 0);
  assert.equal(ledger.readScope(lease.scope)?.cursor, 1);
  assert.equal(ledger.savePage(lease, page), false);
});

it("keeps a corrected successful refund as one changed movement and does not rewrite the payment", () => {
  const { ledger, stage, advance } = fixture();
  const initial = stage();
  assert.equal(ledger.publish(initial.run, initial.proofs)?.changed, 11);
  advance(1);
  const correction = () => {
    const rows = sample();
    return {
      ...rows,
      order: rows.order.map(row => row.id === "order-2" ? { ...row, refundedCents: BigInt(990) } : row),
      refund: [{ ...rows.refund[0], amountCents: BigInt(440) }, rows.refund[1]],
    };
  };
  const next = stage(correction(), correction());
  assert.equal(ledger.publish(next.run, next.proofs)?.changed, 1);
  assert.equal(ledger.read().publication.refundedCents?.value, BigInt(990));
  advance(1);
  const replay = stage(correction(), correction());
  assert.equal(ledger.publish(replay.run, replay.proofs)?.changed, 0);
  assert.equal(ledger.read().publication.refundedCents?.value, BigInt(990));
});

it("withholds an unsafe aggregate while retaining an independently verified count", () => {
  const { ledger, stage } = fixture();
  const large = () => {
    const rows = sample();
    const change = (row: typeof rows.payment[number]) => row.memberId === "d"
      ? { ...row, amountCents: BigInt(Number.MAX_SAFE_INTEGER) } : row;
    return {
      ...rows, subscription: rows.subscription.map(change), order: rows.order.map(change), payment: rows.payment.map(change),
    };
  };
  const { run, proofs } = stage(large(), large());
  assert.equal(ledger.publish(run, proofs)?.holds.paidCents, "incomplete");
  assert.equal(ledger.read().publication.paidCents, undefined);
  assert.equal(ledger.read().publication.payments?.value, BigInt(5));
});

it("discards a single payer's total even when the period was listed for retention", () => {
  const { ledger, stage } = fixture(true);
  const single = () => {
    const rows = sample();
    return {
      ...rows, subscription: [rows.subscription[1]], order: [rows.order[1]], payment: [rows.payment[1]], refund: [],
    };
  };
  const { run, proofs } = stage(single(), single());
  assert.equal(ledger.publish(run, proofs)?.changed, 2);
  ledger.removeMember("b");
  assert.deepEqual(ledger.read().publication, {});
  assert.equal(ledger.read().facts.length, 0);
});

it("retains only the approved whole-period amount and never adds the remainder to it", () => {
  const { ledger, stage } = fixture(true);
  const initial = stage();
  assert.equal(ledger.publish(initial.run, initial.proofs)?.changed, 11);
  ledger.removeMember("b");
  const result = ledger.read();
  assert.deepEqual(Object.keys(result.publication), ["paidCents"]);
  assert.equal(result.publication.paidCents?.value, BigInt(20900));
  assert.equal(result.facts.filter(f => f.kind === "payment").reduce((sum, f) => sum + f.amountCents, BigInt(0)), BigInt(18700));
  assert.equal(result.unknownImpact, true);
  assert.equal(ledger.begin(110), null);
  assert.equal(ledger.read().publication.paidCents?.value, BigInt(20900));
});

it("reconciles a different period with the current roster independently of a retained past total", () => {
  const past = fixture(true);
  const initial = past.stage();
  assert.equal(past.ledger.publish(initial.run, initial.proofs)?.changed, 11);
  past.ledger.removeMember("b");
  const next = fixture(false, 100, 200, members.filter(member => member.id !== "b"));
  const updated = () => {
    const rows = sample();
    return {
      ...rows,
      subscription: rows.subscription.filter(row => row.memberId !== "b"),
      order: rows.order.filter(row => row.memberId !== "b"),
      payment: rows.payment.filter(row => row.memberId !== "b"),
      refund: rows.refund.map(row => ({ ...row, occurredAt: 110 })),
    };
  };
  const { run, proofs } = next.stage(updated(), updated());
  assert.equal(next.ledger.publish(run, proofs)?.unknownImpact, false);
  assert.equal(next.ledger.read().publication.paidCents?.value, BigInt(0));
  assert.equal(next.ledger.read().publication.refundedCents?.value, BigInt(880));
  assert.equal(past.ledger.read().publication.paidCents?.value, BigInt(20900));
});
