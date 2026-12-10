"use client";
import { useState, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/fsd/shared/ui/button";
import { Code } from "@/fsd/shared/ui/code";
import { ConfirmPanel } from "@/fsd/shared/ui/confirm-panel";
import { useDeviceRow } from "./device-row-scope";

export function DeviceDisconnectButton({ label }: { label: string }): ReactElement {
  const { panel, pending, disconnectTrigger, show } = useDeviceRow();
  const confirming = panel === "disconnect";
  return <Button ref={disconnectTrigger} size="sm" aria-label={`Disconnect ${label}`} aria-expanded={confirming} disabled={pending}
    className="aria-expanded:bg-field" onClick={() => show(confirming ? "none" : "disconnect")}>Disconnect</Button>;
}

export function DeviceDisconnectConfirm({ label, colSpan, disconnect }: { label: string; colSpan: number; disconnect: () => Promise<void> }): ReactElement | null {
  const { panel, pending, disconnectTrigger, show, run } = useDeviceRow();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  if (panel !== "disconnect") return null;
  const cancel = () => { setError(null); show("none"); disconnectTrigger.current?.focus(); };
  const send = () => run(async () => {
    try {
      await disconnect();
      toast.success(`Disconnected · ${label}`);
    } catch {
      setError("Couldn't confirm the disconnect. The list will be refreshed.");
      router.refresh();
    }
  });
  return <tr data-row-panel className="block border-b border-rule last:border-b-0 sm:table-row">
    <td colSpan={colSpan} className="block px-3.5 pb-3 sm:table-cell">
      <ConfirmPanel label={`Disconnect ${label}`} title={<>Disconnect {label}?</>} action="Disconnect device" busyAction="Disconnecting…"
        busy={pending} error={error} onConfirm={send} onCancel={cancel}>
        <p>Its runner and sessions stop reaching Stagekeeper at once. Projects, history and other devices stay as they are. Running <Code className="text-ink">/harness:init</Code> on it again connects it as a new device.</p>
      </ConfirmPanel>
    </td>
  </tr>;
}
