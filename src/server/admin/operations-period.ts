import { Prisma } from "@/generated/prisma/client";
import { metricsDay, metricsMidnight, type MetricsPeriod } from "./metrics-access";

const areas = ["connect", "device", "projects", "runner", "runbook", "templates", "mcp", "mcp_owner", "github", "polar", "maintenance"] as const;
const versions = ["0.6.33", "0.6.34", "0.6.35", "other", "unknown"] as const;
const ceilings = [50, 100, 250, 500, 1000, 2000, 5000, 10000, 30000, -1] as const;
const outcomes = {
  ok: "ok", denied: "denied", limited: "limited", invalid: "invalid", tool_limited: "toolLimited",
  tool_rejected: "toolRejected", unclassified: "unclassified", server_error: "serverError", exception: "exception",
} as const;

type Area = typeof areas[number];
type Version = typeof versions[number];
type Ceiling = typeof ceilings[number];
type Outcome = keyof typeof outcomes;
type ErrorCode = "exception" | "server_error";
type Transport = "api" | "mcp";

type PeriodRow = {
  count: bigint;
  elapsedMs: bigint;
  errorCount: bigint;
  firstAt: Date;
  lastAt: Date;
} & (
  { scope: "area"; area: Area; outcome: Outcome; ceilingMs: Ceiling }
  | { scope: "day"; day: string; transport: Transport }
  | { scope: "version"; version: Version }
);

function emptyCounters() {
  return {
    requests: BigInt(0), ok: BigInt(0), denied: BigInt(0), limited: BigInt(0), invalid: BigInt(0),
    toolLimited: BigInt(0), toolRejected: BigInt(0), unclassified: BigInt(0), serverError: BigInt(0),
    exception: BigInt(0), elapsedMs: BigInt(0),
  };
}

type Counters = {
  totals: ReturnType<typeof emptyCounters>;
  histogram: Map<Ceiling, bigint>;
};

function counters(): Counters {
  return { totals: emptyCounters(), histogram: new Map() };
}

function add(bucket: Extract<PeriodRow, { scope: "area" }>, counter: Counters) {
  counter.totals.requests += bucket.count;
  counter.totals[outcomes[bucket.outcome]] += bucket.count;
  counter.totals.elapsedMs += bucket.elapsedMs;
  const previous = counter.histogram.get(bucket.ceilingMs) ?? BigInt(0);
  counter.histogram.set(bucket.ceilingMs, previous + bucket.count);
}

export function operationsCount(value: bigint): number {
  const rounded = Number(value);
  if (!Number.isSafeInteger(rounded) || rounded < 0) throw new Error("Invalid operations total");
  return rounded;
}

function p95(counter: Counters) {
  if (!counter.totals.requests) return null;
  const rank = (counter.totals.requests * BigInt(19) + BigInt(19)) / BigInt(20);
  let cumulative = BigInt(0);
  for (const ceiling of ceilings) {
    cumulative += counter.histogram.get(ceiling) ?? BigInt(0);
    if (cumulative >= rank) return ceiling;
  }
  throw new Error("Invalid operations latency histogram");
}

function summarize(counter: Counters) {
  const { requests, ok, denied, limited, invalid, toolLimited, toolRejected, unclassified, serverError, exception, elapsedMs } = counter.totals;
  return {
    requests: operationsCount(requests), ok: operationsCount(ok), denied: operationsCount(denied),
    limited: operationsCount(limited), invalid: operationsCount(invalid), toolLimited: operationsCount(toolLimited),
    toolRejected: operationsCount(toolRejected), unclassified: operationsCount(unclassified), serverError: operationsCount(serverError),
    exception: operationsCount(exception), elapsedMs: operationsCount(elapsedMs), p95CeilingMs: p95(counter),
  };
}

function fillDays({ from, until }: MetricsPeriod) {
  const days = new Map<string, { api: number; mcp: number; errors: number }>();
  for (let day = Date.parse(from); day < Date.parse(until); day += 86_400_000) {
    days.set(new Date(day).toISOString().slice(0, 10), { api: 0, mcp: 0, errors: 0 });
  }
  return days;
}

