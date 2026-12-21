import { SLOT_FORMAT } from "@harness/app-core/pipeline/pipeline.mjs";
import { Prisma } from "@/generated/prisma/client";
import { acceptanceAtSql, completionAtSql } from "./item-run-evidence";
import { metricsCalendarDays, metricsContext, metricsDay, metricsItemScope, type MetricsPeriod } from "./metrics-access";
import { durationDistribution, type Breakdown, type Distribution } from "./metrics-distribution";
import type { RunEvidence } from "./pipeline-metrics-evidence";

type RunMetrics = {
  started: { work: number; item: number; agent: number };
  current: { work: number; item: number; gate: number; held: number };
  ended: { total: number; completed: number; eligible: number; confirmed: number };
  duration: Distribution;
  daily: { day: string; started: number; ended: number; completed: number }[];
  breakdown: Breakdown[];
  evidence?: RunEvidence;
};

const itemEvidenceColumns = Prisma.sql`
  , board."currentRunId", board."discardedAt", project."ownerUserId"
`;
const currentEvidence = Prisma.sql`
  , COUNT(*) FILTER (WHERE current_entry AND NOT gated AND NOT held) AS item_progress,
    COUNT(*) FILTER (WHERE opened AND current_entry IS NOT TRUE) AS item_unknown
`;
const discardedEvidence = Prisma.sql`
  , item."currentRunId" = item.id
    AND item."discardedAt" BETWEEN GREATEST(item."createdAt", item."enteredAt") AND item."closedAt"
    AND NOT EXISTS (
      SELECT 1 FROM "PipelineRun" other
      WHERE other."boardItemId" = item."boardItemId" AND other.id <> item.id
        AND other."createdAt" BETWEEN item."createdAt" AND bounds.as_of
    )
    AND EXISTS (
      SELECT 1 FROM "TransitionEvent" event
      WHERE event."boardItemId" = item."boardItemId" AND event."actorId" = item."ownerUserId"
        AND event.actor = 'human' AND event.channel = 'web' AND event.note = 'discard' AND event."to" IS NULL
        AND event.at BETWEEN GREATEST(item."createdAt", item."enteredAt") AND item."closedAt"
    ) AS owner_discarded
`;
const evidenceJson = Prisma.sql`
  || jsonb_build_object('evidence', jsonb_build_object(
    'discarded', ended_counts.discarded, 'itemGate', item_counts.gated,
    'itemProgress', item_counts.item_progress, 'itemUnknown', item_counts.item_unknown
  ))
`;

const itemStarted = Prisma.sql`item."createdAt" >= bounds.from_at AND item."createdAt" < bounds.until_at`;
const itemEnded = Prisma.sql`item."closedAt" >= bounds.from_at AND item."closedAt" < bounds.until_at AND item."closedAt" <= bounds.as_of`;
const currentItem = Prisma.sql`
  , item."closedAt" IS NULL AS opened,
    item."closedAt" IS NULL AND board."currentRunId" = item.id AND board."discardedAt" IS NULL
      AND item."enteredAt" <= bounds.as_of
      AND (version.format IS NULL OR (version.format = ${SLOT_FORMAT} AND item."entryId" IS NOT NULL))
      AND (item.node = ANY(version.nodes) OR item.node = ANY(version.gates)) AS current_entry,
    board.status = 'on_hold' AS held,
    starts_with(item.node, 'before-') AS gated
`;

export function pipelineRunItems(withCurrent: boolean, extra = Prisma.empty) {
  return Prisma.sql`
    SELECT item.id, item."createdAt", item."closedAt", item."enteredAt", item."entryId", item."boardItemId",
      project.id AS "projectId", backlog.key, version.format, 'accept' = ANY(version.nodes) AS "hasAcceptance",
      ${itemStarted} AS started, ${itemEnded} AS ended
      ${withCurrent ? currentItem : Prisma.empty} ${extra}
    ${metricsItemScope}
    CROSS JOIN bounds
    WHERE item."createdAt" <= bounds.as_of AND (
      ${itemStarted} OR ${itemEnded} ${withCurrent ? Prisma.sql`OR item."closedAt" IS NULL` : Prisma.empty}
    )
  `;
}

export const pipelineWorkScope = Prisma.sql`
  FROM eligible_projects project
  JOIN "PipelineWorkRun" work ON work."projectId" = project.id
  JOIN "PipelineVersion" version ON version.id = work."versionId" AND version."projectId" = project.id
  CROSS JOIN bounds
`;

export const pipelineOpenWorkGate = Prisma.sql`
  work."closedAt" IS NULL AND starts_with(work.node, 'before-') AND work.node = ANY(version.gates)
`;

export const pipelineCurrentItemCounts = Prisma.sql`
  COUNT(*) FILTER (WHERE current_entry AND held) AS held,
  COUNT(*) FILTER (WHERE current_entry AND gated AND NOT held) AS gated
`;

export function pipelineEndedFacts(asOf: Date) {
  return Prisma.sql`
    (${completionAtSql(asOf)}) IS NOT NULL AS completed,
    item."hasAcceptance" AS eligible,
    (${acceptanceAtSql(asOf)}) IS NOT NULL AS confirmed
  `;
}

