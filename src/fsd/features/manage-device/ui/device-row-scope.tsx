"use client";
import { createContext, useContext, useId, useRef, useState, useTransition, type ReactElement, type ReactNode, type RefObject } from "react";

type RowPanel = "none" | "rename" | "disconnect";
type DeviceRowState = {
  formId: string;
  panel: RowPanel;
  pending: boolean;
  disconnectTrigger: RefObject<HTMLButtonElement | null>;
  show: (panel: RowPanel) => void;
  run: (work: () => Promise<void>) => void;
};

const DeviceRowContext = createContext<DeviceRowState | null>(null);

export function useDeviceRow(): DeviceRowState {
  const row = useContext(DeviceRowContext);
  if (!row) throw new Error("DeviceRowScope is missing around this device row.");
  return row;
}

export function DeviceRowScope({ children }: { children: ReactNode }): ReactElement {
  const formId = useId();
  const [panel, setPanel] = useState<RowPanel>("none");
  const [pending, startTransition] = useTransition();
  const disconnectTrigger = useRef<HTMLButtonElement>(null);
  return <DeviceRowContext value={{ formId, panel, pending, disconnectTrigger, show: setPanel, run: startTransition }}>
    {children}
  </DeviceRowContext>;
}
