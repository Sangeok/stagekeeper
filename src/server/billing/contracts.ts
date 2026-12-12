export type { PaidPlan } from "./config";
import type { PaidPlan } from "./config";

export type BillingView =
  | { kind: "closed" }
  | { kind: "available" }
  | { kind: "manual" }
  | { kind: "subscribed"; plan: PaidPlan; state: "renews" | "ends" | "past_due"; date: string | null };
export type BillingRedirect =
  | { ok: true; url: string }
  | { ok: false; code: "closed" | "manual" | "unavailable" };
