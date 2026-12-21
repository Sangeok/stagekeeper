import { projectModels } from "./model-routing";
import { routingIdentity } from "@harness/app-core/pipeline/model-policy.mjs";
import type { PipelineModelRouting } from "@harness/app-core/pipeline/model-policy.mjs";
import { resolveModelTarget, type ModelTarget, type ModelDefaults } from "@harness/shared/execution/model-selection.mjs";
import { createHash } from "node:crypto";
import { DEFAULT_SELECTION_POLICY, workPrefix } from "@harness/app-core/pipeline/pipeline.mjs";
import type { GraphInput } from "@harness/app-core/pipeline/pipeline.mjs";
import { pipelineInputReason, validateExecutionGraph } from "./input-validation";
import { readProjectAccessIn, READ_OPTIONS } from "@/server/projects/api";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { ServerResult } from "@/server/result";
import { loadPipelineDefinitionIn } from "./run-service";
import { PipelineRejection } from "./lock-pipeline";
import type { SharedRecipePin } from "./shared-recipe-policy";

export type RunTarget = { id: string; kind: "backlog" | "board"; key: string; title: string; agent: string | null; updatedAt: string | null; reason: string | null };
export type RunPreparation = { sharedRevisions?: { id: string; revision: number }[]; modelPreview?: { step: string; source: string; targets: ModelTarget[] }[]; pipelineId: string; name: string; graphKey: string; nodes: string[]; gates: string[]; agents: string[]; targets: RunTarget[]; projectRun?: { id: string; pipelineName: string; entryId: string; node: string; reason: string | null; closed: boolean }; canStartWithoutWork: boolean };
export type StartPipelineInput = { pipelineId: string; graphKey: string; targetId: string; targetKind: "backlog" | "board"; agent: string; expectedUpdatedAt: string | null };

