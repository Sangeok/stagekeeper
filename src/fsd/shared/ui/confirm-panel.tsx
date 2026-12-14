import type { ReactElement, ReactNode } from "react";
import { cn } from "@/fsd/shared/lib/class-name";
import { Button } from "./button";

type Props = {
  label: string;
  title: ReactNode;
  children: ReactNode;
  action: string;
  busyAction: string;
  busy: boolean;
  error?: string | null;
  className?: string;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmPanel({ label, title, children, action, busyAction, busy, error, className, onConfirm, onCancel }: Props): ReactElement {
  return <section aria-label={label} className={cn("flex w-full flex-col gap-2 rounded-lg border border-rule bg-risk-soft p-3 text-left text-sm whitespace-normal", className)}
    onKeyDown={(event) => { if (event.key === "Escape" && !busy) onCancel(); }}>
    <p className="font-medium">{title}</p>
    <div className="flex flex-col gap-1 text-quiet">{children}</div>
    <div className="mt-1 flex gap-2">
      <Button size="sm" variant="risk" disabled={busy} onClick={onConfirm}>{busy ? busyAction : action}</Button>
      <Button size="sm" disabled={busy} onClick={onCancel} autoFocus>Cancel</Button>
    </div>
    {error ? <p role="alert" className="text-xs text-risk">{error}</p> : null}
  </section>;
}
