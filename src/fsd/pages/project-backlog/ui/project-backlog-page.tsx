import Link from "next/link";
import { isOpen } from "@harness/app-core/pipeline/transitions.mjs";
import { BacklogForm, BacklogRemoveScope, RemoveBacklogButton, RemoveBacklogConfirm, type BacklogFormAction, type RemoveBacklogAction } from "@/fsd/features/edit-backlog";
import { ProposeButton, type ProposeAction } from "@/fsd/features/propose-item";
import { backlogHref } from "@/fsd/shared/routes/project";
import { ButtonLink } from "@/fsd/shared/ui/button";
import { BacklogTable, type BacklogRow } from "./backlog-table";

type Props = {
  canWrite: boolean;
  slug: string;
  rows: BacklogRow[];
  includeRemoved: boolean;
  editing?: { item: { key: string; title: string; area: string; source: string; type: string | null }; update: BacklogFormAction };
  add: BacklogFormAction;
  remove: RemoveBacklogAction;
  propose: ProposeAction;
  roster: string[];
  pipelines: { id: string; name: string }[];
  preselected: Record<string, string>;
};

const canRemove = (row: BacklogRow): boolean => row.status === null || !isOpen(row.status);

export function ProjectBacklogPage({ slug, rows, includeRemoved, editing, add, remove, propose, roster, canWrite, pipelines, preselected }: Props) {
  return (
    <>
      <div className="flex items-center justify-between">
        <h1 className="text-heading">Backlog</h1>
        <Link
          href={backlogHref(slug, { includeRemoved: !includeRemoved })}
          className="text-xs text-quiet underline underline-offset-2"
        >
          {includeRemoved ? "Hide removed" : "Show removed"}
        </Link>
      </div>
      <BacklogRemoveScope><BacklogTable
        canWrite={canWrite}
        rows={rows}
        renderRowActions={(row) => editing?.item.key === row.key ? null : (
          <div className="flex flex-wrap items-start justify-end gap-2">
            <ButtonLink size="sm" href={backlogHref(slug, { edit: row.key, includeRemoved })} scroll={false} aria-label={`Edit ${row.key}`}>Edit</ButtonLink>
            {row.status === null ? <ProposeButton key={row.key} itemKey={row.key} pipelines={pipelines} preselected={preselected[row.key]} roster={roster} propose={propose} /> : null}
            {canRemove(row) ? <RemoveBacklogButton itemKey={row.key} /> : null}
          </div>
        )}
        renderRowPanel={(row) => editing?.item.key === row.key
          ? <BacklogForm key={row.key} action={editing.update} item={editing.item} closeHref={backlogHref(slug, { includeRemoved })} />
          : canRemove(row) ? <RemoveBacklogConfirm itemKey={row.key} remove={remove} /> : null}
      /></BacklogRemoveScope>
      {canWrite ? <BacklogForm key="new" action={add} /> : null}
    </>
  );
}
