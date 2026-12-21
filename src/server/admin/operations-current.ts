import { Prisma } from "@/generated/prisma/client";
import { operationsBounds, operationsCount } from "./operations-period";
import type { MetricsPeriod } from "./metrics-access";

const templateLabel = Prisma.sql`LEFT(ENCODE(SHA256(CONVERT_TO('stagekeeper-template:' || release.id, 'UTF8')), 'hex'), 12)`;

async function databaseMetricIn(tx: Prisma.TransactionClient, read: () => Promise<number | null>) {
  await tx.$executeRaw`SAVEPOINT operations_database_metric`;
  try {
    const value = await read();
    await tx.$executeRaw`RELEASE SAVEPOINT operations_database_metric`;
    return value;
  } catch {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT operations_database_metric`;
    await tx.$executeRaw`RELEASE SAVEPOINT operations_database_metric`;
    return null;
  }
}

export async function readOperationsDatabaseIn(tx: Prisma.TransactionClient) {
  const sizeBytes = await databaseMetricIn(tx, async () => {
    const [row] = await tx.$queryRaw<{ size: bigint | null }[]>`SELECT pg_database_size(current_database()) AS size`;
    return row?.size == null ? null : operationsCount(row.size);
  });
  const connections = await databaseMetricIn(tx, async () => {
    const [row] = await tx.$queryRaw<{ count: number | null }[]>`
      SELECT numbackends AS count FROM pg_stat_database WHERE datname = current_database()
    `;
    return row?.count == null ? null : operationsCount(BigInt(row.count));
  });
  return { sizeBytes, connections };
}

export async function readOperationsTemplatesIn(tx: Prisma.TransactionClient, asOf: Date) {
  type Channel = { mode: "legacy" | "versioned"; revision: number; activeLabel: string | null };
  const [channel] = await tx.$queryRaw<Channel[]>`
    SELECT channel.mode, channel.revision,
      CASE WHEN channel.mode = 'versioned' AND release."sealedAt" <= ${asOf} THEN ${templateLabel} END AS "activeLabel"
    FROM "TemplateChannel" channel
    LEFT JOIN "TemplateRelease" release ON release.id = channel."activeReleaseId" AND release."createdAt" <= ${asOf}
    WHERE channel.id = 'default' AND channel.mode IN ('legacy', 'versioned')
  `;
  const [counts] = await tx.$queryRaw<{ total: bigint; sealed: bigint }[]>`
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE "sealedAt" <= ${asOf}) AS sealed
    FROM "TemplateRelease" WHERE "createdAt" <= ${asOf}
  `;
  const recent = await tx.$queryRaw<{ action: "bootstrap" | "import" | "activate" | "other"; at: Date; label: string | null }[]>`
    SELECT CASE WHEN deployment.operation IN ('bootstrap', 'import', 'activate') THEN deployment.operation ELSE 'other' END AS action,
      deployment."createdAt" AS at, CASE WHEN release."sealedAt" <= ${asOf} THEN ${templateLabel} END AS label
    FROM "TemplateDeployment" deployment
    JOIN "TemplateRelease" release ON release.id = deployment."releaseId" AND release."createdAt" <= ${asOf}
    WHERE deployment."createdAt" <= ${asOf}
    ORDER BY deployment."createdAt" DESC, deployment.id ASC LIMIT 10
  `;
  return {
    mode: channel?.mode ?? "unknown",
    revision: channel ? operationsCount(BigInt(channel.revision)) : null,
    activeLabel: channel?.activeLabel ?? null,
    total: operationsCount(counts.total),
    sealed: operationsCount(counts.sealed),
    recent,
  };
}

const receivedBefore = (asOf: Prisma.Sql) => Prisma.sql`
  "OpsNotice" notice
  LEFT JOIN "OpsReceipt" receipt ON receipt."noticeId" = notice.id
    AND receipt."receivedAt" <= ${asOf} AND notice."deliveredAt" <= ${asOf}
  WHERE notice."createdAt" <= ${asOf}
`;

export function operationsMonitorScope(asOf: Prisma.Sql) {
  return Prisma.sql`FROM "OpsMonitor" WHERE id = 'default' AND "evaluatedAt" <= ${asOf}`;
}

export function operationsMonitorLagMinutes(asOf: Date, through: Date | null) {
  if (!through) return null;
  const target = Math.floor((asOf.getTime() - 60_000) / 300_000) * 300_000;
  return Math.max(0, (target - through.getTime()) / 60_000);
}

export function operationsIncidentScope(asOf: Prisma.Sql) {
  return Prisma.sql`FROM "OpsIncident" incident WHERE incident."lastAt" <= ${asOf}`;
}

export async function readOperationsMonitorIn(tx: Prisma.TransactionClient, period: MetricsPeriod) {
  const { asOf } = operationsBounds(period);
  const [monitor] = await tx.$queryRaw<{ through: Date; evaluatedAt: Date }[]>`
    SELECT through, "evaluatedAt" ${operationsMonitorScope(asOf)}
  `;
  const [delivery] = await tx.$queryRaw<{ pending: bigint; delivered: bigint; lastReceivedAt: Date | null }[]>`
    SELECT COUNT(*) - COUNT(receipt."noticeId") AS pending, COUNT(receipt."noticeId") AS delivered,
      MAX(receipt."receivedAt") AS "lastReceivedAt"
    FROM ${receivedBefore(asOf)}
  `;
  return {
    through: monitor?.through ?? null, evaluatedAt: monitor?.evaluatedAt ?? null,
    lagMinutes: operationsMonitorLagMinutes(period.asOf, monitor?.through ?? null),
    pending: operationsCount(delivery.pending), delivered: operationsCount(delivery.delivered), lastReceivedAt: delivery.lastReceivedAt,
  };
}

export async function readOperationsIncidentsIn(tx: Prisma.TransactionClient, period: MetricsPeriod) {
  const { fromAt, untilAt, asOf } = operationsBounds(period);
  const scoped = Prisma.sql`
    ${operationsIncidentScope(asOf)}
      AND (incident."resolvedAt" IS NULL OR (
        incident."resolvedAt" >= ${fromAt} AND incident."resolvedAt" < ${untilAt} AND incident."resolvedAt" <= ${asOf}
      ))
  `;
  const [totals] = await tx.$queryRaw<{ openCount: bigint; resolvedCount: bigint }[]>`
    SELECT COUNT(*) FILTER (WHERE incident."resolvedAt" IS NULL) AS "openCount",
      COUNT(*) FILTER (WHERE incident."resolvedAt" IS NOT NULL) AS "resolvedCount"
    ${scoped}
  `;
  type Incident = {
    area: string; rule: "errors" | "slow"; firstAt: Date; lastAt: Date; hits: bigint;
    resolvedAt: Date | null; openingDelivery: "pending" | "delivered"; recoveryDelivery: "pending" | "delivered" | null;
  };
  const incidents = await tx.$queryRaw<Incident[]>`
    WITH visible AS (
      SELECT incident.id, incident.area, incident.rule, incident."firstAt", incident."lastAt", incident."hits", incident."resolvedAt"
      ${scoped}
      ORDER BY (incident."resolvedAt" IS NULL) DESC, incident."lastAt" DESC, incident.id ASC LIMIT 50
    ), received AS (
      SELECT notice."incidentId", notice.kind, receipt."receivedAt" FROM ${receivedBefore(asOf)}
        AND notice."incidentId" IN (SELECT id FROM visible)
    )
    SELECT visible.area, visible.rule, visible."firstAt", visible."lastAt", visible.hits, visible."resolvedAt",
      CASE WHEN opened."receivedAt" IS NULL THEN 'pending' ELSE 'delivered' END AS "openingDelivery",
      CASE WHEN visible."resolvedAt" IS NULL THEN NULL
        WHEN resolved."receivedAt" IS NOT NULL AND opened."receivedAt" <= resolved."receivedAt" THEN 'delivered'
        ELSE 'pending' END AS "recoveryDelivery"
    FROM visible
    LEFT JOIN received opened ON opened."incidentId" = visible.id AND opened.kind = 'opened'
    LEFT JOIN received resolved ON resolved."incidentId" = visible.id AND resolved.kind = 'resolved'
    ORDER BY (visible."resolvedAt" IS NULL) DESC, visible."lastAt" DESC, visible.id ASC
  `;
  return {
    openCount: operationsCount(totals.openCount), resolvedCount: operationsCount(totals.resolvedCount),
    incidents: incidents.map(incident => ({ ...incident, hits: operationsCount(incident.hits) })),
  };
}
