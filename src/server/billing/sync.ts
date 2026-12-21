import type { Plan, PlanBilling } from "../projects/contracts";
import { productPlan, type BillingConfig, type BillingInterval, type PaidPlan } from "./config";
import type { PolarGateway, PolarSubscription } from "./polar";

const PAID_STATUSES = new Set(["active", "trialing", "past_due"]);
const PLAN_RANK: Record<PaidPlan, number> = { pro: 1, max: 2 };

export type PaidChoice = { plan: PaidPlan; interval: BillingInterval; subscription: PolarSubscription };
export type SyncDeps = {
  gateway: Pick<PolarGateway, "listSubscriptions">;
  config: BillingConfig;
  readSource: (userId: string) => Promise<string | null>;
  changePlan: (input: { userId: string; plan: Plan; billing: PlanBilling }) => Promise<unknown>;
};
export type SyncResult = { plan: Plan | null; changed: boolean; paidCount: number };

const periodEnd = (subscription: PolarSubscription): number => subscription.currentPeriodEnd?.getTime() ?? 0;

export function isPaidSubscriptionStatus(status: string | null): boolean {
  return status !== null && PAID_STATUSES.has(status);
}

export function paidChoices(subscriptions: readonly PolarSubscription[], config: BillingConfig): PaidChoice[] {
  const choices: PaidChoice[] = [];
  for (const subscription of subscriptions) {
    if (!isPaidSubscriptionStatus(subscription.status)) continue;
    const product = productPlan(config, subscription.productId);
    if (product) choices.push({ ...product, subscription });
  }
  return choices.sort((left, right) =>
    PLAN_RANK[right.plan] - PLAN_RANK[left.plan] || periodEnd(right.subscription) - periodEnd(left.subscription)
    || (left.subscription.id < right.subscription.id ? -1 : 1));
}

function latest(subscriptions: readonly PolarSubscription[]): PolarSubscription | null {
  return [...subscriptions].sort((left, right) => periodEnd(right) - periodEnd(left) || (left.id < right.id ? -1 : 1))[0] ?? null;
}

const billingOf = (subscription: PolarSubscription | null, syncedAt: Date): PlanBilling => ({
  syncedAt,
  subscription: subscription ? {
    id: subscription.id, status: subscription.status, interval: subscription.interval,
    currentPeriodEnd: subscription.currentPeriodEnd, cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
  } : null,
});

export async function syncSubscription(deps: SyncDeps, userId: string, now: Date): Promise<SyncResult> {
  const subscriptions = await deps.gateway.listSubscriptions(userId);
  const choices = paidChoices(subscriptions, deps.config);
  if (choices.length > 0) {
    const chosen = choices[0];
    await deps.changePlan({ userId, plan: chosen.plan, billing: billingOf(chosen.subscription, now) });
    return { plan: chosen.plan, changed: true, paidCount: choices.length };
  }
  if (await deps.readSource(userId) !== "polar") return { plan: null, changed: false, paidCount: 0 };
  await deps.changePlan({ userId, plan: "free", billing: billingOf(latest(subscriptions), now) });
  return { plan: "free", changed: true, paidCount: 0 };
}
