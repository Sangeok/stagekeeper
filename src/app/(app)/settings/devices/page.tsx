import { allowsSessionApprovals } from "@harness/app-core/plans/entitlement.mjs";
import { disconnectDevice, renameDevice, setSessionApprovals } from "@/fsd/features/manage-device/index.server";
import { ConnectedDevicesPage } from "@/fsd/pages/connected-devices/index.server";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { ServiceGuidanceSlot } from "../../../_service-guidance";

export default async function Page() {
  const { userId } = await requireUser();
  const [user, devices] = await Promise.all([
    loadHeaderUser(userId),
    prisma.userToken.findMany({
      where: { userId, parentTokenId: null, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { id: true, label: true, deviceOs: true, createdAt: true, lastUsedAt: true, usageTrackingStartedAt: true, sessionApprovals: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return (
    <>
      <AppHeader login={user.login} plan={user.plan} settingsTab="devices" />
      <ConnectedDevicesPage
        devices={devices}
        approvals={allowsSessionApprovals(user.plan) ? "switch" : "hidden"}
        disconnect={disconnectDevice}
        rename={renameDevice}
        setSessionApprovals={setSessionApprovals}
        serviceGuidance={<ServiceGuidanceSlot surface="devices" />}
      />
    </>
  );
}
