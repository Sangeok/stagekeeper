import type { Prisma } from "@/generated/prisma/client";

type Hits = {
  count: bigint;
  firstAt: Date | null;
  lastAt: Date | null;
};

export type OperationWindow = {
  start: Date;
  area: string;
  total: bigint;
  ok: bigint;
  errors: Hits;
  slow: Hits;
};

type WindowRow = {
  start: Date;
  area: string;
  total: bigint;
  ok: bigint;
  errorCount: bigint;
  errorFirst: Date | null;
  errorLast: Date | null;
  slowCount: bigint;
  slowFirst: Date | null;
  slowLast: Date | null;
};

export async function readOperationWindowsIn(tx: Prisma.TransactionClient, from: Date, until: Date): Promise<OperationWindow[]> {
  const rows = await tx.$queryRaw<WindowRow[]>`
    WITH samples AS (
      SELECT date_bin(INTERVAL '5 minutes', "minute", TIMESTAMP '1970-01-01') AS start,
        area, outcome = 'ok' AS ok,
        outcome IN ('exception', 'server_error') AS error,
        outcome = 'ok' AND "ceilingMs" IN (5000, 10000, 30000, -1) AS slow,
        count, "firstAt", "lastAt"
      FROM "OpsBucket"
      WHERE "minute" >= ${from} AND "minute" < ${until}
    )
    SELECT start, area, SUM(count)::bigint AS total, COALESCE(SUM(count) FILTER (WHERE ok), 0)::bigint AS ok,
      COALESCE(SUM(count) FILTER (WHERE error), 0)::bigint AS "errorCount",
      MIN("firstAt") FILTER (WHERE error) AS "errorFirst", MAX("lastAt") FILTER (WHERE error) AS "errorLast",
      COALESCE(SUM(count) FILTER (WHERE slow), 0)::bigint AS "slowCount",
      MIN("firstAt") FILTER (WHERE slow) AS "slowFirst", MAX("lastAt") FILTER (WHERE slow) AS "slowLast"
    FROM samples GROUP BY start, area ORDER BY start, area
  `;
  return rows.map(row => ({
    start: row.start,
    area: row.area,
    total: row.total,
    ok: row.ok,
    errors: { count: row.errorCount, firstAt: row.errorFirst, lastAt: row.errorLast },
    slow: { count: row.slowCount, firstAt: row.slowFirst, lastAt: row.slowLast },
  }));
}
