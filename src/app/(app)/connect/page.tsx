import { decideConnectRequest, findConnectRequest } from "@/fsd/features/connect-device/index.server";
import { ConnectDevicePage } from "@/fsd/pages/connect-device/index.server";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";

export default async function Page() {
  const { userId } = await requireUser();
  const user = await loadHeaderUser(userId);
  return (
    <>
      <AppHeader login={user.login} plan={user.plan} />
      <ConnectDevicePage find={findConnectRequest} decide={decideConnectRequest} />
    </>
  );
}
