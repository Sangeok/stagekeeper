import { Prisma } from "@/generated/prisma/client";
import { metricsContext, type MetricsPeriod } from "./metrics-access";
import { durationDistribution, type Distribution } from "./metrics-distribution";
import type { BoardEvidence } from "./pipeline-metrics-evidence";
import type { RunStage } from "./run-evidence";

type ActivityMetrics = {
  timing: { since: string | null; rows: { stage: RunStage; kind: "approval" | "processing"; duration: Distribution }[] };
  interventions: { web: number; session: number; planRevisions: number };
  outcomes: { stage: RunStage; total: number; failed: number; blocked: number; refused: number }[];
  evidence?: BoardEvidence;
};

const evidenceCounts = Prisma.sql`
  , board_changes AS (
    SELECT COUNT(DISTINCT board.id) AS active,
      COUNT(DISTINCT board.id) FILTER (WHERE event."from" <> 'done' AND event."to" = 'done') AS done
    FROM eligible_projects project
    JOIN "BoardItem" board ON board."projectId" = project.id
    JOIN "TransitionEvent" event ON event."boardItemId" = board.id
    CROSS JOIN bounds
    WHERE event.at >= bounds.from_at AND event.at < bounds.until_at AND event.at <= bounds.as_of
  ), board_acceptance AS (
    SELECT COUNT(DISTINCT board.id) FILTER (WHERE failure.at >= bounds.from_at AND failure.at < bounds.until_at) AS failed,
      COUNT(DISTINCT board.id) FILTER (
        WHERE (failure."clearedAt" IS NULL OR failure."clearedAt" > bounds.as_of)
          AND (board."discardedAt" IS NULL OR board."discardedAt" > bounds.as_of)
      ) AS unresolved
    FROM eligible_projects project
    JOIN "BoardItem" board ON board."projectId" = project.id
    JOIN "AcceptanceFailure" failure ON failure."boardItemId" = board.id
    CROSS JOIN bounds
    WHERE failure.at <= bounds.as_of
  )
`;
const evidenceJson = Prisma.sql`
  || (SELECT jsonb_build_object('evidence', jsonb_build_object(
    'activeBoards', board_changes.active, 'doneBoards', board_changes.done,
    'failedAcceptanceBoards', board_acceptance.failed, 'unresolvedAcceptanceBoards', board_acceptance.unresolved
  )) FROM board_changes, board_acceptance)
`;

