import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { productPlan, type BillingConfig } from "./config";
import {
  InvalidBillingEvidence,
  type EvidenceOrder,
  type EvidencePayment,
  type EvidenceRefund,
  type EvidenceSubscription,
  type PolarEvidence,
} from "./evidence-source";

type Products = BillingConfig["products"];
type Plan = NonNullable<ReturnType<typeof productPlan>>;
type Agreement = Prisma.BillingAgreementCreateManyInput;
type Movement = Prisma.BillingMovementCreateManyInput;
type Timeline = { memberCreatedAt: Date; observedAt: Date };

const ENDED_STATUSES = new Set(["incomplete", "incomplete_expired", "canceled", "unpaid", "trial_ended"]);
const PAID_STATUSES = new Set(["paid", "refunded", "partially_refunded"]);
const START_LEAD_LIMIT_MS = 1_000;

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function requireEvidence(condition: unknown): asserts condition {
  if (!condition) throw new InvalidBillingEvidence();
}

function checkLifetime(
  { created_at, modified_at }: { created_at: Date; modified_at: Date | null },
  { memberCreatedAt, observedAt }: Timeline,
) {
  requireEvidence(created_at >= memberCreatedAt && created_at <= observedAt
    && (!modified_at || (modified_at >= created_at && modified_at <= observedAt)));
}

function matchedPlan(products: Products, productId: string, interval: string): Plan {
  const plan = productPlan({ products }, productId);
  requireEvidence(plan?.interval === interval);
  return plan;
}

function agreementOf(organizationId: string, userId: string, products: Products, subscription: EvidenceSubscription, timeline: Timeline): Agreement {
  const { id, product_id, product, recurring_interval, created_at, current_period_start, current_period_end, started_at, ended_at, prices } = subscription;
  checkLifetime(subscription, timeline);
  requireEvidence(product.id === product_id && product.organization_id === organizationId
    && product.recurring_interval === recurring_interval);
  const plan = matchedPlan(products, product_id, recurring_interval);
  const [price] = prices;
  requireEvidence(price.product_id === product_id && (!price.recurring_interval || price.recurring_interval === recurring_interval));
  requireEvidence(current_period_start <= timeline.observedAt && current_period_end > current_period_start
    && current_period_end > created_at
    && (current_period_start >= created_at || current_period_start.getTime() === started_at?.getTime())
    && (!started_at || (started_at >= timeline.memberCreatedAt && started_at <= timeline.observedAt
      && started_at <= current_period_end && created_at.getTime() - started_at.getTime() < START_LEAD_LIMIT_MS))
    && (!ended_at || (ended_at >= (started_at ?? created_at) && ended_at <= timeline.observedAt)));
  return {
    key: digest(`subscription:${id}`),
    userId,
    ...plan,
    status: subscription.status,
    amountCents: subscription.amount,
    startedAt: started_at,
    endedAt: ended_at,
    periodEnd: current_period_end,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
  };
}

function taxIncludedInPrice(order: EvidenceOrder, subscription: EvidenceSubscription) {
  const [item] = order.items;
  const [price] = subscription.prices;
  return (order.billing_reason === "subscription_create" || order.billing_reason === "subscription_cycle")
    && order.items.length === 1 && !item.proration && item.tax_amount === 0
    && order.discount_amount === 0 && order.applied_balance_amount === 0
    && order.net_amount > 0 && order.tax_amount > 0
    && order.product_id === price.product_id && item.product_price_id === price.id
    && item.amount === order.subtotal_amount && order.subtotal_amount === order.total_amount
    && price.price_amount === order.total_amount;
}

function orderBasis(
  organizationId: string, products: Products, order: EvidenceOrder, subscription: EvidenceSubscription, timeline: Timeline,
) {
  const { product, product_id, created_at, customer_id, items, subscription: attached } = order;
  checkLifetime(order, timeline);
  checkLifetime(attached, timeline);
  requireEvidence(order.subscription_id === attached.id && attached.id === subscription.id
    && customer_id === attached.customer_id && customer_id === subscription.customer_id
    && attached.created_at.getTime() === subscription.created_at.getTime() && created_at >= subscription.created_at);
  matchedPlan(products, attached.product_id, attached.recurring_interval);
  requireEvidence(product.id === product_id && product.organization_id === organizationId);
  requireEvidence(order.net_amount + order.tax_amount === order.total_amount
    && order.due_amount === order.total_amount
    && order.paid === PAID_STATUSES.has(order.status));
  const [item] = items;
  if (item) {
    requireEvidence(item.amount === order.subtotal_amount
      && (!item.start_timestamp || !item.end_timestamp || item.end_timestamp > item.start_timestamp));
  } else {
    requireEvidence(order.subtotal_amount === 0);
  }
  const taxChargedSeparately = order.subtotal_amount - order.discount_amount === order.net_amount
    && (!item || item.tax_amount === order.tax_amount);
  requireEvidence(taxChargedSeparately || taxIncludedInPrice(order, subscription));
  return {
    ...matchedPlan(products, product_id, product.recurring_interval),
    orderKey: digest(`order:${order.id}`),
  };
}