export const pipelineEndedCounts = Prisma.sql`
  COUNT(*) AS total, COUNT(*) FILTER (WHERE completed) AS completed,
  COUNT(*) FILTER (WHERE completed AND eligible) AS eligible,
  COUNT(*) FILTER (WHERE completed AND eligible AND confirmed) AS confirmed
`;

export const pipelineDailyCtes = Prisma.sql`
  item_start_days AS (
    SELECT ${metricsDay(Prisma.sql`item."createdAt"`)} AS day, COUNT(*) AS started
    FROM items item WHERE item.started GROUP BY day
  ), item_end_days AS (
    SELECT ${metricsDay(Prisma.sql`"closedAt"`)} AS day, COUNT(*) AS ended, COUNT(*) FILTER (WHERE completed) AS completed
    FROM ended_items GROUP BY day
  ), days AS (${metricsCalendarDays})
`;

export const pipelineDailyJson = Prisma.sql`(
  SELECT jsonb_agg(jsonb_build_object(
    'day', TO_CHAR(days.day, 'YYYY-MM-DD'), 'started', COALESCE(starts.started, 0),
    'ended', COALESCE(ends.ended, 0), 'completed', COALESCE(ends.completed, 0)
  ) ORDER BY days.day) FROM days
    LEFT JOIN item_start_days starts USING (day) LEFT JOIN item_end_days ends USING (day)
)`;

export async function readPipelineRunMetricsIn(
  tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: number[], withEvidence: boolean,
) {
  const [result] = await tx.$queryRaw<{ data: RunMetrics }[]>`
    WITH ${metricsContext(period, exclusions, "projects")},
    items AS (${pipelineRunItems(true, Prisma.sql`, item."templateReleaseId" ${withEvidence ? itemEvidenceColumns : Prisma.empty}`)}), work_counts AS (
      SELECT COUNT(*) FILTER (WHERE work."createdAt" >= bounds.from_at AND work."createdAt" < bounds.until_at) AS started,
        COUNT(*) FILTER (WHERE work."closedAt" IS NULL) AS opened,
        COUNT(*) FILTER (WHERE ${pipelineOpenWorkGate}) AS gated
      ${pipelineWorkScope}
      WHERE work."createdAt" <= bounds.as_of AND (work."createdAt" >= bounds.from_at OR work."closedAt" IS NULL)
    ), item_counts AS (
      SELECT COUNT(*) FILTER (WHERE started) AS started,
        COUNT(*) FILTER (WHERE opened) AS opened,
        ${pipelineCurrentItemCounts}
        ${withEvidence ? currentEvidence : Prisma.empty}
      FROM items
    ), ended_items AS (
      SELECT item."closedAt",
        ${pipelineEndedFacts(period.asOf)},
        CASE WHEN item."closedAt" >= item."createdAt" THEN EXTRACT(EPOCH FROM item."closedAt" - item."createdAt") * 1000 END AS elapsed_ms,
        CASE WHEN release."sealedAt" <= bounds.as_of
          THEN LEFT(ENCODE(SHA256(CONVERT_TO('stagekeeper-template:' || release.id, 'UTF8')), 'hex'), 12) ELSE 'unknown' END AS template
        ${withEvidence ? discardedEvidence : Prisma.empty}
      FROM items item
      CROSS JOIN bounds
      LEFT JOIN "TemplateRelease" release ON release.id = item."templateReleaseId"
      WHERE item.ended
    ), ended_counts AS (
      SELECT ${pipelineEndedCounts},
        ${durationDistribution} AS duration
        ${withEvidence ? Prisma.sql`, COUNT(*) FILTER (WHERE owner_discarded AND NOT completed) AS discarded` : Prisma.empty}
      FROM ended_items
    ), agent_counts AS (
      SELECT COUNT(*) AS started
      FROM eligible_projects project JOIN "AgentRun" agent ON agent."projectId" = project.id
      CROSS JOIN bounds WHERE agent."openedAt" >= bounds.from_at AND agent."openedAt" < bounds.until_at AND agent."openedAt" <= bounds.as_of
    ), ${pipelineDailyCtes}, templates AS (
      SELECT template AS label, COUNT(*) AS total, COUNT(*) FILTER (WHERE completed) AS success,
        COUNT(*) FILTER (WHERE NOT completed) AS unknown, ${durationDistribution} AS duration
      FROM ended_items GROUP BY template
    )
    SELECT jsonb_build_object(
      'started', jsonb_build_object('work', work_counts.started, 'item', item_counts.started, 'agent', agent_counts.started),
      'current', jsonb_build_object('work', work_counts.opened, 'item', item_counts.opened, 'gate', work_counts.gated + item_counts.gated, 'held', item_counts.held),
      'ended', jsonb_build_object('total', ended_counts.total, 'completed', ended_counts.completed, 'eligible', ended_counts.eligible, 'confirmed', ended_counts.confirmed),
      'duration', ended_counts.duration,
      'daily', ${pipelineDailyJson},
      'breakdown', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'dimension', 'template', 'label', label, 'total', total, 'success', success, 'failed', 0, 'unknown', unknown, 'duration', duration
      ) ORDER BY label) FROM templates), '[]'::jsonb)
    ) ${withEvidence ? evidenceJson : Prisma.empty} AS data
    FROM work_counts, item_counts, ended_counts, agent_counts
  `;
  if (!result) throw new Error("Run metrics unavailable");
  return result.data;
}
