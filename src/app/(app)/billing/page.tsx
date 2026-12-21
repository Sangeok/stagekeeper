import { getMax, getPro, manageSubscription } from "@/fsd/features/subscription/index.server";
import { BillingPage } from "@/fsd/pages/billing";
import { BILLING_NOTICE_PARAM, BILLING_UNAVAILABLE, CHECKOUT_RETURN_PARAM } from "@/fsd/shared/routes/billing";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireAccount } from "@/server/auth/guard";
import { billingView, syncUserSubscription } from "@/server/billing/api.server";
import type { BillingView } from "@/server/billing/contracts";
import { accountUsage } from "@/server/usage/api.server";
import type { AccountUsage } from "@/server/usage/contracts";

export default async function Page({ searchParams }: PageProps<"/billing">) {
  const { userId, restricted } = await requireAccount();
  const params = await searchParams;
  const returned = !restricted && params[CHECKOUT_RETURN_PARAM] !== undefined;
  if (returned) {
    try {
      await syncUserSubscription(userId);
    } catch {
      console.error("Could not read the subscription after checkout");
    }
  }
  let billing: BillingView;
  let billingUnavailable = false;
  try {
    billing = await billingView(userId, restricted);
  } catch {
    console.error("Could not read the subscription");
    billing = { kind: "closed" };
    billingUnavailable = restricted;
  }
  const user = await loadHeaderUser(userId);
  let plan = user.plan;
  let usage: AccountUsage = { kind: "unavailable" };
  if (!restricted) {
    try {
      const snapshot = await accountUsage(userId);
      plan = snapshot.plan;
      usage = snapshot.usage;
    } catch {
      console.error("Could not read account usage");
    }
  }
  const notice = billingUnavailable || params[BILLING_NOTICE_PARAM] === BILLING_UNAVAILABLE ? "unavailable"
    : returned && billing.kind === "available" ? "confirming" : null;
  return (
    <>
      <AppHeader login={user.login} plan={plan} restricted={restricted} />
      <BillingPage plan={plan} usage={usage} billing={billing} notice={notice} restricted={restricted} actions={{ getPro, getMax, manageSubscription }} />
    </>
  );
}
