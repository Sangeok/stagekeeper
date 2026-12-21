import { Prisma } from "@/generated/prisma/client";
import { normalizedPlanSql } from "./member-page";
import {
  metricsCalendarDays, metricsContext, metricsCurrentAccounts, metricsCurrentProjects, metricsDay, metricsItemScope,
  metricsMidnight, type MetricsPeriod,
} from "./metrics-access";
import { usageActivationEvidence, usageObservedItemScope } from "./usage-analytics-activation";
import { usageActivityThrough, usageBacklogEdit, usageHumanApproval, usageOwnerBacklog, usageOwnerStart } from "./usage-analytics-activity";
import { usageSignups } from "./usage-analytics-context";

type AnalyticsPeriod = {
  signups: number; registered: number; connected: number; registeredAccounts: number;
  activation: { eligible: number; activated: number; observing: number; rate: number | null };
};
type AnalyticsDetails = {
  current: { accounts: number; free: number; pro: number; max: number; deviceAccounts: number; projects: number };
  active: { through: string; dau: number };
  daily: { day: string; signups: number; registered: number }[];
};

const onActivityDay = (at: Prisma.Sql) => Prisma.sql`
  ${at} >= activity_day.from_at AND ${at} < activity_day.until_at AND ${at} <= activity_day.as_of
`;
const detailsCtes = Prisma.sql`
  , days AS (${metricsCalendarDays}), daily_signups AS (
    SELECT joined_day AS day, COUNT(*) AS signups FROM signups GROUP BY joined_day
  ), daily_registrations AS (
    SELECT ${metricsDay(Prisma.sql`registered_at`)} AS day, COUNT(*) AS registered FROM registered_projects GROUP BY day
  ), account_inventory AS (
    SELECT ${normalizedPlanSql(Prisma.sql`subscription.plan`)} AS plan, EXISTS (
      SELECT 1 FROM "UserToken" token
      WHERE token."userId" = account.id AND token."parentTokenId" IS NULL AND token."revokedAt" IS NULL
        AND token."createdAt" <= bounds.as_of AND (token."expiresAt" IS NULL OR token."expiresAt" > bounds.as_of)
    ) AS device
    FROM current_accounts account CROSS JOIN bounds
    LEFT JOIN "Subscription" subscription ON subscription."userId" = account.id
  ), current_totals AS (
    SELECT COUNT(*) AS accounts, COUNT(*) FILTER (WHERE plan = 'free') AS free, COUNT(*) FILTER (WHERE plan = 'pro') AS pro,
      COUNT(*) FILTER (WHERE plan = 'max') AS max, COUNT(*) FILTER (WHERE device) AS device_accounts
    FROM account_inventory
  ), activity_day AS (
    SELECT calendar.*, ${metricsMidnight(Prisma.sql`calendar.through`)} AS from_at,
      ${metricsMidnight(Prisma.sql`calendar.through + 1`)} AS until_at
    FROM (SELECT ${usageActivityThrough} AS through, bounds.as_of FROM bounds) calendar
  ), direct_owners AS (
    SELECT project."ownerUserId" AS owner_id
    ${metricsItemScope}
    CROSS JOIN activity_day
    WHERE ${usageOwnerStart} AND ${onActivityDay(Prisma.sql`item."createdAt"`)}
    UNION ALL
    SELECT project."ownerUserId"
    FROM eligible_projects project JOIN "BacklogItem" backlog ON backlog."projectId" = project.id
    CROSS JOIN activity_day
    WHERE ${usageOwnerBacklog} AND ${onActivityDay(Prisma.sql`backlog."createdAt"`)}
    UNION ALL
    SELECT account.id
    FROM eligible_accounts account JOIN "UsageAccountDay" evidence ON evidence."userId" = account.id
    CROSS JOIN activity_day
    WHERE ${usageBacklogEdit} AND ${onActivityDay(Prisma.sql`evidence.at`)}
    UNION ALL
    SELECT project."ownerUserId"
    FROM eligible_projects project
    JOIN "BoardItem" board ON board."projectId" = project.id
    JOIN "BacklogItem" backlog ON backlog.id = board."backlogItemId" AND backlog."projectId" = project.id
    JOIN "TransitionEvent" event ON event."boardItemId" = board.id AND event."actorId" = project."ownerUserId"
    CROSS JOIN activity_day
    WHERE event.channel = 'web' AND ${usageHumanApproval} AND ${onActivityDay(Prisma.sql`event.at`)}
  ), details AS (
    SELECT jsonb_build_object(
      'current', jsonb_build_object('accounts', inventory.accounts, 'free', inventory.free, 'pro', inventory.pro,
        'max', inventory.max, 'deviceAccounts', inventory.device_accounts, 'projects', (SELECT COUNT(*) FROM current_projects)),
      'active', jsonb_build_object('through', TO_CHAR(activity_day.through, 'YYYY-MM-DD'),
        'dau', (SELECT COUNT(DISTINCT owner_id) FROM direct_owners)),
      'daily', (SELECT jsonb_agg(jsonb_build_object('day', TO_CHAR(days.day, 'YYYY-MM-DD'),
        'signups', COALESCE(daily_signups.signups, 0), 'registered', COALESCE(daily_registrations.registered, 0)) ORDER BY days.day)
        FROM days LEFT JOIN daily_signups USING (day) LEFT JOIN daily_registrations USING (day))
    ) AS data
    FROM current_totals inventory CROSS JOIN activity_day
  )
`;

