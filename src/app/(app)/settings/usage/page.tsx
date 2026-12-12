import { AccountUsagePage } from "@/fsd/pages/account-usage";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";
import { accountUsage } from "@/server/usage/api.server";
import type { AccountUsage } from "@/server/usage/contracts";

export default async function Page() {
  const { userId } = await requireUser();
  const user = await loadHeaderUser(userId);
  const { plan, usage } = await accountUsage(userId).catch(() => {
    console.error("Could not read account usage");
    return { plan: user.plan, usage: { kind: "unavailable" } satisfies AccountUsage };
  });
  return (
    <>
      <AppHeader login={user.login} plan={plan} settingsTab="usage" />
      <AccountUsagePage plan={plan} usage={usage} />
    </>
  );
}
