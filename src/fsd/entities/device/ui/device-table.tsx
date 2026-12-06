import type { ReactElement, ReactNode } from "react";
import { cn } from "@/fsd/shared/lib/class-name";
import { Table, Td, Th, Tr } from "@/fsd/shared/ui/table";
import { deviceOsLabel } from "../model/device-os";
import type { DeviceRow } from "../model/device-row";
import { DeviceUsage } from "./device-usage";

type SessionApprovalsAction = (formData: FormData) => Promise<void>;

type Props = {
  devices: readonly DeviceRow[];
  empty: ReactNode;
  approvals: "switch" | "hidden";
  setSessionApprovals: SessionApprovalsAction;
  renderName: (device: DeviceRow) => ReactNode;
  renderDisconnect: (device: DeviceRow) => ReactNode;
};

const day = (date: Date): string => date.toISOString().slice(0, 10);

export function DeviceTable({ devices, empty, approvals, setSessionApprovals, renderName, renderDisconnect }: Props): ReactElement {
  const showApprovals = approvals === "switch";
  return <Table>
    <thead><tr><Th>Device</Th><Th>OS</Th><Th>Connected</Th><Th>Last used</Th>{showApprovals ? <Th>Session approvals</Th> : null}<Th /></tr></thead>
    <tbody>
      {devices.length === 0 ? <Tr><Td colSpan={showApprovals ? 6 : 5} className="text-quiet">{empty}</Td></Tr> : null}
      {devices.map((device) => <Tr key={device.id}>
        <Td>{renderName(device)}</Td>
        <Td>{deviceOsLabel(device.deviceOs)}</Td>
        <Td className="font-mono text-xs">{day(device.createdAt)}</Td>
        <Td><DeviceUsage lastUsedAt={device.lastUsedAt} usageTrackingStartedAt={device.usageTrackingStartedAt} /></Td>
        {showApprovals ? <Td><SessionApprovalsSwitch device={device} action={setSessionApprovals} /></Td> : null}
        <Td className="text-right">{renderDisconnect(device)}</Td>
      </Tr>)}
    </tbody>
  </Table>;
}

function SessionApprovalsSwitch({ device, action }: { device: DeviceRow; action: SessionApprovalsAction }): ReactElement {
  const on = device.sessionApprovals;
  return <form action={action}>
    <input type="hidden" name="tokenId" value={device.id} />
    <input type="hidden" name="enabled" value={String(!on)} />
    <button type="submit" role="switch" aria-checked={on} aria-label={`Session approvals for ${device.label}`} className="inline-flex items-center gap-2 text-xs">
      <span aria-hidden="true" className={cn("relative h-4 w-7 rounded-full border transition-colors", on ? "border-mine bg-mine" : "border-edge bg-field")}>
        <span className={cn("absolute top-px size-3 rounded-full bg-paper transition-[left]", on ? "left-[13px]" : "left-px")} />
      </span>
      <span>{on ? "On" : "Off"}</span>
    </button>
  </form>;
}
