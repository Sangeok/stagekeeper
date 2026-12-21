import type { Prisma } from "@/generated/prisma/client";
import { localOperationsEnabled } from "@/server/operations/api";
import type { MetricsPeriod } from "./metrics-access";
import { operationsIncidentScope, operationsMonitorLagMinutes, operationsMonitorScope } from "./operations-current";
import { operationsBounds, operationsBucketPeriod, operationsCount, operationsErrorBucket, operationsObservedBefore } from "./operations-period";

export async function readDashboardOperationsIn(tx: Prisma.TransactionClient, period: MetricsPeriod) {
  const bounds = operationsBounds(period);
  const { asOf } = bounds;
  const [row] = await tx.$queryRaw<{
    firstAt: Date | null; lastAt: Date | null; requests: bigint; errors: bigint;
    openCount: bigint; through: Date | null; evaluatedAt: Date | null;
  }[]>`
    WITH totals AS (
      SELECT MIN("firstAt") AS "firstAt", MAX("lastAt") AS "lastAt",
        COALESCE(SUM(count) FILTER (WHERE ${operationsBucketPeriod(bounds)}), 0)::bigint AS requests,
        COALESCE(SUM(count) FILTER (WHERE ${operationsBucketPeriod(bounds)} AND ${operationsErrorBucket}), 0)::bigint AS errors
      FROM "OpsBucket" WHERE ${operationsObservedBefore(asOf)}
    ), monitor AS (
      SELECT through, "evaluatedAt" ${operationsMonitorScope(asOf)}
    )
    SELECT totals.*, monitor.through, monitor."evaluatedAt",
      (SELECT COUNT(*) ${operationsIncidentScope(asOf)} AND incident."resolvedAt" IS NULL) AS "openCount"
    FROM totals LEFT JOIN monitor ON TRUE
  `;
  if (!row) throw new Error("Dashboard operations unavailable");
  return {
    source: { enabled: localOperationsEnabled(process.env), firstAt: row.firstAt, lastAt: row.lastAt },
    period: { requests: operationsCount(row.requests), errors: operationsCount(row.errors) },
    current: {
      openCount: operationsCount(row.openCount), evaluatedAt: row.evaluatedAt,
      lagMinutes: operationsMonitorLagMinutes(period.asOf, row.through),
    },
  };
}
