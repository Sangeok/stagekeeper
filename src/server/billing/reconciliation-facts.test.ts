import assert from "node:assert/strict";
import { it } from "node:test";
import { verifyFacts, type Sources } from "./reconciliation-facts";
import type { SourceRow } from "./reconciliation-store";

const members = new Map([["member", "customer"]]);
const products = new Map([["monthly", "month"]] as const);
const basis = {
  memberId: "member", customerId: "customer", productId: "monthly", currency: "usd",
  amountCents: BigInt(1100), taxCents: BigInt(100),
};
const past: SourceRow = {
  ...basis, id: "contract", status: "ended", occurredAt: 1, effectiveFrom: 1, effectiveUntil: 10,
  interval: "month", priceId: "old",
};
const current: SourceRow = {
  ...past, status: "active", occurredAt: 10, effectiveFrom: 10, effectiveUntil: 20,
  amountCents: BigInt(2000), priceId: "new",
};
const order: SourceRow = {
  ...basis, id: "order", subscriptionId: "contract", status: "partially_refunded", occurredAt: 5,
  priceId: "old", itemCount: 1, refundedCents: BigInt(220), refundedTaxCents: BigInt(20),
};
const payment: SourceRow = {
  ...basis, id: "payment", orderId: "order", subscriptionId: "contract", status: "succeeded", occurredAt: 9,
};
const refund: SourceRow = {
  ...payment, id: "refund", paymentId: "payment", occurredAt: 11, amountCents: BigInt(220), taxCents: BigInt(20),
};
const sources: Sources = {
  subscription: [current, past], order: [order], payment: [payment], refund: [refund], dispute: [],
};

it("uses the price effective at payment and keeps refund time separate from order and payment time", () => {
  const result = verifyFacts({
    ...sources,
    payment: [
      payment, { ...payment, id: "failed", status: "failed" },
      { ...payment, id: "zero", amountCents: BigInt(0), taxCents: BigInt(0) },
    ],
    refund: [refund, { ...refund, id: "pending", status: "pending" }],
  }, members, products);
  assert.deepEqual(result.holds, {});
  assert.equal(result.unknownImpact, false);
  const facts = [...result.facts.values()];
  assert.deepEqual(facts.filter(f => f.kind === "subscription").map(f => f.amountCents), [BigInt(1100), BigInt(2000)]);
  assert.deepEqual(facts.filter(f => f.kind !== "subscription").map(f => [f.kind, f.occurredAt, f.amountCents]), [
    ["payment", 9, BigInt(1100)], ["refund", 11, BigInt(220)],
  ]);
});

const separateTax = {
  ...order, itemCents: BigInt(1000), itemTaxCents: BigInt(100),
  subtotalCents: BigInt(1000), netCents: BigInt(1000),
};
const netPrice = { ...past, amountCents: BigInt(1000), taxCents: BigInt(0) };

it("keeps the historical contract price separate from the gross payment and partial refund", () => {
  const result = verifyFacts({
    ...sources, subscription: [current, netPrice], order: [separateTax],
  }, members, products);
  assert.deepEqual(result.holds, {});
  assert.deepEqual([...result.facts.values()].map(f => [f.kind, f.amountCents, f.taxCents]), [
    ["subscription", BigInt(1000), BigInt(0)], ["subscription", BigInt(2000), BigInt(100)],
    ["payment", BigInt(1100), BigInt(100)], ["refund", BigInt(220), BigInt(20)],
  ]);
});

it("checks the item and subtotal for tax-inclusive prices when the order supplies them", () => {
  const inclusive = {
    ...separateTax, itemCents: BigInt(1100), itemTaxCents: BigInt(0), subtotalCents: BigInt(1100),
  };
  const result = verifyFacts({ ...sources, order: [inclusive] }, members, products);
  assert.deepEqual(result.holds, {});
  assert.equal(result.facts.size, 4);
});

