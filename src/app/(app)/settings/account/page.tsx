import { deleteAccount } from "@/fsd/features/delete-account/index.server";
import { planLabel } from "@/fsd/entities/account-plan";
import { AccountSettingsPage } from "@/fsd/pages/account-settings";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireAccount } from "@/server/auth/guard";
import { signOut } from "@/server/auth/index";
import { billingView } from "@/server/billing/api.server";
import { prisma } from "@/server/db";

const IN_PROGRESS = ["planning", "in_review", "implementing"];

export default async function Page() {
  const { userId, restricted } = await requireAccount();
  const [user, billing, inProgress] = await Promise.all([
    loadHeaderUser(userId),
    billingView(userId, restricted),
    prisma.boardItem.count({ where: { status: { in: IN_PROGRESS }, discardedAt: null, project: { ownerUserId: userId, disconnectedAt: null } } }),
  ]);
  return (
    <>
      <AppHeader login={user.login} plan={user.plan} settingsTab="account" restricted={restricted} />
      <AccountSettingsPage
        login={user.login}
        restricted={restricted}
        inProgress={inProgress}
        subscription={billing.kind === "subscribed" ? planLabel(billing.plan) : null}
        deleteAccount={deleteAccount}
        signOut={async () => {
          "use server";
          await signOut({ redirectTo: "/" });
        }}
      />
    </>
  );
}
