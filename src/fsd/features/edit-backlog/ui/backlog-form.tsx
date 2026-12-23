"use client";
import { ITEM_TYPES } from "@harness/app-core/pipeline/backlog.mjs";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useActionState, useState } from "react";

import { Button, ButtonLink } from "@/fsd/shared/ui/button";
import { cardClass } from "@/fsd/shared/ui/card";
import { Field, Input, Textarea } from "@/fsd/shared/ui/field";
import { IDLE, SOURCE_HELP, UNCONFIRMED_SAVE, type BacklogFormAction, type BacklogFormState } from "../model/backlog-form-state";

type Values = { title: string; area: string; source: string; type: string };

type Props = {
  action: BacklogFormAction;
  item?: { key: string; title: string; area: string; source: string; type: string | null };
  closeHref?: string;
};

const EMPTY: Values = { title: "", area: "", source: "", type: "" };

function preserveDraftOnReset(form: HTMLFormElement): () => void {
  const preventReset = (event: Event) => event.preventDefault();
  form.addEventListener("reset", preventReset);
  return () => form.removeEventListener("reset", preventReset);
}

export function BacklogForm({ action, item, closeHref }: Props) {
  const router = useRouter();
  const isEditing = item !== undefined;
  const [values, setValues] = useState<Values>(item ? { ...item, type: item.type ?? "" } : EMPTY);
  const [typeBefore, setTypeBefore] = useState(item?.type ?? "");
  const [showsDetails, setShowsDetails] = useState(isEditing);
  const [state, formAction, pending] = useActionState(async (prev: BacklogFormState, form: FormData): Promise<BacklogFormState> => {
    let next: BacklogFormState;
    try { next = await action(prev, form); }
    catch (error) {
      unstable_rethrow(error);
      return { status: "error", error: UNCONFIRMED_SAVE };
    }
    if (next.status === "saved") {
      if (!isEditing) { setValues(EMPTY); setShowsDetails(false); }
      else if (form.get("type") !== form.get("typeBefore")) setTypeBefore(String(form.get("type") ?? ""));
      if (isEditing && closeHref !== undefined) router.replace(closeHref, { scroll: false });
    }
    return next;
  }, IDLE);
  const change = (patch: Partial<Values>) => setValues({ ...values, ...patch });
  const error = state.status === "error" ? <p role="alert" className="text-sm text-risk">{state.error}</p> : null;

  if (!showsDetails) return (
    <form ref={preserveDraftOnReset} action={formAction} className={cardClass()}>
      <h2 id="add-backlog-item" className="text-sm font-medium">Add backlog item</h2>
      <div className="flex gap-2">
        <Input name="title" required aria-labelledby="add-backlog-item" value={values.title} onChange={(e) => change({ title: e.target.value })} disabled={pending} />
        <Button variant="mine" type="submit" disabled={pending}>{pending ? "Saving…" : "Add"}</Button>
      </div>
      {error}
      <div>
        <Button size="sm" onClick={() => setShowsDetails(true)}>Add type, area or source</Button>
      </div>
    </form>
  );

  return (
    <form ref={preserveDraftOnReset} action={formAction} aria-label={isEditing ? `Edit ${item.key}` : undefined}
      className={isEditing ? "flex w-full flex-col gap-3 rounded-lg border border-rule bg-ground p-3" : cardClass()}>
      {isEditing ? <input type="hidden" name="typeBefore" value={typeBefore} /> : <h2 className="text-sm font-medium">Add backlog item</h2>}
      <Field label="Title">
        <Input name="title" required autoFocus value={values.title} onChange={(e) => change({ title: e.target.value })} disabled={pending} />
      </Field>
      <Field label="Type" optional>
        <select name="type" value={values.type} onChange={(e) => change({ type: e.target.value })} disabled={pending}
          className="self-start rounded-md border border-edge bg-paper px-2.5 py-[7px] text-sm text-ink disabled:opacity-50">
          <option value="">—</option>
          {ITEM_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      </Field>
      <Field label="Area" optional hint="Leave it empty if you don't know — the agents will find it.">
        <Input name="area" value={values.area} onChange={(e) => change({ area: e.target.value })} disabled={pending} placeholder="src/server/pipeline" />
      </Field>
      <Field label="Source" optional hint={SOURCE_HELP}>
        <Textarea name="source" rows={3} value={values.source} onChange={(e) => change({ source: e.target.value })} disabled={pending} />
      </Field>
      {error}
      <div className="flex gap-2">
        <Button variant="mine" type="submit" disabled={pending}>
          {pending ? "Saving…" : isEditing ? "Save" : "Add"}
        </Button>
        {isEditing && closeHref !== undefined ? <ButtonLink href={closeHref} scroll={false}>Cancel</ButtonLink> : null}
      </div>
    </form>
  );
}