it("withholds both movements when a matching net or gross price lacks consistent item and tax evidence", () => {
  for (const [contract, charge] of [
    [netPrice, order],
    [netPrice, { ...separateTax, itemCents: undefined }],
    [netPrice, { ...separateTax, itemCents: BigInt(999) }],
    [netPrice, { ...separateTax, itemTaxCents: BigInt(99) }],
    [netPrice, { ...separateTax, subtotalCents: BigInt(999) }],
    [netPrice, { ...separateTax, netCents: BigInt(999) }],
    [netPrice, { ...separateTax, priceId: "new" }],
    [netPrice, { ...separateTax, itemCount: 2 }],
    [past, separateTax],
    [past, { ...separateTax, itemCents: BigInt(1100), subtotalCents: BigInt(1100) }],
    [past, { ...separateTax, itemTaxCents: BigInt(0), itemCents: BigInt(1100), subtotalCents: BigInt(1100), netCents: BigInt(999) }],
  ] as const) {
    const result = verifyFacts({ ...sources, subscription: [contract, current], order: [charge] }, members, products);
    assert.equal(result.holds.paidCents, "price");
    assert.equal(result.holds.refundedCents, "price");
    assert.deepEqual([...result.facts.values()].map(f => f.kind), ["subscription", "subscription"]);
  }
});

it("withholds the affected payment and its dependents when historical price or ownership cannot be proven", () => {
  for (const [input, reason] of [
    [{ ...sources, subscription: [current] }, "price"],
    [{ ...sources, order: [{ ...order, itemCount: 2 }] }, "price"],
    [{ ...sources, order: [{ ...order, priceId: "new" }] }, "price"],
    [{ ...sources, order: [{ ...order, customerId: "other" }] }, "ownership"],
    [{ ...sources, order: [{ ...order, productId: "other" }] }, "ownership"],
    [{ ...sources, payment: [{ ...payment, subscriptionId: "other" }] }, "ownership"],
    [{ ...sources, payment: [{ ...payment, taxCents: BigInt(99) }] }, "incomplete"],
    [{ ...sources, payment: [{ ...payment, currency: "eur" }] }, "incomplete"],
    [{ ...sources, dispute: [{ ...payment, id: "dispute" }] }, "dispute"],
  ] as const) {
    const result = verifyFacts(input, members, products);
    assert.equal(result.unknownImpact, false);
    assert.equal(result.holds.paidCents, reason);
    assert.equal(result.holds.converted, reason);
    assert.equal(result.holds.refundedCents, reason);
    assert.equal([...result.facts.values()].filter(f => f.kind !== "subscription").length, 0);
  }
});

it("isolates refund reference and tax mismatches from a verified charge", () => {
  for (const [changed, reason] of [
    [{ ...refund, paymentId: "other" }, "ownership"],
    [{ ...refund, customerId: "other" }, "ownership"],
    [{ ...refund, taxCents: BigInt(21) }, "incomplete"],
    [{ ...refund, occurredAt: 8 }, "incomplete"],
  ] as const) {
    const result = verifyFacts({ ...sources, refund: [changed] }, members, products);
    assert.equal(result.holds.paidCents, undefined);
    assert.equal(result.holds.refundedCents, reason);
    assert.equal(result.holds.refundedTaxCents, reason);
    assert.deepEqual([...result.facts.values()].filter(f => f.kind !== "subscription").map(f => f.id), ["payment"]);
  }
});

it("blocks all new facts for a refund whose order is missing", () => {
  const result = verifyFacts({ ...sources, refund: [{ ...refund, orderId: "missing" }] }, members, products);
  assert.equal(result.unknownImpact, true);
  assert.equal(result.facts.size, 0);
});

it("does not attribute the same customer to two eligible members", () => {
  const result = verifyFacts(sources, new Map([["member", "customer"], ["other", "customer"]]), products);
  assert.equal(result.holds.paidCents, "ownership");
  assert.equal(result.holds.refundedCents, "ownership");
  assert.equal(result.facts.size, 0);
});
