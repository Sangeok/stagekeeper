import { REPORT_AGENTS } from "@harness/shared/plans/limits.mjs";
import { Prisma } from "@/generated/prisma/client";
import { MODEL_ATTEMPT_REASON_MESSAGES } from "@/server/pipeline/api";
import { metricsContext, type MetricsPeriod } from "./metrics-access";
import { durationDistribution, type Breakdown } from "./metrics-distribution";
import { exactModels, type ModelEvidence } from "./pipeline-metrics-evidence";

type AttemptMetrics = {
  attempts: { groups: number; firstSuccess: number; retried: number; retries: number; unresolved: number };
  breakdown: Breakdown[];
  issues?: { code: "installation" | "model" | "permission" | "completion" | "stopped" | "other"; count: number }[];
  models?: ModelEvidence[];
};

const roles = Prisma.join(["main-loop", ...REPORT_AGENTS]);
const gpt = "^gpt-([0-9]+([.][0-9]+)?[a-z]?(-(mini|nano|turbo|preview|codex|spark|pro|[0-9]{4}(-[0-9]{2}){2}))*|6[.][0-9]+-(astra|sol|terra|luna))$";
const claude = "^(opus|sonnet|haiku|claude-((opus|sonnet|haiku)-[0-9]+(-[0-9]+)*|[0-9]+(-[0-9]+)*-(opus|sonnet|haiku))(-[0-9]{8}|-latest)?)$";
function modelFamily(model: Prisma.Sql) {
  return Prisma.sql`CASE WHEN ${model} IS NULL THEN 'unknown'
    WHEN ${model} ~ ${gpt} THEN 'gpt' WHEN ${model} ~ ${claude} THEN 'claude' ELSE 'other' END`;
}

function modelCode(column: Prisma.Sql) {
  const codes = Object.entries(exactModels).map(([name, code]) => Prisma.sql`WHEN ${name} THEN ${code}`);
  return Prisma.sql`CASE WHEN ${column} IS NULL THEN 'unknown'
    ELSE CASE ${column} COLLATE "C" ${Prisma.join(codes, " ")} ELSE 'other' END END`;
}

const modelColumns = Prisma.sql`
  , ${modelCode(Prisma.sql`attempt."requestedModel"`)} AS exact_requested
  , ${modelCode(Prisma.sql`attempt."observedModel"`)} AS exact_observed
`;
const breakdownTotals = Prisma.sql`
  COUNT(*) AS total, COUNT(*) FILTER (WHERE verdict = 'done') AS success,
  COUNT(*) FILTER (WHERE verdict = 'failed') AS failed, COUNT(*) FILTER (WHERE verdict = 'unknown') AS unknown,
  ${durationDistribution} AS duration
`;
const breakdownRows = Prisma.sql`
  jsonb_agg(jsonb_build_object(
    'dimension', dimension, 'label', label, 'total', total, 'success', success, 'failed', failed, 'unknown', unknown, 'duration', duration
  ) ORDER BY dimension COLLATE "C", label COLLATE "C")
`;
const modelCounts = Prisma.sql`
  , model_dimensions AS (
    SELECT dimension, label, ${breakdownTotals} FROM window_attempts a
    CROSS JOIN LATERAL (VALUES ('requested', a.exact_requested), ('observed', a.exact_observed)) d(dimension, label)
    GROUP BY dimension, label
  )
`;
const modelJson = Prisma.sql`
  || jsonb_build_object('models', COALESCE((SELECT ${breakdownRows} FROM model_dimensions), '[]'::jsonb))
`;

const issueColumn = Prisma.sql`
  , CASE WHEN attempt.state IN ('failed', 'uncertain', 'retry') THEN
    CASE attempt.reason COLLATE "C"
      WHEN ${MODEL_ATTEMPT_REASON_MESSAGES.installation} THEN 'installation'
      WHEN ${MODEL_ATTEMPT_REASON_MESSAGES.model} THEN 'model'
      WHEN ${MODEL_ATTEMPT_REASON_MESSAGES.permission} THEN 'permission'
      WHEN ${MODEL_ATTEMPT_REASON_MESSAGES.completion} THEN 'completion'
      WHEN ${MODEL_ATTEMPT_REASON_MESSAGES.failed} THEN 'stopped'
      ELSE 'other'
    END
  END AS issue
`;

const issueCounts = Prisma.sql`
  || jsonb_build_object('issues', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('code', issue, 'count', total) ORDER BY issue COLLATE "C")
    FROM (SELECT issue, COUNT(*) AS total FROM window_attempts WHERE issue IS NOT NULL GROUP BY issue) issues
  ), '[]'::jsonb))
`;

