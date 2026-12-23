import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { readDashboardBillingIn } from "./billing-metrics";
import { readDashboardAnalyticsIn } from "./dashboard-analytics";
import { readDashboardOperationsIn } from "./dashboard-operations";
import { dashboardPeriod } from "./dashboard-period";
import { readDashboardPipelinesIn } from "./dashboard-pipelines";
import { allowFixedSyntheticMetricsIn, excludedMetricsGitHubIds, metricsPermission, metricsTimezone, type MetricsPeriod } from "./metrics-access";

const count = z.int().nonnegative();
const day = z.iso.date();
const analyticsCounts = z.strictObject({ signups: count, registered: count });
const activation = z.strictObject({ eligible: count, activated: count, observing: count, rate: z.number().min(0).max(1).nullable() });
const analyticsPeriod = analyticsCounts.extend({ connected: count, registeredAccounts: count, activation }).refine(value => {
  const { eligible, activated, observing, rate } = value.activation;
  return value.signups === eligible + observing && value.connected <= eligible && value.registeredAccounts <= eligible
    && activated <= eligible && (eligible === 0 ? rate === null : rate !== null && Math.abs(rate - activated / eligible) <= 1e-9);
});
const analyticsSchema = z.strictObject({
  population: z.literal("retained_accounts"), period: analyticsPeriod, previous: analyticsPeriod.nullable(),
  current: z.strictObject({ accounts: count, free: count, pro: count, max: count, deviceAccounts: count, projects: count })
    .refine(value => value.accounts === value.free + value.pro + value.max && value.deviceAccounts <= value.accounts),
  active: z.strictObject({ through: day, dau: count }),
  daily: z.array(analyticsCounts.extend({ day })),
});
const pipelineCounts = z.strictObject({ started: count, ended: count, completed: count });
const pipelinePeriod = pipelineCounts.extend({ eligible: count, confirmed: count }).refine(value =>
  value.confirmed <= value.eligible && value.eligible <= value.completed && value.completed <= value.ended);
const pipelineSchema = z.strictObject({
  period: pipelinePeriod, previous: pipelinePeriod.nullable(), current: z.strictObject({ gate: count, held: count }),
  daily: z.array(pipelineCounts.extend({ day })).refine(rows => rows.every(row => row.completed <= row.ended)),
});
const operationsSchema = z.strictObject({
  source: z.strictObject({ enabled: z.boolean(), firstAt: z.date().nullable(), lastAt: z.date().nullable() }),
  period: z.strictObject({ requests: count, errors: count }).refine(value => value.errors <= value.requests),
  current: z.strictObject({ openCount: count, evaluatedAt: z.date().nullable(), lagMinutes: count.nullable() })
    .refine(value => (value.evaluatedAt === null) === (value.lagMinutes === null)),
});

function checkDaily<T extends { day: string }>(period: MetricsPeriod, rows: T[], sumMatches: (rows: T[]) => boolean) {
  const start = Date.parse(period.from);
  const dayMs = 86_400_000;
  if (rows.length !== (Date.parse(period.until) - start) / dayMs
    || rows.some((row, index) => Date.parse(row.day) !== start + index * dayMs) || !sumMatches(rows)) {
    throw new Error("Dashboard daily totals inconsistent");
  }
}

export async function dashboardMetricsIn(tx: Prisma.TransactionClient, body: unknown, permissions: readonly string[], asOf: Date, owner = false) {
  if (!metricsPermission(permissions, "analytics.read")) return { status: 403 };
  const input = dashboardPeriod(body, asOf);
  if (!input) return { status: 400 };
  const { period, previous, compare, comparison } = input;
  const base = { version: 1, timezone: metricsTimezone, asOf, from: period.from, until: period.until, compare, comparison };
  if (!await allowFixedSyntheticMetricsIn(tx, owner)) return { status: 200, data: { ...base, state: "withheld", data: null } };
  const exclusions = excludedMetricsGitHubIds(process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS);
  const analytics = analyticsSchema.parse(await readDashboardAnalyticsIn(tx, period, previous, exclusions));
  checkDaily(period, analytics.daily, rows =>
    analytics.period.signups === rows.reduce((sum, row) => sum + row.signups, 0)
    && analytics.period.registered === rows.reduce((sum, row) => sum + row.registered, 0));
  const pipelines = metricsPermission(permissions, "pipelines.metrics")
    ? pipelineSchema.parse(await readDashboardPipelinesIn(tx, period, previous, exclusions)) : undefined;
  if (pipelines) {
    checkDaily(period, pipelines.daily, rows =>
      pipelines.period.started === rows.reduce((sum, row) => sum + row.started, 0)
      && pipelines.period.ended === rows.reduce((sum, row) => sum + row.ended, 0)
      && pipelines.period.completed === rows.reduce((sum, row) => sum + row.completed, 0));
  }
  const billing = metricsPermission(permissions, "billing.metrics") ? await readDashboardBillingIn(tx, period, exclusions) : undefined;
  const operations = metricsPermission(permissions, "operations.read")
    ? operationsSchema.parse(await readDashboardOperationsIn(tx, period)) : undefined;
  const active = analytics.period.signups || analytics.period.registered || pipelines?.period.started || pipelines?.period.ended
    || billing?.state === "ready" || operations?.period.requests;
  const data = { analytics, ...(pipelines && { pipelines }), ...(billing && { billing }), ...(operations && { operations }) };
  return { status: 200, data: { ...base, state: active ? "ready" : "empty", data } };
}
