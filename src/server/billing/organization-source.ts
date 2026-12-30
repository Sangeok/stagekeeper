import { productPlan } from "./config";
import { OrganizationReadFailure, productionOrganizationReader } from "./evidence-sandbox";
import {
  InvalidBillingEvidence,
  type EvidenceOrder,
  type EvidenceSubscription,
  type PolarEvidence,
  type readOrganizationPages,
} from "./evidence-source";
import type { SourceConfig } from "./evidence-store";

export { OrganizationReadFailure };

type Scope = Pick<SourceConfig, "organizationId" | "products">;
type Lists = Awaited<ReturnType<typeof readOrganizationPages>>;
export type OrganizationEvidence = Scope & {
  members: Map<string, PolarEvidence>;
  requests: number;
  rows: Record<keyof Lists, number>;
};

export function productionOrganizationConfig(): Scope | null {
  return productionOrganizationReader()?.scope ?? null;
}

function distribute(scope: Scope, lists: Lists) {
  if (lists.disputes.length) throw new InvalidBillingEvidence();
  const members = new Map<string, PolarEvidence>();
  const customers = new Map<string, string>();
  const owners = new Map<string, string>();
  const subscriptions = new Map<string, EvidenceSubscription>();
  const orders = new Map<string, { order: EvidenceOrder; evidence: PolarEvidence }>();

  function member(row: EvidenceSubscription | EvidenceOrder) {
    const { customer, customer_id, product, product_id } = row;
    const userId = customer.external_id;
    if (customer.organization_id !== scope.organizationId || customer_id !== customer.id
      || product.organization_id !== scope.organizationId || product.id !== product_id
      || productPlan(scope, product_id)?.interval !== product.recurring_interval
      || (customers.has(userId) && customers.get(userId) !== customer_id)
      || (owners.has(customer_id) && owners.get(customer_id) !== userId)) throw new InvalidBillingEvidence();
    customers.set(userId, customer_id);
    owners.set(customer_id, userId);
    let evidence = members.get(userId);
    if (!evidence) {
      evidence = { subscriptions: [], orders: [], payments: [], refunds: [] };
      members.set(userId, evidence);
    }
    return evidence;
  }

  for (const subscription of lists.subscriptions) {
    if (subscription.recurring_interval !== subscription.product.recurring_interval) throw new InvalidBillingEvidence();
    member(subscription).subscriptions.push(subscription);
    subscriptions.set(subscription.id, subscription);
  }
  for (const order of lists.orders) {
    const subscription = subscriptions.get(order.subscription_id);
    const attached = order.subscription;
    if (!subscription || subscription.customer_id !== order.customer_id
      || attached.id !== subscription.id || attached.customer_id !== order.customer_id
      || attached.created_at.getTime() !== subscription.created_at.getTime()
      || productPlan(scope, attached.product_id)?.interval !== attached.recurring_interval) {
      throw new InvalidBillingEvidence();
    }
    const evidence = member(order);
    evidence.orders.push(order);
    orders.set(order.id, { order, evidence });
  }
  for (const payment of lists.payments) {
    const linked = orders.get(payment.order_id);
    if (!linked || payment.organization_id !== scope.organizationId) throw new InvalidBillingEvidence();
    linked.evidence.payments.push(payment);
  }
  for (const refund of lists.refunds) {
    const linked = orders.get(refund.order_id);
    if (!linked || refund.organization_id !== scope.organizationId
      || refund.customer_id !== linked.order.customer_id || refund.subscription_id !== linked.order.subscription_id) {
      throw new InvalidBillingEvidence();
    }
    linked.evidence.refunds.push(refund);
  }
  return members;
}

export async function readOrganizationEvidence(remainingMs: number): Promise<OrganizationEvidence> {
  const reader = productionOrganizationReader();
  if (!reader) throw new OrganizationReadFailure("closed", 0);
  let rows: OrganizationEvidence["rows"] | undefined;
  try {
    const lists = await reader.read(remainingMs);
    rows = {
      subscriptions: lists.subscriptions.length, orders: lists.orders.length, payments: lists.payments.length,
      refunds: lists.refunds.length, disputes: lists.disputes.length,
    };
    const members = distribute(reader.scope, lists);
    reader.checkBudget();
    return { ...reader.scope, members, requests: reader.requests, rows };
  } catch (error) {
    if (error instanceof OrganizationReadFailure) throw error;
    reader.checkBudget();
    throw new OrganizationReadFailure("invalid", reader.requests, rows);
  }
}