export async function readPipelineActivityMetricsIn(
  tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: number[], withEvidence: boolean,
) {
  const [result] = await tx.$queryRaw<{ data: ActivityMetrics }[]>`
    WITH ${metricsContext(period, exclusions, "projects")},
    observations AS (
      SELECT observation."itemRunId", observation."workRunId", observation."entryId", observation.stage,
        observation.gate, observation.outcome, observation."startedAt", observation."endedAt"
      FROM eligible_projects project
      JOIN "BoardItem" board ON board."projectId" = project.id
      JOIN "BacklogItem" backlog ON backlog.id = board."backlogItemId" AND backlog."projectId" = project.id
      JOIN "PipelineRun" item ON item."boardItemId" = board.id
      JOIN "PipelineVersion" version ON version.id = item."versionId" AND version."projectId" = project.id
      JOIN "PipelineStageObservation" observation ON observation."itemRunId" = item.id AND observation."workRunId" IS NULL
      UNION ALL
      SELECT observation."itemRunId", observation."workRunId", observation."entryId", observation.stage,
        observation.gate, observation.outcome, observation."startedAt", observation."endedAt"
      FROM eligible_projects project
      JOIN "PipelineWorkRun" work ON work."projectId" = project.id
      JOIN "PipelineVersion" version ON version.id = work."versionId" AND version."projectId" = project.id
      JOIN "PipelineStageObservation" observation ON observation."workRunId" = work.id AND observation."itemRunId" IS NULL
    ), timing_samples AS (
      SELECT stage, CASE WHEN gate THEN 'approval' ELSE 'processing' END AS kind,
        EXTRACT(EPOCH FROM "endedAt" - "startedAt") * 1000 AS elapsed_ms
      FROM observations CROSS JOIN bounds
      WHERE "endedAt" >= bounds.from_at AND "endedAt" < bounds.until_at AND "endedAt" <= bounds.as_of
        AND "endedAt" >= "startedAt"
        AND (gate AND outcome = 'approved' OR NOT gate AND outcome IN ('advanced', 'closed'))
    ), timings AS (
      SELECT stage, kind, ${durationDistribution} AS duration
      FROM timing_samples GROUP BY stage, kind
    ), human_actions AS (
      SELECT COUNT(*) FILTER (WHERE event.channel = 'web') AS web, COUNT(*) FILTER (WHERE event.channel = 'session') AS session
      FROM eligible_projects project
      JOIN "BoardItem" board ON board."projectId" = project.id
      JOIN "TransitionEvent" event ON event."boardItemId" = board.id AND event."actorId" = project."ownerUserId"
      CROSS JOIN bounds
      WHERE event.at >= bounds.from_at AND event.at < bounds.until_at AND event.at <= bounds.as_of
        AND event.actor = 'human' AND event.channel IN ('web', 'session')
        AND (event."from" IS DISTINCT FROM event."to" OR starts_with(event.note, 'gate:')
          OR starts_with(event.note, 'pipeline-started:') OR event.note = 'acceptance-retry')
    ), plans_in_window AS (
      SELECT event.id, board.id AS board_id
      FROM eligible_projects project
      JOIN "BoardItem" board ON board."projectId" = project.id
      JOIN "TransitionEvent" event ON event."boardItemId" = board.id
      CROSS JOIN bounds
      WHERE event.actor = 'agent' AND event.note = 'plan'
        AND event.at >= bounds.from_at AND event.at < bounds.until_at AND event.at <= bounds.as_of
    ), first_plans AS (
      SELECT DISTINCT ON (event."boardItemId") event."boardItemId" AS board_id, event.id
      FROM "TransitionEvent" event
      JOIN (SELECT DISTINCT board_id FROM plans_in_window) boards ON boards.board_id = event."boardItemId"
      CROSS JOIN bounds
      WHERE event.actor = 'agent' AND event.note = 'plan' AND event.at < bounds.until_at AND event.at <= bounds.as_of
      ORDER BY event."boardItemId", event.at, event.id
    ), plan_totals AS (
      SELECT COUNT(*) AS revisions
      FROM plans_in_window plan JOIN first_plans first USING (board_id) WHERE plan.id <> first.id
    ), agents_ended AS (
      SELECT agent.agent, agent.refused,
        COALESCE(item_entry.stage, work_entry.stage) AS observed_stage,
        COALESCE(
          CASE WHEN item_version.id IS NOT NULL AND backlog.id IS NOT NULL AND (agent.key = backlog.key OR agent.key IS NULL) THEN
            CASE WHEN agent."pipelineEntryId" = item."entryId" THEN item.node ELSE agent."pipelineNode" END
          END,
          CASE WHEN work_version.id IS NOT NULL AND agent."workEntryId" = work."entryId" THEN work.node END
        ) AS node,
        terminal.outcome
      FROM eligible_projects project
      JOIN "AgentRun" agent ON agent."projectId" = project.id
      LEFT JOIN "PipelineRun" item ON item.id = agent."pipelineRunId" AND agent."workRunId" IS NULL
      LEFT JOIN "PipelineVersion" item_version ON item_version.id = item."versionId" AND item_version."projectId" = project.id
      LEFT JOIN "BoardItem" board ON board.id = item."boardItemId" AND board."projectId" = project.id
      LEFT JOIN "BacklogItem" backlog ON backlog.id = board."backlogItemId" AND backlog."projectId" = project.id
      LEFT JOIN "PipelineWorkRun" work ON work.id = agent."workRunId" AND work."projectId" = project.id AND agent."pipelineRunId" IS NULL
      LEFT JOIN "PipelineVersion" work_version ON work_version.id = work."versionId" AND work_version."projectId" = project.id
      CROSS JOIN bounds
      LEFT JOIN "PipelineStageObservation" item_entry ON item_entry."itemRunId" = item.id AND item_entry."entryId" = agent."pipelineEntryId"
        AND item_version.id IS NOT NULL AND backlog.id IS NOT NULL AND (agent.key = backlog.key OR agent.key IS NULL)
        AND item_entry."startedAt" <= bounds.as_of
      LEFT JOIN "PipelineStageObservation" work_entry ON work_entry."workRunId" = work.id AND work_entry."entryId" = agent."workEntryId"
        AND work_version.id IS NOT NULL AND work_entry."startedAt" <= bounds.as_of
      LEFT JOIN LATERAL (
        SELECT step.outcome FROM "AgentRunStep" step
        WHERE step."runId" = agent.id AND step.accepted IS DISTINCT FROM FALSE AND step.at BETWEEN agent."openedAt" AND agent."closedAt"
        ORDER BY step.at DESC, step."receiptRevision" DESC NULLS LAST, step.id DESC
        LIMIT 1
      ) terminal ON TRUE
      WHERE agent."closedAt" >= bounds.from_at AND agent."closedAt" < bounds.until_at AND agent."closedAt" <= bounds.as_of
    ), outcomes_by_stage AS (
      SELECT COALESCE(observed_stage,
          NULLIF(pipeline_observation_stage(node), 'other'),
          CASE
            WHEN agent IN ('feature-scout', 'work-discoverer') THEN 'discovery'
            WHEN agent = 'doc-auditor' THEN 'audit'
            WHEN agent = 'work-assigner' THEN 'assignment'
            WHEN agent = 'pm' THEN 'proposal'
            WHEN agent = 'plan-verifier' THEN 'verification'
            WHEN agent = 'impl-verifier' THEN 'implementationCheck'
            WHEN agent = 'qa-verifier' THEN 'qa'
            ELSE 'other'
          END) AS stage,
        COUNT(*) AS total, COUNT(*) FILTER (WHERE outcome = 'failed') AS failed,
        COUNT(*) FILTER (WHERE outcome = 'blocked') AS blocked, COUNT(*) FILTER (WHERE refused > 0) AS refused
      FROM agents_ended
      GROUP BY stage
    )
    ${withEvidence ? evidenceCounts : Prisma.empty}
    SELECT jsonb_build_object(
      'timing', jsonb_build_object(
        'since', (SELECT TO_CHAR(MIN(observations."startedAt"), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          FROM observations CROSS JOIN bounds WHERE observations."startedAt" <= bounds.as_of),
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', stage, 'kind', kind, 'duration', duration)
          ORDER BY stage COLLATE "C", kind COLLATE "C") FROM timings), '[]'::jsonb)
      ),
      'interventions', jsonb_build_object('web', human_actions.web, 'session', human_actions.session, 'planRevisions', plan_totals.revisions),
      'outcomes', COALESCE((SELECT jsonb_agg(TO_JSONB(outcomes_by_stage) ORDER BY stage COLLATE "C") FROM outcomes_by_stage), '[]'::jsonb)
    ) ${withEvidence ? evidenceJson : Prisma.empty} AS data
    FROM human_actions, plan_totals
  `;
  if (!result) throw new Error("Activity metrics unavailable");
  return result.data;
}