function movementsOf(
  order: EvidenceOrder,
  agreement: Agreement,
  attempts: EvidencePayment[],
  refunds: EvidenceRefund[],
  basis: Plan & { orderKey: string },
): Movement[] {
  const shared = { ...basis, agreementKey: agreement.key };
  const movements: Movement[] = [];
  let paid: EvidencePayment | undefined;
  for (const attempt of attempts) {
    if (attempt.status === "succeeded") {
      requireEvidence(order.paid && attempt.amount === order.total_amount);
      if (attempt.amount === 0) continue;
      requireEvidence(!paid && agreement.startedAt && (!agreement.endedAt || attempt.created_at <= agreement.endedAt)
        && (!ENDED_STATUSES.has(agreement.status) || agreement.endedAt));
      paid = attempt;
    }
    movements.push({
      ...shared,
      key: digest(`payment:${attempt.id}`),
      at: attempt.created_at,
      kind: attempt.status === "succeeded" ? "paid" : attempt.status,
      amountCents: attempt.amount,
      taxCents: attempt.status === "succeeded" ? order.tax_amount : 0,
    });
  }
  requireEvidence(Boolean(paid) === (order.paid && order.total_amount > 0));

  let netRefunded = 0;
  let taxRefunded = 0;
  for (const refund of refunds) {
    const amountCents = refund.amount + refund.tax_amount;
    requireEvidence(paid && refund.created_at >= paid.created_at && refund.created_at >= order.created_at
      && refund.amount <= order.net_amount && refund.tax_amount <= order.tax_amount);
    if (refund.status === "succeeded") {
      requireEvidence(amountCents > 0);
      netRefunded += refund.amount;
      taxRefunded += refund.tax_amount;
    }
    movements.push({
      ...shared,
      key: digest(`refund:${refund.id}`),
      at: refund.created_at,
      kind: refund.status === "succeeded" ? "refunded" : refund.status === "pending" ? "refund_pending" : "refund_failed",
      amountCents,
      taxCents: refund.tax_amount,
    });
  }
  requireEvidence(netRefunded === order.refunded_amount && taxRefunded === order.refunded_tax_amount
    && netRefunded <= order.net_amount && taxRefunded <= order.tax_amount);
  const refunded = netRefunded + taxRefunded;
  requireEvidence((order.status === "refunded") === (refunded > 0 && refunded === order.total_amount)
    && (order.status === "partially_refunded") === (refunded > 0 && refunded < order.total_amount));
  return movements;
}

export function billingFacts(
  organizationId: string, userId: string, products: Products, evidence: PolarEvidence, timeline: Timeline,
) {
  const agreements = new Map(evidence.subscriptions.map(subscription => [
    subscription.id,
    { subscription, agreement: agreementOf(organizationId, userId, products, subscription, timeline) },
  ]));
  const orders = new Map(evidence.orders.map(order => [
    order.id, { order, payments: new Array<EvidencePayment>(), refunds: new Array<EvidenceRefund>() },
  ]));

  for (const payment of evidence.payments) {
    checkLifetime(payment, timeline);
    const entry = orders.get(payment.order_id);
    requireEvidence(entry && payment.organization_id === organizationId
      && (entry.order.billing_reason === "subscription_create" || payment.created_at >= entry.order.created_at));
    entry.payments.push(payment);
  }
  for (const refund of evidence.refunds) {
    checkLifetime(refund, timeline);
    const entry = orders.get(refund.order_id);
    requireEvidence(entry && refund.organization_id === organizationId && refund.customer_id === entry.order.customer_id
      && refund.subscription_id === entry.order.subscription_id);
    entry.refunds.push(refund);
  }

  const movements: Movement[] = [];
  for (const { order, payments, refunds } of orders.values()) {
    const agreement = agreements.get(order.subscription_id);
    requireEvidence(agreement);
    const basis = orderBasis(organizationId, products, order, agreement.subscription, timeline);
    movements.push(...movementsOf(order, agreement.agreement, payments, refunds, basis));
  }
  return {
    digest: digest(JSON.stringify(evidence)),
    agreements: [...agreements.values()].map(row => row.agreement),
    movements,
  };
}
