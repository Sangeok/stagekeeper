import type { ReconcileScope } from "./reconciliation-scope";
import type { SourceRow } from "./reconciliation-store";

export type Member = Readonly<{ id: string; customerId: string }>;
export type Products = ReadonlyMap<string, "month" | "year">;
export type Sources = Record<ReconcileScope["source"], readonly SourceRow[]>;
export type Fact = SourceRow & { kind: "subscription" | "payment" | "refund"; memberId: string };
export type Reason = "ownership" | "price" | "dispute" | "incomplete";
const paymentMetrics = ["payments", "payers", "paidCents", "paidTaxCents", "converted", "retainedAccounts", "mrrCents", "arrCents"] as const;
const refundMetrics = ["refunds", "refundedCents", "refundedTaxCents"] as const;
export type Impact = Partial<Record<typeof paymentMetrics[number] | typeof refundMetrics[number], Reason>>;

export function factKey(kind: ReconcileScope["source"], row: SourceRow) {
  return JSON.stringify(kind === "subscription" ? [kind, row.id, row.effectiveFrom] : [kind, row.id]);
}

function validMoney(row: SourceRow) {
  return row.currency === "usd" && typeof row.amountCents === "bigint" && typeof row.taxCents === "bigint"
    && row.taxCents >= 0 && row.amountCents >= row.taxCents;
}

function matchesOrder(row: SourceRow, order: SourceRow) {
  return row.memberId === order.memberId && row.customerId === order.customerId
    && row.subscriptionId === order.subscriptionId && row.productId === order.productId;
}

function matchesPrice(price: SourceRow, order: SourceRow) {
  const { itemCents, itemTaxCents, subtotalCents, netCents, amountCents, taxCents } = order;
  if (itemCents === undefined && itemTaxCents === undefined && subtotalCents === undefined && netCents === undefined) {
    return price.amountCents === amountCents;
  }
  if (itemCents !== price.amountCents || subtotalCents !== itemCents || netCents !== amountCents - taxCents) return false;
  if (itemTaxCents === BigInt(0)) return subtotalCents === amountCents;
  return price.taxCents === BigInt(0) && itemTaxCents === taxCents && subtotalCents === netCents;
}

function paymentIssue(order: SourceRow, payment: SourceRow, prices: readonly SourceRow[]): Reason | null {
  if (!matchesOrder(payment, order)) return "ownership";
  if (!validMoney(order) || !validMoney(payment) || payment.amountCents !== order.amountCents
    || payment.taxCents !== order.taxCents || payment.occurredAt < order.occurredAt
    || !["paid", "partially_refunded", "refunded"].includes(order.status)) return "incomplete";
  const applicable = prices.filter(price => price.effectiveFrom !== undefined && price.effectiveFrom <= payment.occurredAt
    && (price.effectiveUntil === undefined || payment.occurredAt < price.effectiveUntil));
  const [price] = applicable;
  if (applicable.length !== 1 || !matchesOrder({ ...price, subscriptionId: price.id }, order)
    || order.itemCount !== 1 || !order.priceId || price.priceId !== order.priceId
    || !matchesPrice(price, order) || (payment.priceId && payment.priceId !== order.priceId)) return "price";
  return null;
}

function movement(kind: "payment" | "refund", row: SourceRow, order: SourceRow): Fact {
  const { id, status, occurredAt, amountCents, taxCents, currency, orderId, paymentId } = row;
  return {
    kind, id, status, occurredAt, amountCents, taxCents, currency, orderId, paymentId,
    memberId: order.memberId!, customerId: order.customerId, subscriptionId: order.subscriptionId,
    productId: order.productId, priceId: order.priceId,
  };
}

function refundIssue(order: SourceRow, payment: SourceRow, refunds: readonly SourceRow[]): Reason | null {
  let amount = BigInt(0);
  let tax = BigInt(0);
  for (const refund of refunds) {
    if (!matchesOrder(refund, order) || refund.paymentId !== payment.id) return "ownership";
    if (!validMoney(refund) || refund.amountCents <= 0 || refund.occurredAt < payment.occurredAt) return "incomplete";
    amount += refund.amountCents;
    tax += refund.taxCents;
  }
  const status = amount === BigInt(0) ? "paid" : amount === payment.amountCents ? "refunded" : "partially_refunded";
  if (amount !== order.refundedCents || tax !== order.refundedTaxCents || order.status !== status
    || tax > payment.taxCents || amount - tax > payment.amountCents - payment.taxCents) return "incomplete";
  return null;
}

