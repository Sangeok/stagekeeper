import type { ReactElement, ReactNode } from "react";
import type { DeviceRow } from "@/fsd/entities/device";
import { DeviceTable } from "@/fsd/entities/device/index.server";
import { DeviceDisconnectButton, DeviceDisconnectConfirm, DeviceName, DeviceRowActions, DeviceRowScope, SESSION_APPROVALS_PLAN_NOTE } from "@/fsd/features/manage-device";
import type { ActionResult } from "@/fsd/shared/api/result";
import { codexInstallCommands, installCommands } from "@/fsd/shared/config/plugin-install";
import { DEVICES_INSTALL_SECTION } from "@/fsd/shared/routes/devices";
import { Code, CodeBlock } from "@/fsd/shared/ui/code";
import { CopyButton } from "@/fsd/shared/ui/copy-button";

type Props = {
  devices: DeviceRow[];
  approvals: "switch" | "hidden";
  disconnect: (tokenId: string) => Promise<void>;
  rename: (tokenId: string, label: string) => Promise<ActionResult<null>>;
  setSessionApprovals: (formData: FormData) => Promise<void>;
  serviceGuidance?: ReactNode;
};

export function ConnectedDevicesPage({ devices, approvals, disconnect, rename, setSessionApprovals, serviceGuidance }: Props): ReactElement {
  return (
    <main className="mx-auto flex w-full max-w-app flex-col gap-8 px-5 pt-9 pb-14">
      <section className="flex flex-col gap-1">
        <h1 className="text-heading">Connected devices</h1>
        <p className="text-sm text-quiet">
          Each computer you connect with <Code className="text-ink">/harness:init</Code> (Claude Code) or{" "}
          <Code className="text-ink">$harness-init</Code> (Codex) appears here. Disconnect a device you no longer use.
        </p>
        <p className="text-xs text-quiet">Usage reflects recorded authentication, not task completion.</p>
      </section>

      {serviceGuidance}

      <p className="text-sm text-quiet">
        {approvals === "switch"
          ? `With session approvals on, you can approve a gate by telling Claude Code or Codex on that device, for example "approve implementation for ITEM-01". With them off, Stagekeeper refuses approvals from sessions on that device; approve in the project's Inbox instead. New devices start with them on.`
          : SESSION_APPROVALS_PLAN_NOTE}
      </p>

      <DeviceTable devices={devices} approvals={approvals} setSessionApprovals={setSessionApprovals}
        empty={<>No devices connected yet. Run <Code className="text-ink">/harness:init</Code> in Claude Code or <Code className="text-ink">$harness-init</Code> in Codex in your repository.</>}
        wrapRow={(device, row) => <DeviceRowScope>
          {row}
          <DeviceDisconnectConfirm label={device.label} colSpan={approvals === "switch" ? 4 : 3} disconnect={disconnect.bind(null, device.id)} />
        </DeviceRowScope>}
        renderName={(device) => <DeviceName label={device.label} rename={rename.bind(null, device.id)} />}
        renderActions={(device) => <DeviceRowActions><DeviceDisconnectButton label={device.label} /></DeviceRowActions>} />

      <section id={DEVICES_INSTALL_SECTION} className="flex scroll-mt-6 flex-col gap-4">
        <h2 className="font-medium">Install the plugin</h2>
        <InstallCommands client="Claude Code" commands={installCommands}>
          <Code className="text-ink">/harness:init</Code> comes from the plugin. Install it once — it stays available in every repository.
        </InstallCommands>
        <InstallCommands client="Codex" commands={codexInstallCommands}>
          If you have a Stagekeeper bundle for Windows or macOS, unpack it. Run both commands from the folder containing{" "}
          <Code className="text-ink">.claude-plugin/marketplace.json</Code>.
        </InstallCommands>
        <p className="text-xs text-quiet">
          Already installed? <Code className="text-ink">claude plugin list</Code> or <Code className="text-ink">codex plugin list</Code> shows{" "}
          <Code className="text-ink">harness</Code>.
        </p>
      </section>
    </main>
  );
}

function InstallCommands({ client, commands, children }: { client: string; commands: readonly string[]; children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{client}</h3>
      <p className="text-xs text-quiet">{children}</p>
      {commands.map((command) => (
        <div key={command} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <CodeBlock className="truncate">{command}</CodeBlock>
          <CopyButton text={command} installCommand />
        </div>
      ))}
    </div>
  );
}
