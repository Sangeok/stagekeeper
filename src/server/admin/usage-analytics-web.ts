import { Prisma } from "@/generated/prisma/client";
import { metricsContext, metricsItemScope, metricsDay, type MetricsPeriod } from "./metrics-access";

const webScreens = Prisma.join([
  "home", "docs", "pricing", "login", "connect", "devices", "projects", "new_project", "board",
  "backlog", "pipeline", "inbox", "history", "billing", "settings",
]);

type UsageCoverage = {
  web: {
    since: string | null;
    rows: {
      name: "page_viewed" | "navigation_taken" | "action_clicked" | "setup_attempted" | "visible_interval";
      screen: string; detail: string; count: number; seconds: number;
    }[];
  };
  coverage: { firstConnectionDay: string | null; firstEditDay: string | null; firstPlanDay: string | null };
};

export async function readUsageCoverageIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: readonly number[]) {
  const [result] = await tx.$queryRaw<{ data: UsageCoverage }[]>`
    WITH ${metricsContext(period, exclusions)},
    eligible_web AS (
      SELECT daily.day, daily.name, daily.screen, daily.detail, daily.count, daily.seconds
      FROM "UsageDaily" daily
      CROSS JOIN bounds
      WHERE daily.day <= ${metricsDay(Prisma.sql`bounds.as_of`)} AND daily.count > 0 AND daily.screen IN (${webScreens})
        AND CASE daily.name
          WHEN 'page_viewed' THEN daily.detail IN ('direct', 'internal', 'search', 'github', 'other')
          WHEN 'navigation_taken' THEN daily.detail <> daily.screen AND daily.detail IN (${webScreens})
          WHEN 'action_clicked' THEN daily.detail IN ('install_copy', 'sign_in', 'new_project', 'open_pipeline')
          WHEN 'setup_attempted' THEN daily.detail IN ('connect', 'register')
          WHEN 'visible_interval' THEN daily.detail = 'visible' AND daily.seconds BETWEEN daily.count AND daily.count::bigint * 1800
          ELSE FALSE
        END
    ), web_totals AS (
      SELECT name, screen, detail, SUM(count) AS count,
        CASE WHEN name = 'visible_interval' THEN SUM(seconds) ELSE 0 END AS seconds
      FROM eligible_web CROSS JOIN bounds WHERE day >= bounds.from_day AND day < bounds.until_day
      GROUP BY name, screen, detail
    ), account_dates AS (
      SELECT MIN(evidence.day) FILTER (WHERE evidence.kind = 'connected') AS connection,
        MIN(evidence.day) FILTER (WHERE evidence.kind = 'backlog_edit') AS edit
      FROM "UsageAccountDay" evidence
      JOIN eligible_accounts account ON account.id = evidence."userId"
      CROSS JOIN bounds WHERE evidence.at <= bounds.as_of
    ), plan_dates AS (
      SELECT MIN(change.at) AS at
      FROM "UsagePlanChange" change JOIN eligible_accounts account ON account.id = change."userId"
      CROSS JOIN bounds WHERE change.at <= bounds.as_of AND change.plan IN ('free', 'pro', 'max')
      UNION ALL
      SELECT MIN(snapshot.at) AS at
      ${metricsItemScope}
      JOIN "UsageRunPlan" snapshot ON snapshot."runId" = item.id AND snapshot.at = item."createdAt"
      CROSS JOIN bounds WHERE snapshot.at <= bounds.as_of AND snapshot.plan IN ('free', 'pro', 'max')
    )
    SELECT jsonb_build_object(
      'web', jsonb_build_object('since', (SELECT TO_CHAR(MIN(day), 'YYYY-MM-DD') FROM eligible_web),
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', name, 'screen', screen,
          'detail', detail, 'count', count, 'seconds', seconds) ORDER BY name, screen, detail) FROM web_totals), '[]'::jsonb)),
      'coverage', jsonb_build_object('firstConnectionDay', TO_CHAR(account_dates.connection, 'YYYY-MM-DD'),
        'firstEditDay', TO_CHAR(account_dates.edit, 'YYYY-MM-DD'),
        'firstPlanDay', (SELECT TO_CHAR(${metricsDay(Prisma.sql`MIN(at)`)}, 'YYYY-MM-DD') FROM plan_dates))
    ) AS data
    FROM account_dates
  `;
  if (!result) throw new Error("Usage coverage unavailable");
  return result.data;
}
