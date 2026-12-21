import { GATE_PREFIX } from "@harness/app-core/pipeline/pipeline.mjs";
import { Prisma } from "@/generated/prisma/client";
import { automaticAssignmentSql } from "./item-run-evidence";
import { metricsContext, metricsItemScope, metricsDay, metricsMidnight, type MetricsPeriod } from "./metrics-access";
import { usageSignups } from "./usage-analytics-context";

export const usageActivityThrough = Prisma.sql`LEAST(bounds.until_day, ${metricsDay(Prisma.sql`bounds.as_of`)}) - 1`;
export const usageOwnerStart = Prisma.sql`item."startedBy" = project."ownerUserId"`;
export const usageOwnerBacklog = Prisma.sql`backlog."addedBy" = 'owner' AND backlog."addedByRunId" IS NULL`;
export const usageBacklogEdit = Prisma.sql`evidence.kind = 'backlog_edit'`;
export const usageHumanApproval = Prisma.sql`
  event.actor = 'human'
  AND ((event."from" = event."to" AND starts_with(event.note, ${'gate:' + GATE_PREFIX}) AND LENGTH(event.note) > ${'gate:'.length + GATE_PREFIX.length})
    OR (event."from" = 'proposed' AND event."to" = 'planning')
    OR (event."from" = 'in_review' AND event."to" = 'implementing'))
`;

type ReturnCounts = { eligible: number; returned: number; observing: number };
type UsageActivity = {
  active: { through: string; dau: number; wau: number; mau: number };
  daily: {
    day: string; active: number; signups: number; starts: number; backlog: number; webApprovals: number;
    sessionApprovals: number; automatic: number; agentRuns: number;
  }[];
  monthly: { month: string; active: number; signups: number }[];
  cohorts: { week: string; joined: number; d1: ReturnCounts; d7: ReturnCounts; d30: ReturnCounts }[];
};

