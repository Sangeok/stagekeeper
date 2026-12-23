import type { Prisma } from "@/generated/prisma/client";
import { readAnalyticsMetricsIn, type MetricsPeriod } from "./metrics-access";
import { readUsageActivityIn } from "./usage-analytics-activity";
import { readUsageActivationIn } from "./usage-analytics-activation";
import { readUsageCoverageIn } from "./usage-analytics-web";

async function readUsageAnalyticsIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: readonly number[]) {
  const activity = await readUsageActivityIn(tx, period, exclusions);
  const activation = await readUsageActivationIn(tx, period, exclusions);
  const observation = await readUsageCoverageIn(tx, period, exclusions);
  const data = { population: "retained_accounts" as const, ...activity, ...activation, ...observation };
  const hasActivity = data.daily.some(day =>
    day.signups || day.starts || day.backlog || day.webApprovals || day.sessionApprovals || day.automatic || day.agentRuns);
  const state = hasActivity || data.web.rows.length ? "ready" as const : "empty" as const;
  return { state, data };
}

export function usageAnalyticsIn(tx: Prisma.TransactionClient, body: unknown, permissions: readonly string[], asOf: Date, owner = false) {
  return readAnalyticsMetricsIn(tx, body, permissions, asOf, readUsageAnalyticsIn, owner);
}
