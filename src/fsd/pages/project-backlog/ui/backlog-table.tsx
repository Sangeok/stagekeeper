import Link from "next/link";
import type { ReactNode } from "react";

import { statusLabel } from "@/fsd/entities/board-item";
import { cn } from "@/fsd/shared/lib/class-name";
import { Chip } from "@/fsd/shared/ui/chip";
import { backlogHref } from "@/fsd/shared/routes/project";

export type BacklogRow = {
  key: string;
  title: string;
  type: string | null;
  addedBy: string;
  removedReason: string | null;
  area: string;
  source: string;
  status: string | null;
  removedAt: Date | null;
};

type Props = {
  canWrite: boolean;
  slug: string;
  rows: BacklogRow[];
  renderRowActions?: (row: BacklogRow) => ReactNode;
  renderRowPanel?: (row: BacklogRow) => ReactNode;
};

export function BacklogTable({ slug, rows, renderRowActions, renderRowPanel, canWrite }: Props) {
  if (rows.length === 0) return (
    <p className="rounded-lg border border-rule bg-paper px-3.5 py-6 text-sm text-quiet">
      {canWrite ? "No backlog items yet. Run the pipeline in your coding client and feature-scout adds the ones it has evidence for, or add one below." : "No backlog items yet."}
    </p>
  );
  return (
    <ol aria-label="Backlog items" className="rounded-lg border border-rule bg-paper">
      {rows.map((row) => (
        <li key={row.key} className={cn("flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-rule px-3.5 py-3 last:border-b-0", row.removedAt && "text-quiet")}>
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <div className="text-sm">
              {canWrite ? <ItemHeading row={row}>
                <Link href={backlogHref(slug, { edit: row.key })} className="break-words hover:underline">{row.title}</Link>
              </ItemHeading> : <details>
                <summary className="cursor-pointer"><ItemHeading row={row}><span className="break-words">{row.title}</span></ItemHeading></summary>
                <p className="mt-2 text-xs text-quiet">Source</p><p className="whitespace-pre-wrap">{row.source}</p>
              </details>}
            </div>
            <p className="text-xs text-quiet">
              Added by {row.addedBy === "feature-scout" ? "feature-scout" : "You"}
              {row.area ? <> · <span className="font-mono">{row.area}</span></> : null}
              {" · "}{row.status ? `On board: ${statusLabel(row.status)}` : statusLabel(null)}
            </p>
          </div>
          <div className="ml-auto flex justify-end">
            {row.removedAt ? (
              <span className="text-xs">{row.removedReason === "done" ? "Done" : row.removedReason === "discarded" ? "Discarded" : "Removed"}</span>
            ) : canWrite && renderRowActions ? (
              renderRowActions(row)
            ) : null}
          </div>
          {canWrite && renderRowPanel && !row.removedAt ? renderRowPanel(row) : null}
        </li>
      ))}
    </ol>
  );
}

function ItemHeading({ row, children }: { row: BacklogRow; children: ReactNode }) {
  return <>
    <span className="mr-2.5 whitespace-nowrap font-mono text-xs">{row.key}</span>
    {children}
    {row.type ? <Chip tone="done" className="ml-2">{row.type}</Chip> : null}
  </>;
}
