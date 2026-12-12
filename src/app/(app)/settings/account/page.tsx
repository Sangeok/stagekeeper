import { deleteAccount } from "@/fsd/features/delete-account/index.server";
import { AccountSettingsPage } from "@/fsd/pages/account-settings";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";
import { signOut } from "@/server/auth/index";
import { prisma } from "@/server/db";

const IN_PROGRESS = ["planning", "in_review", "implementing"];

export default async function Page() {
  const { userId } = await requireUser();
  const [user, inProgress] = await Promise.all([
    loadHeaderUser(userId),
    prisma.boardItem.count({ where: { status: { in: IN_PROGRESS }, project: { ownerUserId: userId, disconnectedAt: null } } }),
  ]);
  return (
    <>
      <AppHeader login={user.login} plan={user.plan} />
      <AccountSettingsPage
        login={user.login}
        inProgress={inProgress}
        deleteAccount={deleteAccount}
        signOut={async () => {
          "use server";
          await signOut({ redirectTo: "/" });
        }}
      />
    </>
  );
}
