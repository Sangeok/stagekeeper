import { Prisma } from "@/generated/prisma/client";
import { metricsContext, type MetricsPeriod } from "./metrics-access";
import {
  pipelineCurrentItemCounts, pipelineDailyCtes, pipelineDailyJson, pipelineEndedCounts, pipelineEndedFacts,
  pipelineOpenWorkGate, pipelineRunItems, pipelineWorkScope,
} from "./pipeline-metrics-runs";

type PipelinePeriod = { started: number; ended: number; completed: number; eligible: number; confirmed: number };
type PipelineDetails = {
  current: { gate: number; held: number };
  daily: { day: string; started: number; ended: number; completed: number }[];
};

const detailsCtes = Prisma.sql`
  , ${pipelineDailyCtes}, work_gate AS (
    SELECT COUNT(*) AS gated ${pipelineWorkScope}
    WHERE work."createdAt" <= bounds.as_of AND ${pipelineOpenWorkGate}
  ), item_current AS (
    SELECT ${pipelineCurrentItemCounts} FROM items
  ), details AS (
    SELECT jsonb_build_object('current', jsonb_build_object('gate', work_gate.gated + item_current.gated,
      'held', item_current.held), 'daily', ${pipelineDailyJson}) AS data
    FROM item_current CROSS JOIN work_gate
  )
`;

async function readDashboardRunPeriodIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: number[], withDetails: boolean) {
  const [row] = await tx.$queryRaw<{ period: PipelinePeriod; details: PipelineDetails | null }[]>`
    WITH ${metricsContext(period, exclusions, withDetails ? "projects" : undefined)}, items AS (${pipelineRunItems(withDetails)}),
    ended_items AS (
      SELECT item."closedAt", ${pipelineEndedFacts(period.asOf)} FROM items item WHERE item.ended
    ), ended_counts AS (
      SELECT ${pipelineEndedCounts} FROM ended_items
    ) ${withDetails ? detailsCtes : Prisma.empty}
    SELECT jsonb_build_object('started', (SELECT COUNT(*) FROM items WHERE started), 'ended', ended_counts.total,
      'completed', ended_counts.completed, 'eligible', ended_counts.eligible, 'confirmed', ended_counts.confirmed) AS period,
      ${withDetails ? Prisma.sql`(SELECT data FROM details)` : Prisma.sql`NULL`} AS details
    FROM ended_counts
  `;
  if (!row) throw new Error("Dashboard pipelines unavailable");
  return row;
}

export async function readDashboardPipelinesIn(tx: Prisma.TransactionClient, period: MetricsPeriod, previous: MetricsPeriod | null, exclusions: number[]) {
  const current = await readDashboardRunPeriodIn(tx, period, exclusions, true);
  if (!current.details) throw new Error("Dashboard pipelines details unavailable");
  const prior = previous ? (await readDashboardRunPeriodIn(tx, previous, exclusions, false)).period : null;
  return { period: current.period, previous: prior, ...current.details };
}
