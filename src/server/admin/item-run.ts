import { isGateId, SLOT_FORMAT } from "@harness/app-core/pipeline/pipeline.mjs";
import { Prisma } from "@/generated/prisma/client";
import { handoffIsLive, implVerifyEntryHasIssue, qaEntryHasIssue } from "@/server/pipeline/api";
import { acceptanceAtSql, automaticAssignmentSql, completionAtSql } from "./item-run-evidence";
import {
  active, closed, currentItemAgentIn, itemAgentScope, latest, runClient, stageOf, waiting,
  type RunAcceptance, type RunStatus, type RunView,
} from "./run-evidence";

type DB = Prisma.TransactionClient;
type ItemRun = {
  id: string;
  node: string;
  entryId: string | null;
  createdAt: Date;
  enteredAt: Date;
  closedAt: Date | null;
  modelOwnerClient: string | null;
  boardItemId: string;
  key: string;
  agent: string;
  boardStatus: string;
  boardUpdatedAt: Date;
  format: string | null;
  currentEntry: boolean;
  hasAcceptance: boolean;
  completedAt: Date | null;
  acceptedAt: Date | null;
  acceptanceFailedAt: Date | null;
  webStart: boolean;
  automatic: boolean;
};

async function itemEvidenceIn(tx: DB, projectId: string, memberRef: string, refs: string[], asOf: Date) {
  return tx.$queryRaw<ItemRun[]>`
    WITH page AS (
      SELECT item.id, item.node, item."entryId", item."createdAt", item."enteredAt", item."closedAt", item."modelOwnerClient",
        board.id AS "boardItemId", project.id AS "projectId", backlog.key, board.agent, board.status AS "boardStatus", board."updatedAt" AS "boardUpdatedAt",
        version.format, 'accept' = ANY(version.nodes) AS "hasAcceptance",
        COALESCE(item."closedAt" IS NULL AND board."currentRunId" = item.id AND board."discardedAt" IS NULL
          AND item."enteredAt" <= ${asOf}
          AND (version.format IS NULL OR (version.format = ${SLOT_FORMAT} AND item."entryId" IS NOT NULL))
          AND (item.node = ANY(version.nodes) OR item.node = ANY(version.gates)), FALSE) AS "currentEntry",
        COALESCE(item."startedBy" = ${memberRef}, FALSE) AS "startedByOwner",
        source.id IS NOT NULL AS automatic
      FROM "PipelineRun" item
      JOIN "BoardItem" board ON board.id = item."boardItemId" AND board."projectId" = ${projectId}
      JOIN "Project" project ON project.id = board."projectId" AND project."ownerUserId" = ${memberRef}
      JOIN "BacklogItem" backlog ON backlog.id = board."backlogItemId" AND backlog."projectId" = project.id
      JOIN "PipelineVersion" version ON version.id = item."versionId" AND version."projectId" = project.id
      ${automaticAssignmentSql}
      WHERE item.id IN (${Prisma.join(refs)})
    )
    SELECT item.id, item.node, item."entryId", item."createdAt", item."enteredAt", item."closedAt", item."modelOwnerClient",
      item."boardItemId", item.key, item.agent, item."boardStatus", item."boardUpdatedAt",
      item.format, item."hasAcceptance", item."currentEntry", item.automatic,
      (${completionAtSql(asOf)}) AS "completedAt",
      (${acceptanceAtSql(asOf, Prisma.sql`mode.current_acceptance`)}) AS "acceptedAt",
      (SELECT MAX(failure.at) FROM "AcceptanceFailure" failure
        WHERE item."hasAcceptance" AND mode.current_acceptance AND failure."boardItemId" = item."boardItemId"
          AND failure."clearedAt" IS NULL AND failure.at BETWEEN item."enteredAt" AND ${asOf}) AS "acceptanceFailedAt",
      (item."startedByOwner" OR EXISTS (SELECT 1 FROM "TransitionEvent" event
        WHERE event."boardItemId" = item."boardItemId" AND event.actor = 'human' AND event."actorId" = ${memberRef}
          AND event.channel = 'web' AND starts_with(event.note, 'pipeline-started:' || item.id || ':')
          AND event.at BETWEEN item."createdAt" AND LEAST(item."closedAt", ${asOf}))) AS "webStart"
    FROM page item
    CROSS JOIN LATERAL (SELECT item."currentEntry" AND item.node = 'accept' AS current_acceptance) mode
  `;
}

async function currentStatusIn(tx: DB, projectId: string, run: ItemRun, acceptance: RunAcceptance, capped: boolean, asOf: Date): Promise<RunStatus> {
  const { boardItemId, boardStatus, agent, boardUpdatedAt, key } = run;
  if (boardStatus === "on_hold") return { state: "held", reason: "hold" };
  if (isGateId(run.node)) return waiting("gate");
  if (run.node === "accept") return waiting(acceptance === "confirmed" ? "unknown" : "acceptance");
  const dispatch = await currentItemAgentIn(tx, itemAgentScope(projectId, run.id, key), run, key, agent, asOf);
  if (dispatch) {
    const step = dispatch.steps[0];
    return step?.outcome === "handoff" && handoffIsLive(step.at, boardUpdatedAt) ? waiting("handoff") : active;
  }
  const scope = { key, enteredAt: run.enteredAt, asOf };
  if (run.entryId && run.node === "impl-verify" && await implVerifyEntryHasIssue(tx, projectId, boardItemId, agent, run.id, run.entryId, scope))
    return waiting("implementationCheck");
  if (run.entryId && run.node === "qa" && await qaEntryHasIssue(tx, projectId, boardItemId, agent, run.id, run.entryId, scope))
    return waiting("qa");
  return waiting(capped && run.format === SLOT_FORMAT && stageOf(run.node) !== "other" ? "limit" : "unknown");
}

async function presentItemIn(tx: DB, projectId: string, run: ItemRun, activity: Date | null, capped: boolean, asOf: Date): Promise<RunView> {
  const acceptance = run.acceptanceFailedAt ? "failed" : run.acceptedAt ? "confirmed"
    : run.hasAcceptance ? "unknown" : "not_applicable";
  let status: RunStatus;
  if (run.closedAt) status = run.completedAt ? { state: "completed", reason: "none" } : closed;
  else status = run.currentEntry ? await currentStatusIn(tx, projectId, run, acceptance, capped, asOf) : waiting("unknown");
  const enteredAt = run.currentEntry ? run.enteredAt : null;
  return {
    kind: "item",
    ref: run.id,
    stage: stageOf(run.node),
    ...status,
    acceptance,
    startedAt: run.createdAt,
    enteredAt,
    closedAt: run.closedAt,
    lastActivityAt: latest(enteredAt, run.closedAt, activity, run.completedAt, run.acceptedAt, run.acceptanceFailedAt),
    origin: run.webStart ? "web" : run.automatic ? "automatic" : "unknown",
    client: runClient(run.modelOwnerClient),
  };
}

export async function readItemRunsIn(tx: DB, projectId: string, memberRef: string, refs: string[], activity: Map<string, Date>, capped: boolean, asOf: Date) {
  if (!refs.length) return [];
  const runs = await itemEvidenceIn(tx, projectId, memberRef, refs, asOf);
  const items: RunView[] = [];
  for (const run of runs) {
    items.push(await presentItemIn(tx, projectId, run, activity.get("item/" + run.id) ?? null, capped, asOf));
  }
  return items;
}
