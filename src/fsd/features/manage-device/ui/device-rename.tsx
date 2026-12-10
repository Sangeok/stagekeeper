"use client";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/fsd/shared/api/result";
import { Button } from "@/fsd/shared/ui/button";
import { Input } from "@/fsd/shared/ui/field";
import { useDeviceRow } from "./device-row-scope";

export function DeviceName({ label, rename }: { label: string; rename: (label: string) => Promise<ActionResult<null>> }): ReactElement {
  const { formId, panel, pending, show, run } = useDeviceRow();
  const editing = panel === "rename";
  const close = () => show("none");
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (editing && !wasEditing.current) { field.current?.focus(); field.current?.select(); }
    if (!editing && wasEditing.current) trigger.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (!editing) return <p className="break-words">
    {label}{" "}
    <button ref={trigger} type="button" aria-label={`Rename ${label}`} className="ml-1 text-xs text-quiet underline underline-offset-2 hover:text-ink"
      disabled={pending} onClick={() => { setError(null); show("rename"); }}>Rename</button>
  </p>;

  return <form id={formId} className="mb-1" onSubmit={(event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const value = String(new FormData(form).get("label") ?? "");
    run(async () => {
      try {
        const result = await rename(value);
        if (result.success) { setError(null); close(); return; }
        setError(result.error);
      } catch {
        setError("Could not save the name. The list will be refreshed.");
      }
      form.reset();
      router.refresh();
    });
  }}>
    <Input ref={field} key={label} name="label" defaultValue={label} aria-label={`Device name: ${label}`} required disabled={pending}
      onKeyDown={(event) => { if (event.key === "Escape") close(); }} />
    {error ? <p role="alert" className="mt-1 text-xs text-risk">{error}</p> : null}
  </form>;
}

export function DeviceRowActions({ children }: { children: ReactNode }): ReactElement {
  const { formId, panel, pending, show } = useDeviceRow();
  if (panel !== "rename") return <>{children}</>;
  return <div className="flex justify-end gap-2">
    <Button size="sm" variant="mine" type="submit" form={formId} disabled={pending}>{pending ? "Saving…" : "Save name"}</Button>
    <Button size="sm" disabled={pending} onClick={() => show("none")}>Cancel</Button>
  </div>;
}
