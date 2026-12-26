"use client";
import { useActionState, useId, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@/fsd/shared/ui/button";
import { Field, Input, Textarea } from "@/fsd/shared/ui/field";
import type { AnnouncementInputs, FormAction, ReleaseChange } from "../model/announcement-view";

const blank: ReleaseChange = { statement: "", source: "", approval: "", release: "preview" };

function InputFields({ input }: { input?: AnnouncementInputs }) {
  const [rows, setRows] = useState(() => (input?.changes ?? [blank]).map((value, key) => ({ value, key })));
  const [next, setNext] = useState(rows.length);
  return <>
    {rows.map(({ value, key }, index) => <fieldset className="grid min-w-0 gap-3 rounded-lg border border-rule p-4" key={key}>
      <legend className="px-1 text-sm font-medium">Change {index + 1}</legend>
      <Field label="Approved change"><Input name="statement" maxLength={500} defaultValue={value.statement} required /></Field>
      <Field label="Source" hint="Identify the document or record that supports this change."><Input maxLength={1000} name="source" defaultValue={value.source} required /></Field>
      <Field label="Approval evidence" hint="Record who approved the change and where that decision is recorded."><Input maxLength={1000} name="approval" defaultValue={value.approval} required /></Field>
      <input type="hidden" name="release" value="preview" />
      <p className="text-sm text-quiet">Preview only. Approval of a change or a merge does not prove it was released.</p>
      {rows.length > 1 ? <Button className="justify-self-start" size="sm" aria-label={`Remove change ${index + 1}`} onClick={() => setRows(items => items.filter(item => item.key !== key))}>Remove change</Button> : null}
    </fieldset>)}
    <Button disabled={rows.length >= 12} className="justify-self-start" size="sm" onClick={() => { setRows(items => [...items, { value: blank, key: next }]); setNext(next + 1); }}>Add another change</Button>
    <Field label="Intended audience"><Input maxLength={200} name="audience" defaultValue={input?.audience} required /></Field>
    <Field label="Brand revision" hint="Identify the version of the guidance you are using."><Input maxLength={200} name="brandRevision" defaultValue={input?.brandRevision} required /></Field>
    <Field label="Brand guidance"><Textarea maxLength={2000} name="brandGuidance" rows={2} defaultValue={input?.brandGuidance} required /></Field>
  </>;
}

function ActionForm({ action, children, label }: { action: FormAction; children: ReactNode; label: string }) {
  const [error, submit, pending] = useActionState(action, null);
  return <form action={submit} onReset={event => event.preventDefault()} aria-label={label} aria-busy={pending}>
    <fieldset disabled={pending} className="grid min-w-0 gap-3">
      {children}
      {error ? <p className="text-sm text-risk" role="alert">{error}</p> : null}
    </fieldset>
  </form>;
}

export function DraftForm({ action, input, text }: { action: FormAction; input?: AnnouncementInputs; text?: string }) {
  return <ActionForm action={action} label={input ? "Revise announcement" : "Create announcement"}>
    <InputFields input={input} />
    {input ? <>
      <Field label="Draft text"><Textarea name="text" defaultValue={text} rows={7} maxLength={10000} /></Field>
      <p className="text-sm text-quiet">Only text assembled from the approved changes can pass review. To change the final wording, edit the approved change and rebuild from inputs. Saving new inputs or draft text requires fresh review and owner approval.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="choice" value="save">Save new revision</Button>
        <Button type="submit" name="choice" value="rebuild">Rebuild from inputs</Button>
      </div>
    </> : <Button className="justify-self-start" type="submit" variant="mine">Create draft</Button>}
  </ActionForm>;
}

export function ReviewForm({ action, grounded }: { action: FormAction; grounded: boolean }) {
  const helpId = useId();
  return <ActionForm action={action} label="Record review">
    <Field label="Review notes">
      <Textarea name="note" rows={3} required maxLength={2000} aria-describedby={helpId} />
    </Field>
    <p id={helpId} className="text-xs text-quiet">Check every claim against its source and preview status, and the wording against the brand guidance. Record what passed or needs changing.</p>
    <div className="flex flex-wrap gap-2"><Button type="submit" name="choice" value="pass" disabled={!grounded}>Mark review passed</Button><Button type="submit" name="choice" value="changes">Request changes</Button></div>
  </ActionForm>;
}

export function DecisionForm({ action }: { action: FormAction }) {
  const helpId = useId();
  return <ActionForm action={action} label="Record owner decision">
    <Field label="Decision note">
      <Textarea name="note" rows={3} required maxLength={2000} aria-describedby={helpId} />
    </Field>
    <p id={helpId} className="text-xs text-quiet">This decision applies only to the revision shown, for a local text download.</p>
    <div className="flex flex-wrap gap-2"><Button type="submit" variant="mine" name="choice" value="approve">Approve this revision for download</Button><Button type="submit" name="choice" value="reject">Send back to drafting</Button></div>
  </ActionForm>;
}
