import Link from "next/link";
import type { ReactElement } from "react";
import { utcMinute } from "@/fsd/shared/lib/relative-time";
import { Chip } from "@/fsd/shared/ui/chip";
import { modelHistoryHref } from "../model/history-navigation";
import { HistoryHeader } from "./history-header";
import { RetryModelForm, type RetryModel } from "./retry-model-form";

type Row = { id: string; runId: string; itemKey: string | null; createdAt: string; slot: string; actor: string; host: string; client: string; requestedModel: string | null;
  observedModel: string | null; state: string; reason: string | null; revision: number };

const stateLabel = (state: string): string => state.charAt(0).toUpperCase() + state.slice(1);

export function ModelHistory({ slug, page, retry, canWrite }: { slug: string; page: { rows: Row[]; next: string | null }; retry: RetryModel; canWrite: boolean }): ReactElement {
  return <section className="flex min-w-0 flex-col gap-4">
    <HistoryHeader slug={slug} mode="models" />
    {page.rows.length === 0 ? <p className="rounded-lg border border-rule bg-paper px-3.5 py-6 text-sm text-quiet">No model executions recorded.</p> : (
      <ol aria-label="Model executions" className="rounded-lg border border-rule bg-paper">
        {page.rows.map(row => <li key={row.id} className="flex flex-col gap-1.5 border-b border-rule px-3.5 py-3 last:border-b-0">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 break-words text-sm"><span className="mr-2.5 font-mono text-xs">{row.itemKey ?? row.runId}</span>{row.slot} · {row.actor}</p>
            <Chip tone={row.state === "failed" ? "risk" : "done"}>{stateLabel(row.state)}</Chip>
          </div>
          <p className="break-words font-mono text-xs text-quiet">
            {row.client} · {row.host} · {row.requestedModel ?? "Client default"} → {row.observedModel ?? "Unconfirmed"} · <time dateTime={row.createdAt}>{utcMinute(new Date(row.createdAt))}</time>
          </p>
          {row.reason ? <p className="text-sm">{row.reason}</p> : null}
          {canWrite && row.state === "failed" ? <RetryModelForm id={row.id} revision={row.revision} retry={retry} /> : null}
        </li>)}
      </ol>
    )}
    {page.next ? <nav aria-label="Model history pages" className="flex text-sm">
      <Link href={modelHistoryHref(slug, page.next)} className="ml-auto font-medium">Older model executions →</Link>
    </nav> : null}
  </section>;
}
