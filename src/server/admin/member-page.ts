import { Prisma } from "@/generated/prisma/client";
import { DEFAULT_PLAN, PLANS, limitsFor } from "@harness/shared/plans/limits.mjs";
import { USAGE_WINDOW_MS } from "@/server/usage/api";
import type { z } from "zod";
import type { querySchema } from "./inputs";

type Query = z.infer<typeof querySchema>;
const atSeoul = (day: string) => new Date(day + "T00:00:00+09:00");
export function normalizedPlanSql(value: Prisma.Sql) {
  return Prisma.sql`CASE WHEN ${value} IN (${Prisma.join([...PLANS])}) THEN ${value} ELSE ${DEFAULT_PLAN} END`;
}

const plan = normalizedPlanSql(Prisma.sql`s.plan`);

function usagePercent(now: Date): Prisma.Sql {
  const start = new Date(now.getTime() - USAGE_WINDOW_MS);
  const caps = PLANS.map((key) => {
    const cap = limitsFor(key).dispatches;
    return Prisma.sql`WHEN ${key} THEN ${Number.isFinite(cap) ? cap : null}::int`;
  });
  const limit = Prisma.sql`CASE ${plan} ${Prisma.join(caps, " ")} END`;
  return Prisma.sql`CASE
    WHEN u."usageRunCount" < 0 OR u."usageWindowStartedAt" > ${now}
      OR (u."usageWindowStartedAt" IS NULL AND u."usageRunCount" <> 0) THEN NULL
    ELSE (CASE WHEN u."usageWindowStartedAt" > ${start} THEN u."usageRunCount"::bigint ELSE 0 END)
      * 100 / (${limit}) END`;
}

function selection({ search, filters: f }: Query, now: Date): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];
  if (search)
    conditions.push(
      search.by === "githubId"
        ? Prisma.sql`u."githubId" = ${search.value}`
        : Prisma.sql`u.login ILIKE ${"%" + search.value + "%"}`,
    );
  if (f.plan) conditions.push(Prisma.sql`(${plan}) = ${f.plan}`);
  if (f.source) conditions.push(f.source === "default" ? Prisma.sql`s.id IS NULL` : Prisma.sql`s.source = ${f.source}`);
  if (f.accountStatus === "active") conditions.push(Prisma.sql`u."restrictedAt" IS NULL`);
  if (f.accountStatus === "restricted") conditions.push(Prisma.sql`u."restrictedAt" IS NOT NULL`);
  if (f.joined)
    conditions.push(
      Prisma.sql`u."createdAt" >= ${atSeoul(f.joined.from)} AND u."createdAt" < ${atSeoul(f.joined.until)}`,
    );
  if (f.connected !== undefined)
    conditions.push(Prisma.sql`EXISTS (
    SELECT 1 FROM "UserToken" t WHERE t."userId" = u.id AND t."revokedAt" IS NULL
      AND t."parentTokenId" IS NULL AND (t."expiresAt" IS NULL OR t."expiresAt" > ${now})
    ) = ${f.connected}`);
  if (f.registered !== undefined)
    conditions.push(Prisma.sql`EXISTS (
    SELECT 1 FROM "Project" p WHERE p."ownerUserId" = u.id
    ) = ${f.registered}`);
  if (f.limitReached !== undefined) conditions.push(Prisma.sql`((${usagePercent(now)}) >= 100) = ${f.limitReached}`);
  return conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}` : Prisma.empty;
}

function ordering(sort: Query["sort"], now: Date): Prisma.Sql {
  const direction = sort?.order === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const stable = Prisma.sql`u."createdAt" DESC, u.id ASC`;
  if (sort?.by === "projects") return Prisma.sql`p.available ${direction}, p.registered ${direction}, ${stable}`;
  if (sort?.by === "usage") {
    const percent = usagePercent(now);
    return Prisma.sql`CASE WHEN (${percent}) >= 100 THEN 100 ELSE (${percent}) END ${direction} NULLS LAST, ${stable}`;
  }
  return Prisma.sql`u."createdAt" ${direction}, u.id ASC`;
}

export async function memberPage(tx: Prisma.TransactionClient, query: Query, now: Date) {
  const { sort, pageSize } = query;
  const where = selection(query, now);
  const users = Prisma.sql`FROM "User" u LEFT JOIN "Subscription" s ON s."userId" = u.id`;
  const [{ total }] = await tx.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS total ${users} ${where}`;
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)));
  const projects =
    sort?.by === "projects"
      ? Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS registered,
        COUNT(*) FILTER (WHERE available AND "disconnectedAt" IS NULL) AS available
      FROM "Project" WHERE "ownerUserId"=u.id
    ) p ON true`
      : Prisma.empty;
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT u.id ${users} ${projects} ${where}
    ORDER BY ${ordering(sort, now)} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  return { total, page, ids: rows.map((row) => row.id) };
}
