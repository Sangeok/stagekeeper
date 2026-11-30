"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/fsd/shared/api/result";
import { Button } from "@/fsd/shared/ui/button";

type Row = { id: string; runId: string; itemKey: string | null; createdAt: string; slot: string; actor: string; host: string; client: string; requestedModel: string | null;
  observedModel: string | null; state: string; reason: string | null; revision: number };
type Retry = (id: string, revision: number, model: string | null) => Promise<ActionResult<null>>;

function RetryModel({ row, retry }: { row: Row; retry: Retry }) {
  const [model, setModel] = useState(""), [error, setError] = useState(""), [pending,start] = useTransition();
  const router = useRouter();
  return <form className="flex gap-2" onSubmit={event => { event.preventDefault(); if (pending) return;
    start(async () => {
      try { const result = await retry(row.id, row.revision, model.trim() || null); if (!result.success) setError(result.error); else router.refresh(); }
      catch { setError("Reload to check whether the retry was saved."); }
    });
  }}>
    <input aria-label="Model for this retry" placeholder="Same model" maxLength={160} value={model} disabled={pending}
      className="rounded border border-edge bg-paper px-2" onChange={event => setModel(event.target.value)} />
    <Button size="sm" disabled={pending}>Retry</Button>{error && <span role="alert">{error}</span>}
  </form>;
}

export function ModelHistory({ slug, page, retry }: { slug: string; page: { rows: Row[]; next: string | null }; retry: Retry }) {
  const href = "/p/" + encodeURIComponent(slug) + "/history";
  return <section className="flex flex-col gap-4"><h1 className="text-xl font-semibold">Model executions</h1><Link className="underline" href={href}>History</Link>
    {page.rows.length === 0 ? <p>No model executions recorded.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>
      {["Time","Work","Role","Client","Host","Requested","Observed","Result"].map(label => <th className="p-2" key={label}>{label}</th>)}
    </tr></thead><tbody>{page.rows.map(row => <tr className="border-t border-edge" key={row.id}>
      <td className="p-2"><time>{row.createdAt}</time></td><td>{row.itemKey ?? row.runId}</td><td>{row.slot} · {row.actor}</td><td>{row.client}</td><td>{row.host}</td>
      <td>{row.requestedModel ?? "Client default"}</td><td>{row.observedModel ?? "Unconfirmed"}</td><td>{row.state}{row.reason && <p>{row.reason}</p>}
        {row.state === "failed" && <RetryModel row={row} retry={retry} />}</td></tr>)}</tbody></table></div>}
    {page.next && <Link className="underline" href={href + "?mode=models&before=" + encodeURIComponent(page.next)}>Older model executions</Link>}
  </section>;
}
