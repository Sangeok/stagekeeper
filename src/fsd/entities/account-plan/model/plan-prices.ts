import type { Plan } from "@harness/shared/plans/limits.mjs";

export type PlanPrice = { monthly: number; yearly: number };

export const PLAN_PRICES = {
  free: null,
  pro: { monthly: 12, yearly: 120 },
  max: { monthly: 29, yearly: 290 },
} as const satisfies Record<Plan, PlanPrice | null>;

export function monthlyPriceText(plan: Plan): string {
  const price = PLAN_PRICES[plan];
  return price ? `$${price.monthly} per month` : "$0";
}

export function yearlyPriceText(plan: Plan): string | null {
  const price = PLAN_PRICES[plan];
  return price ? `or $${price.yearly} per year` : null;
}
