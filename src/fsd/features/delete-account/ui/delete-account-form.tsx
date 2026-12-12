"use client";
import { useState, useTransition, type ReactElement } from "react";
import type { ActionResult } from "@/fsd/shared/api/result";
import { Button } from "@/fsd/shared/ui/button";
import { Code } from "@/fsd/shared/ui/code";
import { Field, Input } from "@/fsd/shared/ui/field";
import { DELETE_FAILED } from "../model/messages";

type Props = { login: string; deleteAccount: (confirmation: string) => Promise<ActionResult<never>> };

export function DeleteAccountForm({ login, deleteAccount }: Props): ReactElement {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const matches = typed.trim() === login;
  const send = () => startTransition(async () => {
    setError(null);
    try {
      const result = await deleteAccount(typed);
      if (result && !result.success) setError(result.error);
    } catch {
      setError(DELETE_FAILED);
    }
  });
  return (
    <form className="flex max-w-sm flex-col gap-3" onSubmit={(event) => { event.preventDefault(); if (matches && !pending) send(); }}>
      <Field label={<>Type <Code className="text-ink">{login}</Code> to confirm</>}>
        <Input name="confirmation" value={typed} autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={pending}
          onChange={(event) => setTyped(event.target.value)} />
      </Field>
      <div>
        <Button type="submit" variant="risk" disabled={!matches || pending}>{pending ? "Deleting…" : "Delete account"}</Button>
      </div>
      {error ? <p role="alert" className="text-xs text-risk">{error}</p> : null}
    </form>
  );
}
