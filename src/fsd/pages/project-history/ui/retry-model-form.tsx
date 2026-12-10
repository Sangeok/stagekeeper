"use client";
import { useState, useTransition, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/fsd/shared/api/result";
import { Button } from "@/fsd/shared/ui/button";
import { Input } from "@/fsd/shared/ui/field";

export type RetryModel = (id: string, revision: number, model: string | null) => Promise<ActionResult<null>>;

export function RetryModelForm({ id, revision, retry }: { id: string; revision: number; retry: RetryModel }): ReactElement {
  const [model, setModel] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
    event.preventDefault();
    if (pending) return;
    start(async () => {
      try {
        const result = await retry(id, revision, model.trim() || null);
        if (!result.success) setError(result.error); else router.refresh();
      } catch { setError("Reload to check whether the retry was saved."); }
    });
  }}>
    <Input aria-label="Model for this retry" placeholder="Same model" maxLength={160} value={model} disabled={pending}
      className="w-56 max-w-full px-2 py-1 text-xs leading-4" onChange={event => setModel(event.target.value)} />
    <Button size="sm" type="submit" disabled={pending}>Retry</Button>
    {error ? <p role="alert" className="w-full text-xs text-risk">{error}</p> : null}
  </form>;
}
