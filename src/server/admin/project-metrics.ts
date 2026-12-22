import { Prisma } from "@/generated/prisma/client";
import { metricsCalendarDays, metricsContext, metricsCurrentAccounts, metricsCurrentProjects, metricsDay, metricsItemScope, readAnalyticsMetricsIn, type MetricsPeriod } from "./metrics-access";

type Distribution = { zero: number; one: number; twoToFive: number; sixPlus: number };
type ProjectActivity = { registered: number; runningProjects: number; runs: number };
type ProjectMetrics = {
  current: { accounts: number; projects: number; connected: number; selected: number; workspaces: number };
  distribution: { projects: Distribution; workspaces: Distribution };
  period: ProjectActivity;
  daily: ({ day: string } & ProjectActivity)[];
};

async function readProjectMetricsIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: readonly number[]) {
  const [result] = await tx.$queryRaw<{ data: ProjectMetrics }[]>`
    WITH ${metricsContext(period, exclusions)},
    current_accounts AS (${metricsCurrentAccounts}), current_projects AS (
      SELECT project.id, project."ownerUserId", project."createdAt" AS registered_at,
        project."disconnectedAt" IS NULL AS connected,
        project."disconnectedAt" IS NULL AND project.available AS selected
      ${metricsCurrentProjects}
    ), project_workspaces AS (
      SELECT project.id, COUNT(*) AS workspaces
      FROM current_projects project JOIN "Workspace" workspace ON workspace."projectId" = project.id
      GROUP BY project.id
    ), member_inventory AS (
      SELECT COUNT(project.id) AS projects, COUNT(*) FILTER (WHERE project.connected) AS connected,
        COUNT(*) FILTER (WHERE project.selected) AS selected, COALESCE(SUM(project_workspaces.workspaces), 0) AS workspaces
      FROM current_accounts account
      LEFT JOIN current_projects project ON project."ownerUserId" = account.id
      LEFT JOIN project_workspaces ON project_workspaces.id = project.id
      GROUP BY account.id
    ), current_totals AS (
      SELECT COUNT(*) AS accounts, COALESCE(SUM(projects), 0) AS projects,
        COALESCE(SUM(connected), 0) AS connected, COALESCE(SUM(selected), 0) AS selected,
        COALESCE(SUM(workspaces), 0) AS workspaces,
        jsonb_build_object(
          'projects', jsonb_build_object('zero', COUNT(*) FILTER (WHERE projects = 0), 'one', COUNT(*) FILTER (WHERE projects = 1),
            'twoToFive', COUNT(*) FILTER (WHERE projects BETWEEN 2 AND 5), 'sixPlus', COUNT(*) FILTER (WHERE projects >= 6)),
          'workspaces', jsonb_build_object('zero', COUNT(*) FILTER (WHERE workspaces = 0), 'one', COUNT(*) FILTER (WHERE workspaces = 1),
            'twoToFive', COUNT(*) FILTER (WHERE workspaces BETWEEN 2 AND 5), 'sixPlus', COUNT(*) FILTER (WHERE workspaces >= 6))
        ) AS distribution
      FROM member_inventory
    ), registrations AS (
      SELECT ${metricsDay(Prisma.sql`project.registered_at`)} AS day, COUNT(*) AS registered
      FROM current_projects project CROSS JOIN bounds
      WHERE project.registered_at >= bounds.from_at AND project.registered_at < bounds.until_at
      GROUP BY day
    ), run_starts AS (
      SELECT project.id AS project_id, ${metricsDay(Prisma.sql`item."createdAt"`)} AS day
      ${metricsItemScope}
      JOIN current_projects retained ON retained.id = project.id
      CROSS JOIN bounds
      WHERE item."createdAt" >= bounds.from_at AND item."createdAt" < bounds.until_at AND item."createdAt" <= bounds.as_of
    ), daily_runs AS (
      SELECT day, COUNT(DISTINCT project_id) AS running_projects, COUNT(*) AS runs
      FROM run_starts GROUP BY day
    ), run_totals AS (
      SELECT COUNT(DISTINCT project_id) AS running_projects, COUNT(*) AS runs FROM run_starts
    ), days AS (${metricsCalendarDays})
    SELECT jsonb_build_object(
      'current', jsonb_build_object('accounts', current.accounts, 'projects', current.projects,
        'connected', current.connected, 'selected', current.selected, 'workspaces', current.workspaces),
      'distribution', current.distribution,
      'period', jsonb_build_object('registered', (SELECT COALESCE(SUM(registered), 0) FROM registrations),
        'runningProjects', run_totals.running_projects, 'runs', run_totals.runs),
      'daily', (SELECT jsonb_agg(jsonb_build_object(
        'day', TO_CHAR(days.day, 'YYYY-MM-DD'), 'registered', COALESCE(registrations.registered, 0),
        'runningProjects', COALESCE(daily_runs.running_projects, 0), 'runs', COALESCE(daily_runs.runs, 0)
      ) ORDER BY days.day) FROM days LEFT JOIN registrations USING (day) LEFT JOIN daily_runs USING (day))
    ) AS data
    FROM current_totals current CROSS JOIN run_totals
  `;
  if (!result) throw new Error("Project metrics unavailable");
  const { data } = result;
  const counts = [
    ...Object.values(data.current),
    ...Object.values(data.distribution.projects),
    ...Object.values(data.distribution.workspaces),
    ...Object.values(data.period),
    ...data.daily.flatMap(day => [day.registered, day.runningProjects, day.runs]),
  ];
  if (counts.some(count => !Number.isSafeInteger(count) || count < 0)) throw new Error("Project metrics overflow");
  const state = data.period.registered || data.period.runs ? "ready" as const : "empty" as const;
  return { state, data };
}

export function projectMetricsIn(tx: Prisma.TransactionClient, body: unknown, permissions: readonly string[], asOf: Date, owner = false) {
  return readAnalyticsMetricsIn(tx, body, permissions, asOf, readProjectMetricsIn, owner);
}
