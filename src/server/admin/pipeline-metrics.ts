import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { allowIsolatedMetricsIn, excludedMetricsGitHubIds, metricsDateRangeSchema, metricsPeriod, metricsPermission, metricsTimezone } from "./metrics-access";
import { readPipelineActivityMetricsIn } from "./pipeline-metrics-activity";
import { readPipelineAttemptMetricsIn } from "./pipeline-metrics-attempts";
import { checkedPipelineEvidence } from "./pipeline-metrics-evidence";
import { readPipelineRunMetricsIn } from "./pipeline-metrics-runs";

const inputSchema = metricsDateRangeSchema.extend({
  withDiagnostics: z.literal(true).optional(),
  withEvidence: z.literal(true).optional(),
}).refine(input => !input.withEvidence || input.withDiagnostics);

export async function pipelineMetricsIn(tx: Prisma.TransactionClient, body: unknown, permissions: readonly string[], asOf: Date, owner = false) {
  if (!metricsPermission(permissions, "pipelines.metrics")) return { status: 403 };
  const input = inputSchema.safeParse(body);
  if (!input.success) return { status: 400 };
  const { withDiagnostics = false, withEvidence = false, ...range } = input.data;
  const period = metricsPeriod(range, asOf);
  if (!period) return { status: 400 };
  const base = { version: 1, asOf, from: period.from, until: period.until, timezone: metricsTimezone };
  if (!await allowIsolatedMetricsIn(tx, undefined, owner)) return { status: 200, data: { ...base, state: "withheld", data: null } };
  const exclusions = excludedMetricsGitHubIds(process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS);
  const { evidence: runEvidence, ...runs } = await readPipelineRunMetricsIn(tx, period, exclusions, withEvidence);
  const managed = await readPipelineAttemptMetricsIn(tx, period, exclusions, withDiagnostics, withEvidence);
  const { evidence: boardEvidence, ...activity } = await readPipelineActivityMetricsIn(tx, period, exclusions, withEvidence);
  const breakdown = [...managed.breakdown, ...runs.breakdown];
  const evidence = withEvidence ? checkedPipelineEvidence(
    { ...runEvidence, ...boardEvidence, models: managed.models },
    { ...runs, interventions: activity.interventions, breakdown: managed.breakdown },
  ) : undefined;
  const hasActivity = Object.values(runs.started).some(count => count > 0) || runs.ended.total > 0
    || breakdown.length > 0 || Object.values(activity.interventions).some(count => count > 0)
    || activity.outcomes.length > 0 || activity.timing.rows.length > 0
    || (evidence !== undefined && (evidence.activeBoards > 0 || evidence.failedAcceptanceBoards > 0));
  const diagnostics = withDiagnostics ? { issues: managed.issues } : {};
  return {
    status: 200,
    data: { ...base, state: hasActivity ? "ready" : "empty", data: {
      ...runs, ...activity, attempts: managed.attempts, breakdown, ...diagnostics, ...(evidence ? { evidence } : {}),
    } },
  };
}