export function verifyFacts(sources: Sources, members: ReadonlyMap<string, string>, products: Products) {
  const facts = new Map<string, Fact>();
  const holds: Impact = {};
  const hold = (metrics: readonly (keyof Impact)[], reason: Reason) => {
    for (const metric of metrics) holds[metric] ??= reason;
  };
  const customers = new Set<string>();
  const ambiguous = new Set<string>();
  for (const customer of members.values()) {
    if (customers.has(customer)) ambiguous.add(customer);
    customers.add(customer);
  }
  const owned = (row: SourceRow) => !!row.memberId && !!row.customerId
    && !ambiguous.has(row.customerId) && members.get(row.memberId) === row.customerId;
  const orders = new Map(sources.order.map(order => [order.id, order]));
  const linked = [...sources.payment, ...sources.refund, ...sources.dispute];
  if (linked.some(row => !row.orderId || !orders.has(row.orderId))) {
    return { facts, holds, unknownImpact: true };
  }

  const prices = new Map<string, SourceRow[]>();
  for (const history of Map.groupBy(sources.subscription, row => row.id).values()) {
    const sorted = [...history].sort((a, b) => (a.effectiveFrom ?? 0) - (b.effectiveFrom ?? 0));
    for (const [index, price] of sorted.entries()) {
      const next = sorted[index + 1];
      if (!owned(price) || !price.productId || !price.interval || products.get(price.productId) !== price.interval) {
        hold(["mrrCents", "arrCents"], "ownership");
      } else if (!validMoney(price) || !price.priceId || !Number.isSafeInteger(price.effectiveFrom)
        || (price.effectiveUntil !== undefined && (!Number.isSafeInteger(price.effectiveUntil) || price.effectiveUntil <= price.effectiveFrom!))
        || (next && (price.effectiveUntil === undefined || price.effectiveUntil > next.effectiveFrom!))) {
        hold(["mrrCents", "arrCents"], "price");
      } else {
        if (!prices.has(price.id)) prices.set(price.id, []);
        prices.get(price.id)!.push(price);
        facts.set(factKey("subscription", price), {
          ...price, kind: "subscription", memberId: price.memberId!,
        });
      }
    }
  }

  const payments = Map.groupBy(sources.payment, row => row.orderId);
  const refunds = Map.groupBy(sources.refund, row => row.orderId);
  const disputed = new Set(sources.dispute.map(row => row.orderId));
  for (const order of orders.values()) {
    const attempts = payments.get(order.id) ?? [];
    const returns = refunds.get(order.id) ?? [];
    const paid = attempts.filter(row => row.status === "succeeded" && row.amountCents > 0);
    const refunded = returns.filter(row => row.status === "succeeded");
    const [payment] = paid;
    if (attempts.some(row => !["succeeded", "pending", "failed"].includes(row.status) || !validMoney(row))) {
      hold(paymentMetrics, "incomplete");
      if (refunded.length) hold(refundMetrics, "incomplete");
      continue;
    }
    if (!payment && !refunded.length && !disputed.has(order.id)
      && (order.amountCents === BigInt(0) || ["draft", "pending", "void"].includes(order.status))) continue;
    const history = prices.get(order.subscriptionId ?? "") ?? [];
    const reason = disputed.has(order.id) ? "dispute"
      : !owned(order) || !order.productId || !products.has(order.productId) ? "ownership"
      : paid.length !== 1 ? "incomplete" : paymentIssue(order, payment, history);
    if (reason) {
      hold(paymentMetrics, reason);
      if (refunded.length || order.status === "refunded" || order.status === "partially_refunded") hold(refundMetrics, reason);
      continue;
    }
    facts.set(factKey("payment", payment), movement("payment", payment, order));
    const issue = returns.some(row => !["succeeded", "pending", "failed", "canceled"].includes(row.status))
      ? "incomplete" : refundIssue(order, payment, refunded);
    if (issue) {
      hold(refundMetrics, issue);
      continue;
    }
    for (const refund of refunded) {
      facts.set(factKey("refund", refund), movement("refund", refund, order));
    }
  }
  return { facts, holds, unknownImpact: false };
}
