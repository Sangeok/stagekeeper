import { productionOwnerDatabase } from "@harness/app-core/operations/owner-config";
import { Prisma } from "@/generated/prisma/client";
import { z } from "zod";

export const metricsTimezone = "Asia/Seoul";
const date = z.iso.date().refine(value => !value.startsWith("0000-"));
export const metricsDateRangeSchema = z.strictObject({ from: date, until: date });
const koreanDate = new Intl.DateTimeFormat("sv-SE", { timeZone: metricsTimezone, year: "numeric", month: "2-digit", day: "2-digit" });
const dayMs = 24 * 60 * 60 * 1000;
const fixedSyntheticDatabases = new Set(["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"]);

export function metricsLocalDay(asOf: Date) {
  return koreanDate.format(asOf).padStart(10, "0");
}

export type MetricsPeriod = z.infer<typeof metricsDateRangeSchema> & { asOf: Date };

export function metricsPeriod(input: unknown, asOf: Date): MetricsPeriod | null {
  const parsed = metricsDateRangeSchema.safeParse(input);
  if (!parsed.success) return null;
  const { from, until } = parsed.data;
  const fromDay = Date.parse(from);
  const untilDay = Date.parse(until);
  if (untilDay <= fromDay || untilDay - fromDay > 90 * dayMs || untilDay > Date.parse(metricsLocalDay(asOf)) + dayMs)
    return null;
  return { from, until, asOf };
}

export function metricsPermission(permissions: readonly string[], required: string) {
  return permissions.includes(required);
}

export function excludedMetricsGitHubIds(raw: string | undefined): number[] {
  if (raw === undefined || raw === "") return [];
  const values = raw.split(",").map(value => value.trim());
  if (values.some(value => !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647))
    throw new Error("Invalid metrics exclusions");
  return [...new Set(values.map(Number))];
}

export function isolatedMetricsDatabase(realm: string | undefined, connection: string | undefined, databases?: ReadonlySet<string>) {
  if (realm !== "local" || !connection) return null;
  try {
    const url = new URL(connection);
    const database = url.pathname.slice(1);
    const name = decodeURIComponent(database);
    if (databases && (!databases.has(database) || /[?#]/.test(connection))) return null;
    const overrides = ["host", "hostaddr", "service", "servicefile", "port", "dbname", "database"];
    if (["postgres:", "postgresql:"].includes(url.protocol)
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase())
      && /^stagekeeper_test_[A-Za-z0-9_-]+$/.test(name)
      && [...url.searchParams.keys()].every(key => !overrides.includes(key.toLowerCase())))
      return name;
  } catch {
    return null;
  }
  return null;
}

export async function allowIsolatedMetricsIn(tx: Prisma.TransactionClient, databases?: ReadonlySet<string>, owner = false) {
  const target = owner ? productionOwnerDatabase(process.env) : isolatedMetricsDatabase(process.env.ADMIN_REALM, process.env.DATABASE_URL, databases);
  if (!target) return false;
  const [database] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
  return database?.name === target;
}

export function allowFixedSyntheticMetricsIn(tx: Prisma.TransactionClient, owner = false) {
  return allowIsolatedMetricsIn(tx, fixedSyntheticDatabases, owner);
}

export function fixedSyntheticDatabase(realm: string | undefined, connection: string | undefined) {
  return isolatedMetricsDatabase(realm, connection, fixedSyntheticDatabases);
}

export function metricsDay(timestamp: Prisma.Sql) {
  return Prisma.sql`(${timestamp} AT TIME ZONE 'UTC' AT TIME ZONE ${metricsTimezone})::date`;
}

export function metricsMidnight(day: Prisma.Sql) {
  return Prisma.sql`((${day})::timestamp AT TIME ZONE ${metricsTimezone}) AT TIME ZONE 'UTC'`;
}

type MetricsContextInlining = "projects" | "accounts-and-projects";

export function metricsContext(period: MetricsPeriod, exclusions: readonly number[], inline?: MetricsContextInlining) {
  const notMaterialized = Prisma.sql`NOT MATERIALIZED `;
  const accounts = inline === "accounts-and-projects" ? notMaterialized : Prisma.empty;
  const projects = inline ? notMaterialized : Prisma.empty;
  return Prisma.sql`
    bounds AS (
      SELECT ${period.from}::date AS from_day, ${period.until}::date AS until_day, ${period.asOf}::timestamp AS as_of,
        ${metricsMidnight(Prisma.sql`${period.from}::date`)} AS from_at,
        ${metricsMidnight(Prisma.sql`${period.until}::date`)} AS until_at
    ),
    eligible_accounts AS ${accounts}(
      SELECT owner.id, owner."createdAt"
      FROM "User" owner
      WHERE NOT EXISTS (SELECT 1 FROM "AdminOperator" operator WHERE operator."githubId" = owner."githubId")
        ${exclusions.length ? Prisma.sql`AND owner."githubId" NOT IN (${Prisma.join(exclusions)})` : Prisma.empty}
    ),
    eligible_projects AS ${projects}(
      SELECT project.id, project."ownerUserId"
      FROM "Project" project
      JOIN eligible_accounts owner ON owner.id = project."ownerUserId"
    )
  `;
}

export const metricsCurrentAccounts = Prisma.sql`
  SELECT account.id FROM eligible_accounts account CROSS JOIN bounds WHERE account."createdAt" <= bounds.as_of
`;

export const metricsCurrentProjects = Prisma.sql`
  FROM "Project" project JOIN current_accounts account ON account.id = project."ownerUserId"
  CROSS JOIN bounds WHERE project."createdAt" <= bounds.as_of
`;

export const metricsCalendarDays = Prisma.sql`
  SELECT bounds.from_day + offsets.n AS day
  FROM bounds CROSS JOIN LATERAL GENERATE_SERIES(0, bounds.until_day - bounds.from_day - 1) AS offsets(n)
`;

export const metricsItemScope = Prisma.sql`
  FROM eligible_projects project
  JOIN "BoardItem" board ON board."projectId" = project.id
  JOIN "BacklogItem" backlog ON backlog.id = board."backlogItemId" AND backlog."projectId" = project.id
  JOIN "PipelineRun" item ON item."boardItemId" = board.id
  JOIN "PipelineVersion" version ON version.id = item."versionId" AND version."projectId" = project.id
`;

export async function readAnalyticsMetricsIn<T>(
  tx: Prisma.TransactionClient,
  body: unknown,
  permissions: readonly string[],
  asOf: Date,
  read: (tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: readonly number[]) =>
    Promise<{ state: "ready" | "empty"; data: T }>,
  owner = false,
) {
  if (!metricsPermission(permissions, "analytics.read")) return { status: 403 };
  const period = metricsPeriod(body, asOf);
  if (!period) return { status: 400 };
  const base = { version: 1, timezone: metricsTimezone, from: period.from, until: period.until, asOf };
  if (!await allowIsolatedMetricsIn(tx, undefined, owner)) return { status: 200, data: { ...base, state: "withheld", data: null } };
  const exclusions = excludedMetricsGitHubIds(process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS);
  const result = await read(tx, period, exclusions);
  return { status: 200, data: { ...base, ...result } };
}
