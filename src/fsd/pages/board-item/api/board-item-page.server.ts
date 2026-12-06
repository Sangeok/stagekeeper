import "server-only";
import type { ComponentProps } from "react";
import { historyCutoff } from "@harness/app-core/plans/entitlement.mjs";
import { readSelectionDecision } from "@harness/app-core/pipeline/work-selection.mjs";
import { turnItemOf } from "@/fsd/widgets/turn-banner";
import { prisma } from "@/server/db";
import { loadPipelinesView, loadItemPipelineView, loadPipelineChanges, loadExecutionFacts } from "@/server/pipeline/api";
import { getWithHistory, hasHistoryBefore } from "@/server/pipeline/api.server";
import { planForProject, projectAccess, loadProjectRepository } from "@/server/projects/api.server";
import { readRunnerState } from "@/server/runners/api.server";
import { toItemDocs } from "../model/item-docs";
import type { BoardItemPage, BoardItemView } from "../ui/board-item-page";

type BoardItemPageData = Pick<ComponentProps<typeof BoardItemPage>, "item" | "pipelineChoices" | "canWrite">;

function originOf(decided: boolean, events: readonly { from: string | null; actor: string }[]): BoardItemView["origin"] {
  if (decided) return "assign-work";
  const created = events.find(event => event.from === null);
  return created === undefined ? null : created.actor === "human" ? "owner" : "assign-work";
}

export async function loadBoardItemPage(projectId: string, key: string): Promise<BoardItemPageData | null> {
  const access = await projectAccess(projectId);
  const cutoff = historyCutoff(await planForProject(projectId), new Date());
  const [project, row] = await Promise.all([loadProjectRepository(projectId), getWithHistory(projectId, key, cutoff)]);
  if (!row) return null;
  const [pipeline, view, changes, executions, runner] = await Promise.all([
    loadItemPipelineView(prisma, projectId, row.id), loadPipelinesView(prisma, projectId),
    loadPipelineChanges(prisma, projectId, row.events.map(event => event.note)),
    loadExecutionFacts(prisma, projectId, [{ id: row.id, key: row.backlogItem.key, agent: row.agent, updatedAt: row.updatedAt }]),
    readRunnerState(projectId),
  ]);
  const truncated = cutoff !== null && (await hasHistoryBefore(projectId, row.id, cutoff));
  const now = new Date();
  const selectionDecision = readSelectionDecision(row.selectionDecision);
  return {
    canWrite: access.available,
    pipelineChoices: view.pipelines.filter(choice => choice.runnable !== null && choice.id !== pipeline.pipelineId).map(({ id, name }) => ({ id, name })),
    item: {
      id: row.id,
      pipeline,
      turn: turnItemOf({ key: row.backlogItem.key, status: row.status, agent: row.agent, acceptedAt: row.acceptedAt, updatedAt: row.updatedAt },
        executions.find(execution => execution.boardItemId === row.id), row.acceptanceFailures.length > 0, now.getTime()),
      origin: originOf(selectionDecision !== null, row.events),
      client: runner.runner?.client ?? "claude",
      now: now.toISOString(),
      key: row.backlogItem.key,
      title: row.backlogItem.title,
      area: row.backlogItem.area,
      agent: row.agent,
      status: row.status,
      reason: row.reason,
      selectionDecision,
      results: row.results,
      validation: row.validation,
      proposedOn: row.proposedOn,
      acceptedAt: row.acceptedAt,
      acceptanceFailure: row.acceptanceFailures[0] ?? null,
      updatedAt: row.updatedAt.toISOString(),
      docs: toItemDocs(row, project),
      events: row.events.map(event => ({ id: event.id, at: event.at, actor: event.actor, channel: event.channel, from: event.from, to: event.to, note: event.note, pipelineChange: event.note ? changes[event.note] ?? null : null })),
      reports: row.reports.map(report => ({ id: report.id, at: report.at, actor: report.actor, path: report.path, commit: report.commit,
        isAcceptance: report.isAcceptance, acceptedAt: row.acceptedAt })),
      repo: project,
      historyTruncated: truncated,
    },
  };
}
