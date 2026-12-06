import type { ReactElement } from "react";
import { ConnectDeviceForm, type ConnectAnswer, type ConnectDecision, type ConnectLookup } from "@/fsd/features/connect-device";

type Props = {
  find: (code: string) => Promise<ConnectLookup>;
  decide: (code: string, decision: ConnectDecision) => Promise<ConnectAnswer>;
};

export function ConnectDevicePage({ find, decide }: Props): ReactElement {
  return (
    <main className="mx-auto flex w-full max-w-app flex-col gap-6 px-5 pt-9 pb-14">
      <h1 className="text-heading">Connect a device</h1>
      <ConnectDeviceForm find={find} decide={decide} />
    </main>
  );
}