export async function readPipelineAttemptMetricsIn(
  tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: number[], withDiagnostics: boolean, withEvidence: boolean,
) {
  const [result] = await tx.$queryRaw<{ data: AttemptMetrics }[]>`
    WITH ${metricsContext(period, exclusions)},
    window_attempts AS (
      SELECT attempt."projectId", attempt."runKind", attempt."runId", attempt."entryId", attempt.actor, attempt.round,
        CASE WHEN attempt.actor IN (${roles}) THEN attempt.actor ELSE 'other' END AS role,
        CASE WHEN attempt.client IN ('claude', 'codex') THEN attempt.client ELSE 'unknown' END AS client,
        ${modelFamily(Prisma.sql`attempt."requestedModel"`)} AS requested,
        ${modelFamily(Prisma.sql`attempt."observedModel"`)} AS observed,
        CASE WHEN attempt.state IN ('done', 'failed') AND attempt."endedAt" BETWEEN attempt."createdAt" AND bounds.as_of
          THEN attempt.state ELSE 'unknown' END AS verdict,
        CASE WHEN attempt."endedAt" BETWEEN attempt."createdAt" AND bounds.as_of
          THEN EXTRACT(EPOCH FROM attempt."endedAt" - attempt."createdAt") * 1000 END AS elapsed_ms
        ${withDiagnostics ? issueColumn : Prisma.empty}
        ${withEvidence ? modelColumns : Prisma.empty}
      FROM "ModelAttempt" attempt JOIN eligible_projects project ON project.id = attempt."projectId"
      CROSS JOIN bounds
      WHERE attempt."createdAt" >= bounds.from_at AND attempt."createdAt" < bounds.until_at AND attempt."createdAt" <= bounds.as_of
    ), candidates AS (
      SELECT DISTINCT "projectId", "runKind", "runId", "entryId", actor, round FROM window_attempts
    ), group_members AS (
      SELECT attempt.id, attempt."projectId", attempt."runKind", attempt."runId", attempt."entryId", attempt.actor, attempt.round, attempt."createdAt",
        CASE WHEN attempt.state IN ('done', 'failed') AND attempt."endedAt" BETWEEN attempt."createdAt" AND bounds.as_of
          THEN attempt.state ELSE 'unknown' END AS verdict
      FROM "ModelAttempt" attempt JOIN candidates USING ("projectId", "runKind", "runId", "entryId", actor, round)
      CROSS JOIN bounds WHERE attempt."createdAt" <= bounds.as_of
    ), ordered AS (
      SELECT MIN("createdAt") OVER member_group AS first_at,
        FIRST_VALUE(verdict) OVER oldest_first AS first_verdict,
        COUNT(*) OVER member_group AS attempts,
        verdict AS final_verdict,
        ROW_NUMBER() OVER newest_first AS latest
      FROM group_members
      WINDOW member_group AS (PARTITION BY "projectId", "runKind", "runId", "entryId", actor, round),
        oldest_first AS (member_group ORDER BY "createdAt", id),
        newest_first AS (member_group ORDER BY "createdAt" DESC, id DESC)
    ), started_groups AS (
      SELECT first_verdict, attempts, final_verdict IN ('done', 'failed') AS resolved
      FROM ordered CROSS JOIN bounds WHERE latest = 1 AND first_at >= bounds.from_at AND first_at < bounds.until_at
    ), group_totals AS (
      SELECT COUNT(*) FILTER (WHERE resolved) AS groups,
        COUNT(*) FILTER (WHERE resolved AND first_verdict = 'done') AS first_success,
        COUNT(*) FILTER (WHERE resolved AND attempts > 1) AS retried,
        COALESCE(SUM(attempts - 1) FILTER (WHERE resolved), 0) AS retries,
        COUNT(*) FILTER (WHERE NOT resolved) AS unresolved
      FROM started_groups
    ), dimensions AS (
      SELECT dimension, label, ${breakdownTotals}
      FROM window_attempts a
      CROSS JOIN LATERAL (VALUES ('role', a.role), ('client', a.client), ('requested', a.requested), ('observed', a.observed)) d(dimension, label)
      GROUP BY dimension, label
    )
    ${withEvidence ? modelCounts : Prisma.empty}
    SELECT jsonb_build_object(
      'attempts', jsonb_build_object('groups', groups, 'firstSuccess', first_success,
        'retried', retried, 'retries', retries, 'unresolved', unresolved),
      'breakdown', COALESCE((SELECT ${breakdownRows} FROM dimensions), '[]'::jsonb)
    ) ${withDiagnostics ? issueCounts : Prisma.empty} ${withEvidence ? modelJson : Prisma.empty} AS data
    FROM group_totals
  `;
  if (!result) throw new Error("Attempt metrics unavailable");
  return result.data;
}
