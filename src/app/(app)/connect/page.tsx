import { decideConnectRequest, findConnectRequest } from "@/fsd/features/connect-device/index.server";
import { ConnectDevicePage } from "@/fsd/pages/connect-device/index.server";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";

export default async function Page() {
  const { userId } = await requireUser();
  const { login } = await loadHeaderUser(userId);
  return <ConnectDevicePage login={login} find={findConnectRequest} decide={decideConnectRequest} />;
}