export function executionKey(graph: Omit<GraphInput, "modelRouting"> & { modelRouting?: PipelineModelRouting; recipePins?: unknown }, defaults?: ModelDefaults): string {
  const fields: unknown[] = [graph.nodes, [...graph.gates].sort(), graph.nodes.includes("assign-work") ? graph.selectionPolicy ?? DEFAULT_SELECTION_POLICY : null];
  const workflow = graph.modelRouting?.workflow;
  const clients = new Set<keyof ModelDefaults>();
  if (!workflow) { clients.add("claude"); clients.add("codex"); }
  else if (!workflow.model) clients.add(workflow.client);
  for (const slot of Object.values(graph.modelRouting?.roles ?? {})) if (slot.target && !slot.target.model) clients.add(slot.target.client);
  const relevant = Object.fromEntries([...clients].filter(client => defaults?.[client]).map(client => [client, defaults?.[client]]));
  if (graph.modelRouting || Object.keys(relevant).length) fields.push(routingIdentity([graph.modelRouting ?? null, relevant]));
  if (graph.recipePins) fields.push(routingIdentity(graph.recipePins));
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

export async function readExecutionGraph(tx: Prisma.TransactionClient, projectId: string, pipelineId: string, plan: string): Promise<{ name: string; nodes: string[]; gates: string[]; selectionPolicy?: string; modelRouting?: PipelineModelRouting; recipePins?: SharedRecipePin[] }> {
  const { name, graph, pins } = await loadPipelineDefinitionIn(tx, projectId, pipelineId, plan);
  const valid = validateExecutionGraph(graph, plan);
  if (!valid.ok) throw new PipelineRejection(valid.reason);
  return { name, ...graph, ...(pins.length ? { recipePins: pins } : {}) };
}

export async function preparePipelineRun(db: PrismaClient, projectId: string, userId: string, pipelineId: string): Promise<ServerResult<RunPreparation>> {
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const project = await tx.project.findFirst({ where: { id: projectId, ownerUserId: userId }, select: { id: true } });
      if (!project) throw new PipelineRejection("Project not found.");
      const access = await readProjectAccessIn(tx, projectId);
      if (!access.available) throw new PipelineRejection(access.reason);
      const graph = await readExecutionGraph(tx, projectId, pipelineId, access.plan);
      const board = await tx.boardItem.findMany({ where: { projectId, discardedAt: null }, distinct: ["backlogItemId"], orderBy: { proposedOn: "desc" },
        include: { backlogItem: true, run: { select: { closedAt: true } }, reports: { where: { agentRun: { stepId: "report", closedAt: { not: null }, steps: { some: { stepId: "report", outcome: "ok", accepted: true } } } }, select: { actor: true } } } });
      const backlog = await tx.backlogItem.findMany({ where: { projectId, removedAt: null }, orderBy: { createdAt: "desc" } });
      const agents = (await tx.workspace.findMany({ where: { projectId }, select: { agent: true } })).map(workspace => workspace.agent);
      const targets: RunTarget[] = board.map(item => ({ id: item.id, kind: "board", key: item.backlogItem.key, title: item.backlogItem.title,
        agent: item.agent, updatedAt: item.updatedAt.toISOString(), reason: graph.recipePins && !agents.includes(item.agent) ? "Connect a workspace for this work in the current project." : pipelineInputReason(graph, {
          status: item.status, active: !!item.run && !item.run.closedAt, hasPlan: !!item.planPath && !!item.planCommit,
          hasValidation: !!item.validation, hasImplementation: item.reports.some(report => report.actor === item.agent),
        }) ?? (graph.nodes.includes("accept") && item.acceptedAt ? "This work is already accepted. Choose a pipeline without Accept to check it again." : null) }));
      for (const item of backlog) {
        if (board.some(row => row.backlogItemId === item.id && (row.status !== "done" || (row.run !== null && row.run.closedAt === null)))) continue;
        targets.push({ id: item.id, kind: "backlog", key: item.key, title: item.title, agent: null, updatedAt: null,
          reason: pipelineInputReason(graph, { status: "proposed", active: false, hasPlan: false, hasValidation: false, hasImplementation: false }) });
      }
      const workRun = await tx.pipelineWorkRun.findFirst({ where: { projectId, OR: [{ closedAt: null }, { version: { pipelineId } }] }, orderBy: [{ closedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }], include: { version: { select: { pipeline: { select: { name: true } } } } } });
      const defaults = (await projectModels(tx, projectId)).defaults;
      const workflow = graph.modelRouting?.workflow;
      const configured = workflow || defaults.codex || defaults.claude || Object.values(graph.modelRouting?.roles ?? {}).some(slot => slot.target);
      const modelPreview = configured ? ["main-loop", ...graph.nodes.filter(node => node !== "accept")].map(step => {
        const slot = graph.modelRouting?.roles[step]?.target;
        const choices = resolveModelTarget("claude", defaults, workflow, slot);
        const other = resolveModelTarget("codex", defaults, workflow, slot);
        return { step, source: slot ? "Step" : workflow ? "Workflow" : "Starting client", targets: choices.client === other.client ? [choices] : [choices, other] };
      }) : undefined;
      return { ok: true, item: { ...(modelPreview ? { modelPreview } : {}), canStartWithoutWork: !graph.recipePins && workPrefix(graph).nodes.length > 0, ...(graph.recipePins ? { sharedRevisions: graph.recipePins.flatMap(pin => [...pin.closure.revisions]) } : {}), ...(workRun ? { projectRun: { id: workRun.id, pipelineName: workRun.version.pipeline.name, entryId: workRun.entryId, node: workRun.node, reason: workRun.waitReason, closed: workRun.closedAt !== null } } : {}), pipelineId, name: graph.name, graphKey: executionKey(graph, defaults), nodes: graph.nodes, gates: graph.gates, agents, targets } };
    }, READ_OPTIONS);
  } catch (error) {
    if (error instanceof PipelineRejection) return { ok: false, reason: error.message };
    throw error;
  }
}