async function readAnalyticsPeriodIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: number[], withDetails: boolean) {
  const [row] = await tx.$queryRaw<{ period: AnalyticsPeriod; details: AnalyticsDetails | null }[]>`
    WITH ${metricsContext(period, exclusions, withDetails ? "accounts-and-projects" : undefined)},
    current_accounts AS (${metricsCurrentAccounts}), current_projects AS (
      SELECT project."createdAt" AS registered_at ${metricsCurrentProjects}
    ), registered_projects AS (
      SELECT registered_at FROM current_projects CROSS JOIN bounds
      WHERE registered_at >= bounds.from_at AND registered_at < bounds.until_at
    ), signups AS (${usageSignups}),
    ${usageActivationEvidence}, first_runs AS (
      SELECT DISTINCT observed.id
      ${usageObservedItemScope}
    ), activation_totals AS (
      SELECT COUNT(*) AS eligible, COUNT(first_runs.id) AS activated, COUNT(connections.id) AS connected,
        COUNT(registrations.id) AS registered
      FROM observed LEFT JOIN first_runs USING (id) LEFT JOIN connections USING (id) LEFT JOIN registrations USING (id)
    ), signup_totals AS (
      SELECT COUNT(*) AS signups FROM signups
    ) ${withDetails ? detailsCtes : Prisma.empty}
    SELECT jsonb_build_object('signups', signup_totals.signups, 'registered', (SELECT COUNT(*) FROM registered_projects),
      'connected', activation_totals.connected, 'registeredAccounts', activation_totals.registered,
      'activation', jsonb_build_object('eligible', eligible, 'activated', activated,
        'observing', signup_totals.signups - eligible, 'rate', activated::numeric / NULLIF(eligible, 0))) AS period,
      ${withDetails ? Prisma.sql`(SELECT data FROM details)` : Prisma.sql`NULL`} AS details
    FROM activation_totals CROSS JOIN signup_totals
  `;
  if (!row) throw new Error("Dashboard analytics unavailable");
  return row;
}

export async function readDashboardAnalyticsIn(tx: Prisma.TransactionClient, period: MetricsPeriod, previous: MetricsPeriod | null, exclusions: number[]) {
  const current = await readAnalyticsPeriodIn(tx, period, exclusions, true);
  if (!current.details) throw new Error("Dashboard analytics details unavailable");
  const prior = previous ? (await readAnalyticsPeriodIn(tx, previous, exclusions, false)).period : null;
  return { population: "retained_accounts" as const, period: current.period, previous: prior, ...current.details };
}