export async function readUsageActivityIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: readonly number[]) {
  const [result] = await tx.$queryRaw<{ data: UsageActivity }[]>`
    WITH ${metricsContext(period, exclusions, "accounts-and-projects")},
    signups AS (${usageSignups}),
    calendar AS (
      SELECT bounds.*, day_clock.today, ${usageActivityThrough} AS through
      FROM bounds CROSS JOIN LATERAL (SELECT ${metricsDay(Prisma.sql`bounds.as_of`)} AS today) day_clock
    ), scan AS (
      SELECT calendar.*, ${metricsMidnight(Prisma.sql`LEAST(from_day, through - 29)`)} AS activity_from,
        ${metricsMidnight(Prisma.sql`until_day + 30`)} AS activity_until
      FROM calendar
    ), activities AS (
      SELECT project."ownerUserId" AS owner_id, ${metricsDay(Prisma.sql`item."createdAt"`)} AS day,
        CASE WHEN ${usageOwnerStart} THEN 'start' ELSE 'automatic' END AS kind
      ${metricsItemScope}
      ${automaticAssignmentSql}
      CROSS JOIN scan
      WHERE item."createdAt" >= scan.activity_from AND item."createdAt" < scan.activity_until
        AND item."createdAt" <= scan.as_of
        AND (${usageOwnerStart}
          OR (source.id IS NOT NULL AND item."createdAt" >= scan.from_at AND item."createdAt" < scan.until_at))
      UNION ALL
      SELECT project."ownerUserId", ${metricsDay(Prisma.sql`backlog."createdAt"`)}, 'backlog'
      FROM eligible_projects project
      JOIN "BacklogItem" backlog ON backlog."projectId" = project.id
      CROSS JOIN scan
      WHERE ${usageOwnerBacklog}
        AND backlog."createdAt" >= scan.activity_from AND backlog."createdAt" < scan.activity_until AND backlog."createdAt" <= scan.as_of
      UNION ALL
      SELECT account.id, evidence.day, 'backlog'
      FROM eligible_accounts account
      JOIN "UsageAccountDay" evidence ON evidence."userId" = account.id
      CROSS JOIN scan
      WHERE ${usageBacklogEdit} AND evidence.at >= scan.activity_from
        AND evidence.at < scan.activity_until AND evidence.at <= scan.as_of
      UNION ALL
      SELECT project."ownerUserId", ${metricsDay(Prisma.sql`event.at`)}, event.channel
      FROM eligible_projects project
      JOIN "BoardItem" board ON board."projectId" = project.id
      JOIN "BacklogItem" backlog ON backlog.id = board."backlogItemId" AND backlog."projectId" = project.id
      JOIN "TransitionEvent" event ON event."boardItemId" = board.id AND event."actorId" = project."ownerUserId"
      CROSS JOIN scan
      WHERE ${usageHumanApproval}
        AND (event.channel = 'web' OR (event.channel = 'session' AND event.at >= scan.from_at AND event.at < scan.until_at))
        AND event.at >= scan.activity_from AND event.at < scan.activity_until AND event.at <= scan.as_of
      UNION ALL
      SELECT project."ownerUserId", ${metricsDay(Prisma.sql`agent."openedAt"`)}, 'agent'
      FROM eligible_projects project
      JOIN "AgentRun" agent ON agent."projectId" = project.id
      CROSS JOIN scan
      WHERE agent."openedAt" >= scan.from_at AND agent."openedAt" < scan.until_at AND agent."openedAt" <= scan.as_of
    ), direct_days AS (
      SELECT DISTINCT owner_id, day FROM activities WHERE kind IN ('start', 'backlog', 'web')
    ), active AS (
      SELECT COUNT(DISTINCT owner_id) FILTER (WHERE day = through) AS dau,
        COUNT(DISTINCT owner_id) FILTER (WHERE day >= through - 6) AS wau,
        COUNT(DISTINCT owner_id) AS mau
      FROM direct_days CROSS JOIN calendar WHERE day BETWEEN through - 29 AND through
    ), days AS (
      SELECT calendar.from_day + offsets.n AS day
      FROM calendar CROSS JOIN LATERAL GENERATE_SERIES(0, calendar.until_day - calendar.from_day - 1) AS offsets(n)
    ), daily_signups AS (
      SELECT joined_day AS day, COUNT(*) AS signups FROM signups GROUP BY joined_day
    ), daily_activity AS (
      SELECT day, COUNT(DISTINCT owner_id) FILTER (WHERE kind IN ('start', 'backlog', 'web')) AS active,
        COUNT(*) FILTER (WHERE kind = 'start') AS starts, COUNT(*) FILTER (WHERE kind = 'backlog') AS backlog,
        COUNT(*) FILTER (WHERE kind = 'web') AS web, COUNT(*) FILTER (WHERE kind = 'session') AS session,
        COUNT(*) FILTER (WHERE kind = 'automatic') AS automatic, COUNT(*) FILTER (WHERE kind = 'agent') AS agent
      FROM activities CROSS JOIN calendar
      WHERE day >= from_day AND day < until_day
      GROUP BY day
    ), months AS (
      SELECT DISTINCT DATE_TRUNC('month', day)::date AS month FROM days
    ), monthly_activity AS (
      SELECT DATE_TRUNC('month', day)::date AS month, COUNT(DISTINCT owner_id) AS active
      FROM direct_days CROSS JOIN calendar WHERE day >= from_day AND day < until_day GROUP BY month
    ), monthly_signups AS (
      SELECT DATE_TRUNC('month', joined_day)::date AS month, COUNT(*) AS signups FROM signups GROUP BY month
    ), return_days AS (
      SELECT DATE_TRUNC('week', signups.joined_day)::date AS week, return_age.n,
        signups.joined_day + return_age.n < calendar.today AS eligible,
        direct_days.owner_id IS NOT NULL AS active
      FROM signups CROSS JOIN calendar CROSS JOIN (VALUES (1), (7), (30)) AS return_age(n)
      LEFT JOIN direct_days ON direct_days.owner_id = signups.id AND direct_days.day = signups.joined_day + return_age.n
    ), return_counts AS (
      SELECT week, n, COUNT(*) AS joined, jsonb_build_object(
        'eligible', COUNT(*) FILTER (WHERE eligible), 'returned', COUNT(*) FILTER (WHERE eligible AND active),
        'observing', COUNT(*) FILTER (WHERE NOT eligible)
      ) AS totals
      FROM return_days GROUP BY week, n
    ), cohort_weeks AS (
      SELECT week, MAX(joined) AS joined, jsonb_object_agg('d' || n, totals) AS return_counts
      FROM return_counts GROUP BY week
    )
    SELECT jsonb_build_object(
      'active', jsonb_build_object('through', TO_CHAR(calendar.through, 'YYYY-MM-DD'), 'dau', active.dau,
        'wau', active.wau, 'mau', active.mau),
      'daily', (SELECT jsonb_agg(jsonb_build_object(
        'day', TO_CHAR(days.day, 'YYYY-MM-DD'), 'active', COALESCE(day_activity.active, 0),
        'signups', COALESCE(day_signups.signups, 0), 'starts', COALESCE(day_activity.starts, 0),
        'backlog', COALESCE(day_activity.backlog, 0), 'webApprovals', COALESCE(day_activity.web, 0),
        'sessionApprovals', COALESCE(day_activity.session, 0), 'automatic', COALESCE(day_activity.automatic, 0),
        'agentRuns', COALESCE(day_activity.agent, 0)
      ) ORDER BY days.day) FROM days
        LEFT JOIN daily_activity day_activity USING (day) LEFT JOIN daily_signups day_signups USING (day)),
      'monthly', (SELECT jsonb_agg(jsonb_build_object(
        'month', TO_CHAR(months.month, 'YYYY-MM'), 'active', COALESCE(monthly_activity.active, 0),
        'signups', COALESCE(monthly_signups.signups, 0)
      ) ORDER BY months.month) FROM months
        LEFT JOIN monthly_activity USING (month) LEFT JOIN monthly_signups USING (month)),
      'cohorts', COALESCE((SELECT jsonb_agg(jsonb_build_object('week', TO_CHAR(week, 'YYYY-MM-DD'), 'joined', joined) || return_counts
        ORDER BY week) FROM cohort_weeks), '[]'::jsonb)
    ) AS data
    FROM calendar CROSS JOIN active
  `;
  if (!result) throw new Error("Usage activity unavailable");
  return result.data;
}
