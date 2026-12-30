import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BillingCandidateAgreement, BillingCandidateMovement, BillingCandidateOrder } from "@/generated/prisma/client";
import { productPlan } from "./config";
import { billingFacts } from "./evidence-facts";
import { evidenceId, InvalidBillingEvidence } from "./evidence-source";
import type { OrganizationEvidence } from "./organization-source";

export function candidateKey(kind: string, id: string) {
  return createHash("sha256").update(kind + ":" + id).digest("hex");
}

export function checkMembers({ members, rows, organizationId }: OrganizationEvidence) {
  const counts = { subscriptions: 0, orders: 0, payments: 0, refunds: 0, disputes: 0 };
  const ids = new Set<string>();
  const customers = new Set<string>();
  for (const [userId, evidence] of members) {
    const { subscriptions, orders, payments, refunds } = evidence;
    const customer = subscriptions[0]?.customer_id;
    if (!evidenceId.safeParse(userId).success || !customer || customers.has(customer)) throw new InvalidBillingEvidence();
    customers.add(customer);
    for (const row of [...subscriptions, ...orders]) {
      if (row.customer_id !== customer || row.customer.id !== customer || row.customer.external_id !== userId
        || row.customer.organization_id !== organizationId || row.customer.deleted_at !== null) {
        throw new InvalidBillingEvidence();
      }
    }
    for (const [kind, items] of Object.entries({ subscriptions, orders, payments, refunds })) {
      for (const { id } of items) {
        const key = kind + ":" + id;
        if (ids.has(key)) throw new InvalidBillingEvidence();
        ids.add(key);
      }
    }
    counts.subscriptions += subscriptions.length;
    counts.orders += orders.length;
    counts.payments += payments.length;
    counts.refunds += refunds.length;
  }
  if (!isDeepStrictEqual(rows, counts)) throw new InvalidBillingEvidence();
}

export function candidateFacts(
  { members, products, organizationId }: OrganizationEvidence,
  accounts: { id: string; createdAt: Date }[],
  observedAt: Date,
  scopeKey: string,
) {
  const agreements: BillingCandidateAgreement[] = [];
  const orders: BillingCandidateOrder[] = [];
  const movements: BillingCandidateMovement[] = [];
  for (const { id: userId, createdAt: memberCreatedAt } of accounts) {
    const evidence = members.get(userId)!;
    const facts = billingFacts(organizationId, userId, products, evidence, { memberCreatedAt, observedAt });
    const contracts = new Map(facts.agreements.map(row => [row.key, row]));
    for (const subscription of evidence.subscriptions) {
      const contract = contracts.get(candidateKey("subscription", subscription.id))!;
      agreements.push({
        ...contract, scopeKey, customerKey: candidateKey("customer", subscription.customer_id),
        createdAt: subscription.created_at, modifiedAt: subscription.modified_at,
        startedAt: subscription.started_at, endedAt: subscription.ended_at, periodEnd: subscription.current_period_end,
      });
    }
    for (const order of evidence.orders) {
      orders.push({
        key: candidateKey("order", order.id), agreementKey: candidateKey("subscription", order.subscription_id),
        createdAt: order.created_at, modifiedAt: order.modified_at, status: order.status,
        ...productPlan({ products }, order.product_id)!, amountCents: order.total_amount, taxCents: order.tax_amount,
      });
    }
    const transactions = new Map(facts.movements.map(row => [row.key, row]));
    for (const payment of evidence.payments) {
      const key = candidateKey("payment", payment.id);
      if (payment.status === "succeeded" && payment.amount === 0) {
        movements.push({
          key, orderKey: candidateKey("order", payment.order_id), at: payment.created_at,
          modifiedAt: payment.modified_at, kind: "zero", amountCents: 0, taxCents: 0,
        });
      } else {
        const { orderKey, kind, amountCents, taxCents } = transactions.get(key)!;
        movements.push({ key, orderKey, kind, amountCents, taxCents, at: payment.created_at, modifiedAt: payment.modified_at });
      }
    }
    for (const refund of evidence.refunds) {
      const key = candidateKey("refund", refund.id);
      const { orderKey, kind, amountCents, taxCents } = transactions.get(key)!;
      movements.push({ key, orderKey, kind, amountCents, taxCents, at: refund.created_at, modifiedAt: refund.modified_at });
    }
  }
  return { agreements, orders, movements };
}

export class CandidateConflict extends Error {}

function changedRows<Row extends { key: string; modifiedAt: Date | null }>(
  previous: Row[], incoming: Row[], accepts: (before: Row, after: Row) => boolean,
) {
  const old = new Map(previous.map(row => [row.key, row]));
  const added: Row[] = [];
  const updated: Row[] = [];
  for (const row of incoming) {
    const prior = old.get(row.key);
    if (!prior) {
      added.push(row);
      continue;
    }
    old.delete(row.key);
    if (isDeepStrictEqual(prior, row)) continue;
    if ((prior.modifiedAt && (!row.modifiedAt || row.modifiedAt <= prior.modifiedAt))
      || !accepts(prior, row)) throw new CandidateConflict();
    updated.push(row);
  }
  if (old.size) throw new CandidateConflict();
  return { added, updated, changed: added.length + updated.length };
}

function acceptsAgreement(before: BillingCandidateAgreement, after: BillingCandidateAgreement) {
  return before.userId === after.userId && before.customerKey === after.customerKey
    && before.scopeKey === after.scopeKey && isDeepStrictEqual(before.createdAt, after.createdAt)
    && (!before.startedAt || isDeepStrictEqual(before.startedAt, after.startedAt))
    && (!before.endedAt || isDeepStrictEqual(before.endedAt, after.endedAt))
    && after.periodEnd >= before.periodEnd
    && (!["canceled", "incomplete_expired", "trial_ended"].includes(before.status) || before.status === after.status);
}

function acceptsOrder(before: BillingCandidateOrder, after: BillingCandidateOrder) {
  if (before.agreementKey !== after.agreementKey || !isDeepStrictEqual(before.createdAt, after.createdAt)
    || before.plan !== after.plan || before.interval !== after.interval
    || before.amountCents !== after.amountCents || before.taxCents !== after.taxCents) return false;
  if (before.status === after.status) return true;
  if (before.status === "draft") return true;
  if (before.status === "pending") return after.status !== "draft";
  if (before.status === "paid") return after.status === "partially_refunded" || after.status === "refunded";
  return before.status === "partially_refunded" && after.status === "refunded";
}

function acceptsMovement(before: BillingCandidateMovement, after: BillingCandidateMovement) {
  if (before.orderKey !== after.orderKey || !isDeepStrictEqual(before.at, after.at)
    || before.amountCents !== after.amountCents) return false;
  if (before.kind === after.kind) return before.taxCents === after.taxCents;
  if (before.kind === "pending") return ["failed", "paid", "zero"].includes(after.kind);
  return before.kind === "refund_pending" && before.taxCents === after.taxCents
    && ["refund_failed", "refunded"].includes(after.kind);
}

type Facts = ReturnType<typeof candidateFacts>;

export function candidateChanges(previous: Facts, incoming: Facts) {
  const agreements = changedRows(previous.agreements, incoming.agreements, acceptsAgreement);
  const orders = changedRows(previous.orders, incoming.orders, acceptsOrder);
  const movements = changedRows(previous.movements, incoming.movements, acceptsMovement);
  return { agreements, orders, movements, changed: agreements.changed + orders.changed + movements.changed };
}
