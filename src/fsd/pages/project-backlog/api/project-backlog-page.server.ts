import "server-only";
import type { ComponentProps } from "react";
import { routePipeline } from "@harness/app-core/pipeline/pipeline.mjs";
import type { BacklogQuery } from "@/fsd/shared/routes/project";
import { prisma } from "@/server/db";
import { loadProjectRoster } from "@/server/projects/api";
import { projectAccess } from "@/server/projects/api.server";
import { loadPipelineCatalog } from "@/server/pipeline/api";
import { backlogWithStatus } from "@/server/pipeline/api.server";
import type { ProjectBacklogPage } from "../ui/project-backlog-page";

type PageProps = ComponentProps<typeof ProjectBacklogPage>;
type BacklogPageData = Pick<PageProps, "rows" | "roster" | "pipelines" | "preselected" | "canWrite"> & {
  editingItem: NonNullable<PageProps["editing"]>["item"] | undefined;
};

export async function loadProjectBacklogPage(projectId: string, query: BacklogQuery): Promise<BacklogPageData> {
  const [items, roster, view, accepted] = await Promise.all([
    backlogWithStatus(projectId, query.includeRemoved),
    loadProjectRoster(prisma, projectId),
    loadPipelineCatalog(prisma, projectId),
    acceptedBacklogItemIds(projectId),
  ]);
  const access = await projectAccess(projectId);
  const pipelines = view.pipelines.filter(pipeline => pipeline.runnable).map(({ id, name }) => ({ id, name }));
  const defaultPipelineId = view.pipelines.find(pipeline => pipeline.isDefault)!.id;
  const choosable = (id: string): boolean => pipelines.some(pipeline => pipeline.id === id);
  const fallback = choosable(defaultPipelineId) ? defaultPipelineId : pipelines[0]?.id ?? "";
  const preselect = (type: string | null): string => {
    const routed = routePipeline(type, view.rules, defaultPipelineId);
    return choosable(routed) ? routed : fallback;
  };
  const editing = items.find(item => item.key === query.editKey);
  return {
    canWrite: access.available,
    rows: items.map(({ id, key, title, area, source, status, removedAt, type, addedBy, removedReason }) => ({ key, title, area, source, status, accepted: accepted.has(id), removedAt, type, addedBy, removedReason })),
    editingItem: editing ? { key: editing.key, title: editing.title, area: editing.area, source: editing.source, type: editing.type } : undefined,
    roster,
    pipelines,
    preselected: Object.fromEntries(items.map(item => [item.key, preselect(item.type)])),
  };
}

async function acceptedBacklogItemIds(projectId: string): Promise<ReadonlySet<string>> {
  const rounds = await prisma.boardItem.findMany({
    where: { projectId, discardedAt: null },
    orderBy: { proposedOn: "desc" },
    distinct: ["backlogItemId"],
    select: { backlogItemId: true, acceptedAt: true },
  });
  return new Set(rounds.filter(round => round.acceptedAt !== null).map(round => round.backlogItemId));
}
