import { getMax, getPro, manageSubscription } from "@/fsd/features/subscription/index.server";
import { BillingPage } from "@/fsd/pages/billing";
import { redirect } from "next/navigation";
import { BILLING_CONFIRMING, BILLING_NOTICE_PARAM, BILLING_UNAVAILABLE, CHECKOUT_RETURN_PARAM, billingConfirmingPath, billingPath } from "@/fsd/shared/routes/billing";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";
import { billingView, syncUserSubscription } from "@/server/billing/api.server";
import type { BillingView } from "@/server/billing/contracts";

export default async function Page({ searchParams }: PageProps<"/billing">) {
  const { userId } = await requireUser();
  const params = await searchParams;
  if (params[CHECKOUT_RETURN_PARAM] !== undefined) redirect(await returnPath(userId));
  let billing: BillingView;
  try {
    billing = await billingView(userId);
  } catch {
    console.error("Could not read the subscription");
    billing = { kind: "closed" };
  }
  const { login, plan } = await loadHeaderUser(userId);
  const notice = params[BILLING_NOTICE_PARAM] === BILLING_UNAVAILABLE ? "unavailable"
    : params[BILLING_NOTICE_PARAM] === BILLING_CONFIRMING && billing.kind === "available" ? "confirming" : null;
  return (
    <>
      <AppHeader login={login} plan={plan} settingsTab="billing" />
      <BillingPage plan={plan} billing={billing} notice={notice} actions={{ getPro, getMax, manageSubscription }} />
    </>
  );
}

async function returnPath(userId: string): Promise<string> {
  try {
    await syncUserSubscription(userId);
  } catch {
    console.error("Could not read the subscription after checkout");
  }
  try {
    return (await billingView(userId)).kind === "available" ? billingConfirmingPath() : billingPath();
  } catch {
    console.error("Could not read the subscription");
    return billingPath();
  }
}
