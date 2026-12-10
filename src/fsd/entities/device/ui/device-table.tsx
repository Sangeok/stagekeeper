import { Fragment, type ReactElement, type ReactNode } from "react";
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
  renderActions: (device: DeviceRow) => ReactNode;
  wrapRow?: (device: DeviceRow, row: ReactElement) => ReactNode;
};

const day = (date: Date): string => date.toISOString().slice(0, 10);
const STACKED_CELL = "block p-0 sm:table-cell sm:px-3.5 sm:py-2.5";

export function DeviceTable({ devices, empty, approvals, setSessionApprovals, renderName, renderActions, wrapRow }: Props): ReactElement {
  const showApprovals = approvals === "switch";
  return <Table className="block sm:table">
    <thead className="hidden sm:table-header-group"><tr><Th>Device</Th><Th>Last used</Th>{showApprovals ? <Th>Session approvals</Th> : null}<Th /></tr></thead>
    <tbody className="block sm:table-row-group">
      {devices.length === 0 ? <Tr className="block sm:table-row"><Td colSpan={showApprovals ? 4 : 3} className="block text-quiet sm:table-cell">{empty}</Td></Tr> : null}
      {devices.map((device) => {
        const row = <Tr className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-3 has-[+[data-row-panel]]:border-b-0 sm:table-row sm:p-0">
          <Td className={cn(STACKED_CELL, "w-full min-w-0 sm:w-auto")}>
            {renderName(device)}
            <p className="mt-0.5 text-xs text-quiet"><span>{deviceOsLabel(device.deviceOs)}</span> · Connected <span className="font-mono">{day(device.createdAt)}</span></p>
          </Td>
          <Td className={cn(STACKED_CELL, "w-full text-xs text-quiet sm:w-44 sm:whitespace-nowrap sm:text-sm sm:text-ink")}>
            <span className="sm:hidden">Last used </span>
            <DeviceUsage lastUsedAt={device.lastUsedAt} usageTrackingStartedAt={device.usageTrackingStartedAt} />
          </Td>
          {showApprovals ? <Td className={cn(STACKED_CELL, "flex items-center gap-2 sm:w-24")}>
            <span className="text-xs text-quiet sm:hidden">Session approvals</span>
            <SessionApprovalsSwitch device={device} action={setSessionApprovals} />
          </Td> : null}
          <Td className={cn(STACKED_CELL, "ml-auto text-right sm:w-48 sm:whitespace-nowrap")}>{renderActions(device)}</Td>
        </Tr>;
        return <Fragment key={device.id}>{wrapRow ? wrapRow(device, row) : row}</Fragment>;
      })}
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
