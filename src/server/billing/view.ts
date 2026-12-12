import type { BillingView } from "./contracts";

export type SubscriptionFacts = {
  plan: string;
  source: string;
  polarStatus: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean | null;
};

export function billingViewOf(open: boolean, row: SubscriptionFacts | null): BillingView {
  if (!open) return { kind: "closed" };
  if (!row || (row.plan !== "pro" && row.plan !== "max")) return { kind: "available" };
  if (row.source !== "polar") return { kind: "manual" };
  const state = row.polarStatus === "past_due" ? "past_due" : row.cancelAtPeriodEnd ? "ends" : "renews";
  return { kind: "subscribed", plan: row.plan, state, date: row.currentPeriodEnd?.toISOString() ?? null };
}
