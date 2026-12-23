import type { Prisma } from "@/generated/prisma/client";
import { localOperationsEnabled } from "@/server/operations/api";
import { allowFixedSyntheticMetricsIn, metricsPermission, metricsPeriod, metricsTimezone } from "./metrics-access";
import { readOperationsDatabaseIn, readOperationsIncidentsIn, readOperationsMonitorIn, readOperationsTemplatesIn } from "./operations-current";
import { readOperationsPeriodIn } from "./operations-period";

export async function operationsMetricsIn(tx: Prisma.TransactionClient, body: unknown, permissions: readonly string[], asOf: Date, owner = false) {
  if (!metricsPermission(permissions, "operations.read")) return { status: 403 };
  const period = metricsPeriod(body, asOf);
  if (!period) return { status: 400 };
  const envelope = { version: 1, timezone: metricsTimezone, from: period.from, until: period.until, asOf };
  if (!await allowFixedSyntheticMetricsIn(tx, owner)) {
    return { status: 200, data: { ...envelope, state: "withheld" as const, data: null } };
  }

  const visibility = await readOperationsPeriodIn(tx, period);
  const [times] = await tx.$queryRaw<{ firstAt: Date | null; lastAt: Date | null }[]>`
    SELECT MIN("firstAt") AS "firstAt", MAX("lastAt") AS "lastAt" FROM "OpsBucket" WHERE "lastAt" <= ${asOf}::timestamp
  `;
  const database = await readOperationsDatabaseIn(tx);
  const templates = await readOperationsTemplatesIn(tx, asOf);
  const monitor = await readOperationsMonitorIn(tx, period);
  const incidents = await readOperationsIncidentsIn(tx, period);
  const source = { enabled: localOperationsEnabled(process.env), firstAt: times.firstAt, lastAt: times.lastAt };
  const state = visibility.api.requests || visibility.mcp.requests ? "ready" : "empty";
  const data = { source, ...visibility, database, templates, monitor, ...incidents };
  return { status: 200, data: { ...envelope, state, data } };
}
