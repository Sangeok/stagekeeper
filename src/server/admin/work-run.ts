import { isGateId, slotAgent } from "@harness/app-core/pipeline/pipeline.mjs";
import type { Prisma } from "@/generated/prisma/client";
import { active, closed, currentWorkAgentIn, latest, runClient, stageOf, waiting, workAgentScope, type RunStatus, type RunView } from "./run-evidence";

type DB = Prisma.TransactionClient;
const fields = {
  id: true, createdAt: true, closedAt: true, entryId: true, node: true, assignedBoardItemId: true, modelOwnerClient: true,
  version: { select: { nodes: true, gates: true } },
} satisfies Prisma.PipelineWorkRunSelect;
type WorkRun = Prisma.PipelineWorkRunGetPayload<{ select: typeof fields }>;

const assignmentWaits = [
  "Two items are open. Waiting for room on the board.",
  "No eligible backlog items. Add Source evidence and a workspace area, or add new work.",
];

async function statusIn(tx: DB, projectId: string, run: WorkRun, capped: boolean, asOf: Date): Promise<RunStatus> {
  if (run.closedAt) return closed;
  if (!run.version.nodes.includes(run.node) && !run.version.gates.includes(run.node)) return waiting("unknown");
  if (isGateId(run.node)) return waiting("gate");
  if (!slotAgent(run.node)) return waiting("unknown");
  const dispatch = await currentWorkAgentIn(tx, workAgentScope(projectId, run.id), run, asOf);
  const outcome = dispatch?.steps[0]?.outcome;
  if (outcome === "handoff") return waiting("handoff");
  if (outcome === "failed" || outcome === "blocked") return waiting("unknown");
  if (!run.assignedBoardItemId && run.node === "assign-work") {
    const blocked = await tx.pipelineWorkRun.findFirst({ where: { id: run.id, projectId, waitReason: { in: assignmentWaits } }, select: { id: true } });
    if (blocked) return waiting("unassigned");
  }
  if (dispatch) return dispatch.closedAt === null ? active : waiting("unknown");
  if (capped && !run.assignedBoardItemId) return waiting("limit");
  return waiting(run.node === "assign-work" && !run.assignedBoardItemId ? "unassigned" : "unknown");
}

export async function readWorkRunsIn(tx: DB, projectId: string, memberRef: string, refs: string[], activity: Map<string, Date>, capped: boolean, asOf: Date) {
  if (!refs.length) return [];
  const runs = await tx.pipelineWorkRun.findMany({
    where: { id: { in: refs }, projectId, project: { ownerUserId: memberRef }, version: { projectId } },
    select: fields,
  });
  const items: RunView[] = [];
  for (const run of runs) {
    items.push({
      kind: "work",
      ref: run.id,
      stage: stageOf(run.node),
      ...(await statusIn(tx, projectId, run, capped, asOf)),
      acceptance: "not_applicable",
      startedAt: run.createdAt,
      enteredAt: null,
      closedAt: run.closedAt,
      lastActivityAt: latest(run.closedAt, activity.get("work/" + run.id)),
      origin: "unknown",
      client: runClient(run.modelOwnerClient),
    });
  }
  return items;
}