function updateErrors(
  errors: Map<string, { area: Area; code: ErrorCode; count: bigint; firstAt: Date; lastAt: Date }>,
  row: Extract<PeriodRow, { scope: "area" }>,
) {
  const { area, outcome, count, firstAt, lastAt } = row;
  if (outcome !== "exception" && outcome !== "server_error") return;
  const key = `${area}:${outcome}`;
  const previous = errors.get(key);
  errors.set(key, {
    area, code: outcome, count: (previous?.count ?? BigInt(0)) + count,
    firstAt: previous && previous.firstAt < firstAt ? previous.firstAt : firstAt,
    lastAt: previous && previous.lastAt > lastAt ? previous.lastAt : lastAt,
  });
}

export function operationsBounds({ from, until, asOf }: MetricsPeriod) {
  return {
    fromAt: metricsMidnight(Prisma.sql`${from}::date`),
    untilAt: metricsMidnight(Prisma.sql`${until}::date`),
    asOf: Prisma.sql`${asOf}::timestamp`,
  };
}

export const operationsErrorBucket = Prisma.sql`outcome IN ('exception', 'server_error')`;

export function operationsBucketPeriod({ fromAt, untilAt }: ReturnType<typeof operationsBounds>) {
  return Prisma.sql`minute >= ${fromAt} AND minute < ${untilAt}`;
}

export function operationsObservedBefore(asOf: Prisma.Sql) {
  return Prisma.sql`"lastAt" <= ${asOf}`;
}

export async function readOperationsPeriodIn(tx: Prisma.TransactionClient, period: MetricsPeriod) {
  const bounds = operationsBounds(period);
  const rows = await tx.$queryRaw<PeriodRow[]>`
    WITH selected AS (
      SELECT area, outcome, "ceilingMs", "pluginVersion", count, "elapsedMs", "firstAt", "lastAt",
        ${metricsDay(Prisma.sql`minute`)} AS day,
        CASE WHEN area IN ('mcp', 'mcp_owner') THEN 'mcp' ELSE 'api' END AS transport
      FROM "OpsBucket"
      WHERE ${operationsBucketPeriod(bounds)} AND ${operationsObservedBefore(bounds.asOf)}
    )
    SELECT CASE WHEN GROUPING(area) = 0 THEN 'area' WHEN GROUPING(day) = 0 THEN 'day' ELSE 'version' END AS scope,
      area, outcome, "ceilingMs", "pluginVersion" AS version, to_char(day, 'YYYY-MM-DD') AS day, transport,
      SUM(count)::bigint AS count, SUM("elapsedMs")::bigint AS "elapsedMs",
      COALESCE(SUM(count) FILTER (WHERE ${operationsErrorBucket}), 0)::bigint AS "errorCount",
      MIN("firstAt") AS "firstAt", MAX("lastAt") AS "lastAt"
    FROM selected
    GROUP BY GROUPING SETS ((area, outcome, "ceilingMs"), (day, transport), ("pluginVersion"))
    HAVING GROUPING("pluginVersion") = 1 OR "pluginVersion" IN ('0.6.33', '0.6.34', '0.6.35', 'other', 'unknown')
  `;
  const api = counters();
  const mcp = counters();
  const byArea = new Map(areas.map(area => [area, counters()]));
  const days = fillDays(period);
  const byVersion = new Map<Version, number>();
  const errors = new Map<string, { area: Area; code: ErrorCode; count: bigint; firstAt: Date; lastAt: Date }>();
  for (const row of rows) {
    if (row.scope === "area") {
      add(row, byArea.get(row.area)!);
      add(row, row.area === "mcp" || row.area === "mcp_owner" ? mcp : api);
      updateErrors(errors, row);
    } else if (row.scope === "day") {
      const day = days.get(row.day)!;
      day[row.transport] = operationsCount(row.count);
      day.errors = operationsCount(BigInt(day.errors) + row.errorCount);
    } else {
      byVersion.set(row.version, operationsCount(row.count));
    }
  }
  operationsCount(api.totals.requests + mcp.totals.requests);
  operationsCount(api.totals.elapsedMs + mcp.totals.elapsedMs);
  const errorRows = [...errors.entries()].map(([key, row]) => ({ key, data: { ...row, count: operationsCount(row.count) } }));
  errorRows.sort((a, b) => b.data.count - a.data.count || (a.key < b.key ? -1 : 1));
  return {
    api: summarize(api), mcp: summarize(mcp),
    areas: areas.map(area => ({ area, ...summarize(byArea.get(area)!) })),
    daily: [...days].map(([day, group]) => ({ day, ...group })),
    errors: errorRows.map(row => row.data),
    versions: versions.flatMap(version => {
      const count = byVersion.get(version);
      return count ? [{ version, count }] : [];
    }),
  };
}
