"use client";
import { createContext, useContext, useState, useTransition, type ReactElement, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/fsd/shared/ui/button";
import { ConfirmPanel } from "@/fsd/shared/ui/confirm-panel";
import type { RemoveBacklogAction } from "../model/backlog-form-state";

type RemoveState = { confirmingKey: string | null; confirm: (key: string | null) => void };

const RemoveContext = createContext<RemoveState | null>(null);

function useRemoveState(): RemoveState {
  const state = useContext(RemoveContext);
  if (!state) throw new Error("BacklogRemoveScope is missing around the backlog list.");
  return state;
}

const triggerId = (itemKey: string): string => `backlog-remove-${itemKey}`;

export function BacklogRemoveScope({ children }: { children: ReactNode }): ReactElement {
  const [confirmingKey, confirm] = useState<string | null>(null);
  return <RemoveContext value={{ confirmingKey, confirm }}>{children}</RemoveContext>;
}

export function RemoveBacklogButton({ itemKey }: { itemKey: string }): ReactElement {
  const { confirmingKey, confirm } = useRemoveState();
  const confirming = confirmingKey === itemKey;
  return <Button id={triggerId(itemKey)} size="sm" aria-label={`Remove ${itemKey}`} aria-expanded={confirming} className="aria-expanded:bg-field"
    onClick={() => confirm(confirming ? null : itemKey)}>Remove</Button>;
}

export function RemoveBacklogConfirm({ itemKey, remove }: { itemKey: string; remove: RemoveBacklogAction }): ReactElement | null {
  const { confirmingKey, confirm } = useRemoveState();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  if (confirmingKey !== itemKey) return null;
  const cancel = () => { setError(null); confirm(null); document.getElementById(triggerId(itemKey))?.focus(); };
  const send = () => startTransition(async () => {
    try {
      const result = await remove(itemKey);
      if (result.status === "error") { setError(result.error); return; }
      confirm(null);
      toast.success(`Removed · ${itemKey}`);
    } catch {
      setError("Couldn't remove it. Try again.");
    }
  });
  return <ConfirmPanel label={`Remove ${itemKey}`} title={<>Remove {itemKey} from the backlog?</>} action="Remove item" busyAction="Removing…"
    busy={pending} error={error} onConfirm={send} onCancel={cancel}>
    <p>It leaves the list and can&apos;t be put back. You can still see it under Show removed.</p>
  </ConfirmPanel>;
}
