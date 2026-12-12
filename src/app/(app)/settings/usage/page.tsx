import { resetUsage } from "@/fsd/features/reset-usage/index.server";
import { AccountUsagePage } from "@/fsd/pages/account-usage";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";
import { accountUsage } from "@/server/usage/api.server";
import type { AccountUsage } from "@/server/usage/contracts";

export default async function Page() {
  const { userId } = await requireUser();
  const user = await loadHeaderUser(userId);
  const { plan, usage, passes, resetVersion } = await accountUsage(userId).catch(() => {
    console.error("Could not read account usage");
    return { plan: user.plan, usage: { kind: "unavailable" } satisfies AccountUsage, passes: [], resetVersion: 0 };
  });
  return (
    <>
      <AppHeader login={user.login} plan={plan} settingsTab="usage" />
      <AccountUsagePage plan={plan} usage={usage} passes={passes} resetVersion={resetVersion} reset={resetUsage} />
    </>
  );
}
