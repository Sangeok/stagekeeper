"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { billingPath, billingUnavailablePath } from "@/fsd/shared/routes/billing";
import { requireAccount, requireUser } from "@/server/auth/guard";
import { openPortal, startCheckout } from "@/server/billing/api.server";
import type { BillingRedirect, PaidPlan } from "@/server/billing/contracts";

function leave(result: BillingRedirect): never {
  if (result.ok) redirect(result.url);
  redirect(result.code === "unavailable" ? billingUnavailablePath() : billingPath());
}

async function requestIp(): Promise<string | null> {
  const forwarded = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || null;
}

async function buy(plan: PaidPlan): Promise<void> {
  const { userId } = await requireUser();
  leave(await startCheckout({ userId, plan, ip: await requestIp() }));
}

export async function getPro(): Promise<void> {
  await buy("pro");
}

export async function getMax(): Promise<void> {
  await buy("max");
}

export async function manageSubscription(): Promise<void> {
  const { userId } = await requireAccount();
  leave(await openPortal(userId));
}
