import { dispatcherFor, gateKind, isItemNode, SLOT_FORMAT, slotAgent } from "@harness/app-core/pipeline/pipeline.mjs";
import { Prisma } from "@/generated/prisma/client";

export type RunKind = "item" | "work";
export type RunRef = { kind: RunKind; ref: string };
export type RunStage =
  | "discovery" | "assignment" | "proposal" | "plan" | "verification" | "implementation"
  | "implementationCheck" | "qa" | "acceptance" | "audit" | "other";
export type RunReason =
  | "gate" | "hold" | "handoff" | "acceptance" | "qa" | "implementationCheck" | "limit"
  | "unassigned" | "unknown" | "none";
export type RunStatus = { state: "active" | "waiting" | "held" | "closed" | "completed"; reason: RunReason };
export type RunAcceptance = "confirmed" | "failed" | "unknown" | "not_applicable";
export type RunOrigin = "web" | "session" | "automatic" | "unknown";
export type RunView = RunStatus & {
  kind: RunKind;
  ref: string;
  stage: RunStage;
  acceptance: RunAcceptance;
  startedAt: Date;
  enteredAt: Date | null;
  closedAt: Date | null;
  lastActivityAt: Date | null;
  origin: RunOrigin;
  client: "claude" | "codex" | "unknown";
};

export function stageOf(node: string): RunStage {
  const stage = gateKind(node) ?? node;
  switch (stage) {
    case "assign-work": return "assignment";
    case "propose": return "proposal";
    case "plan": return "plan";
    case "verify": return "verification";
    case "implement": return "implementation";
    case "impl-verify": return "implementationCheck";
    case "qa": return "qa";
    case "accept": return "acceptance";
  }
  switch (slotAgent(stage)) {
    case "feature-scout":
    case "work-discoverer":
      return "discovery";
    case "doc-auditor":
      return "audit";
    default:
      return "other";
  }
}

export function runClient(value: string | null): RunView["client"] {
  return value === "claude" || value === "codex" ? value : "unknown";
}

export const waiting = (reason: RunReason): RunStatus => ({ state: "waiting", reason });
export const active: RunStatus = { state: "active", reason: "none" };
export const closed: RunStatus = { state: "closed", reason: "none" };
export const latest = (...dates: (Date | null | undefined)[]) =>
  dates.reduce<Date | null>((at, date) => date && (!at || date > at) ? date : at, null);

const acceptedStep = { OR: [{ accepted: true }, { accepted: null }] } satisfies Prisma.AgentRunStepWhereInput;
const stepOrder: Prisma.AgentRunStepOrderByWithRelationInput[] = [
  { at: "desc" }, { receiptRevision: { sort: "desc", nulls: "last" } }, { id: "desc" },
];

export async function agentActivityIn(tx: Prisma.TransactionClient, projectId: string, refs: RunRef[], asOf: Date) {
  const values = Prisma.join(refs.map(({ kind, ref }) => Prisma.sql`(${kind}, ${ref})`));
  const rows = await tx.$queryRaw<(RunRef & { at: Date })[]>`
    WITH page(kind, ref) AS (VALUES ${values}), runs AS (
      SELECT page.kind, item.id AS ref, item."createdAt" AS started, item."closedAt" AS closed, backlog.key
      FROM page
      JOIN "PipelineRun" item ON page.kind = 'item' AND item.id = page.ref
      JOIN "BoardItem" board ON board.id = item."boardItemId" AND board."projectId" = ${projectId}
      JOIN "BacklogItem" backlog ON backlog.id = board."backlogItemId" AND backlog."projectId" = ${projectId}
      UNION ALL
      SELECT page.kind, work.id, work."createdAt", work."closedAt", NULL
      FROM page
      JOIN "PipelineWorkRun" work ON page.kind = 'work' AND work.id = page.ref AND work."projectId" = ${projectId}
    )
    SELECT runs.kind, runs.ref,
      GREATEST(MAX(agent."openedAt"), MAX(agent."closedAt") FILTER (WHERE agent."closedAt" <= LEAST(runs.closed, ${asOf})), MAX(step.at)) AS at
    FROM runs
    JOIN "AgentRun" agent ON agent."projectId" = ${projectId}
      AND agent."openedAt" BETWEEN runs.started AND LEAST(runs.closed, ${asOf})
      AND ((runs.kind = 'item' AND agent."pipelineRunId" = runs.ref AND agent."workRunId" IS NULL AND (agent.key = runs.key OR agent.key IS NULL))
        OR (runs.kind = 'work' AND agent."workRunId" = runs.ref AND agent."pipelineRunId" IS NULL AND agent.key IS NULL))
    LEFT JOIN "AgentRunStep" step ON step."runId" = agent.id AND step.accepted IS DISTINCT FROM FALSE
      AND step.at BETWEEN agent."openedAt" AND LEAST(runs.closed, ${asOf})
    GROUP BY runs.kind, runs.ref, runs.closed
  `;
  return new Map(rows.map(row => [row.kind + "/" + row.ref, row.at]));
}

export function itemAgentScope(projectId: string, runId: string, key: string): Prisma.AgentRunWhereInput {
  return { projectId, pipelineRunId: runId, workRunId: null, OR: [{ key }, { key: null }] };
}

export function workAgentScope(projectId: string, runId: string): Prisma.AgentRunWhereInput {
  return { projectId, workRunId: runId, pipelineRunId: null, key: null };
}

export async function currentItemAgentIn(
  tx: Prisma.TransactionClient,
  scope: Prisma.AgentRunWhereInput,
  run: { entryId: string | null; enteredAt: Date; node: string; format: string | null },
  key: string,
  itemAgent: string,
  asOf: Date,
) {
  const agent = dispatcherFor(run.node, itemAgent);
  if (!agent) return null;
  return tx.agentRun.findFirst({
    where: {
      ...scope,
      agent,
      key: isItemNode(run.node) ? key : null,
      closedAt: null,
      openedAt: { gte: run.enteredAt, lte: asOf },
      ...(run.format === SLOT_FORMAT ? { pipelineEntryId: run.entryId } : { pipelineNode: run.node }),
    },
    orderBy: [{ openedAt: "desc" }, { id: "asc" }],
    select: {
      steps: {
        where: { ...acceptedStep, at: { gte: run.enteredAt, lte: asOf } },
        orderBy: stepOrder,
        take: 1,
        select: { at: true, outcome: true },
      },
    },
  });
}

export function currentWorkAgentIn(
  tx: Prisma.TransactionClient,
  scope: Prisma.AgentRunWhereInput,
  run: { node: string; entryId: string; createdAt: Date },
  asOf: Date,
) {
  return tx.agentRun.findFirst({
    where: {
      ...scope,
      workEntryId: run.entryId,
      agent: slotAgent(run.node) ?? "",
      openedAt: { gte: run.createdAt, lte: asOf },
    },
    orderBy: [{ openedAt: "desc" }, { id: "asc" }],
    select: {
      closedAt: true,
      steps: {
        where: { accepted: true, at: { gte: run.createdAt, lte: asOf } },
        orderBy: stepOrder,
        take: 1,
        select: { outcome: true },
      },
    },
  });
}
