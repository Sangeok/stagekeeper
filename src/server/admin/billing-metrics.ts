import { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { allowIsolatedBillingIn, billablePlans, billingAccess, billingEvidence } from "./billing-evidence";
import { excludedMetricsGitHubIds, metricsContext, metricsDay, metricsPermission, metricsPeriod, metricsTimezone, type MetricsPeriod } from "./metrics-access";
import { usageSignups } from "./usage-analytics-context";

const count = z.int().nonnegative();
const volume = z.strictObject({ payments: count, refunds: count, paidCents: count, refundedCents: count });
const dataSchema = z.strictObject({
  currency: z.literal("USD"),
  current: z.strictObject({
    free: count, pro: count, max: count, manualPaidPlans: count,
    paidAccounts: count, paidContracts: count, monthly: count, yearly: count, arrCents: count,
    cancelScheduled: count, pastDue: count, trials: count, duplicates: count, mismatched: count,
  }),
  period: volume.extend({
    failed: count, pending: count, refundPending: count, refundFailed: count,
    payers: count, paidTaxCents: count, refundedTaxCents: count,
  }),
  daily: z.array(volume.extend({ day: z.iso.date() })).min(1).max(90),
  plans: z.array(z.strictObject({ plan: z.enum(billablePlans), paidCents: count, refundedCents: count, contracts: count, arrCents: count })).length(2),
  conversion: z.strictObject({ eligible: count, converted: count, observing: count }),
  continuity: z.strictObject({ startingContracts: count, endedContracts: count, startingAccounts: count, retainedAccounts: count }),
});

type CoverageRow = {
  accounts: bigint; covered: bigint; stale: bigint; oldestAt: Date | null; latestAt: Date | null;
};

const billingCoverage = Prisma.sql`
  billing_population AS (
    SELECT account.* FROM eligible_accounts account CROSS JOIN bounds WHERE account."createdAt" <= bounds.as_of
  ), ${billingEvidence},
  coverage AS (
    SELECT COUNT(*) AS accounts, COUNT(observed_at) AS covered, COUNT(*) FILTER (WHERE stale) AS stale,
      MIN(observed_at) AS "oldestAt", MAX(observed_at) AS "latestAt"
    FROM billing_accounts
  ), complete_billing AS (
    SELECT 1 FROM coverage WHERE accounts = covered AND stale = 0
  )
`;
const billingIsPaid = Prisma.sql`agreement.is_effective AND agreement.first_paid_at IS NOT NULL`;
const billingArrCents = Prisma.sql`agreement."amountCents"::bigint * CASE WHEN agreement.interval = 'month' THEN 12 ELSE 1 END`;
const billingPeriodMovement = Prisma.sql`movement.at >= bounds.from_at AND movement.at < bounds.until_at AND movement.at <= bounds.as_of`;

function checkedCoverage(row: CoverageRow) {
  return {
    accounts: count.parse(Number(row.accounts)), covered: count.parse(Number(row.covered)), stale: count.parse(Number(row.stale)),
    oldestAt: row.oldestAt, latestAt: row.latestAt,
  };
}

const periodFacts = Prisma.sql`
  period_movements AS (
    SELECT movement.kind, movement.plan, movement."amountCents", movement."taxCents", agreement."userId",
      ${metricsDay(Prisma.sql`movement.at`)} AS day
    FROM "BillingMovement" movement
    JOIN metric_agreements agreement ON agreement.key = movement."agreementKey"
    CROSS JOIN bounds
    WHERE ${billingPeriodMovement}
  ), period_totals AS (
    SELECT COUNT(*) FILTER (WHERE kind = 'paid') AS payments,
      COUNT(*) FILTER (WHERE kind = 'refunded') AS refunds,
      COUNT(*) FILTER (WHERE kind = 'failed') AS failed,
      COUNT(*) FILTER (WHERE kind = 'pending') AS pending,
      COUNT(*) FILTER (WHERE kind = 'refund_pending') AS refund_pending,
      COUNT(*) FILTER (WHERE kind = 'refund_failed') AS refund_failed,
      COUNT(DISTINCT "userId") FILTER (WHERE kind = 'paid') AS payers,
      COALESCE(SUM("amountCents") FILTER (WHERE kind = 'paid'), 0) AS paid_cents,
      COALESCE(SUM("amountCents") FILTER (WHERE kind = 'refunded'), 0) AS refunded_cents,
      COALESCE(SUM("taxCents") FILTER (WHERE kind = 'paid'), 0) AS paid_tax_cents,
      COALESCE(SUM("taxCents") FILTER (WHERE kind = 'refunded'), 0) AS refunded_tax_cents
    FROM period_movements
  ), movements_by_day AS (
    SELECT day, COUNT(*) FILTER (WHERE kind = 'paid') AS payments, COUNT(*) FILTER (WHERE kind = 'refunded') AS refunds,
      SUM("amountCents") FILTER (WHERE kind = 'paid') AS paid_cents, SUM("amountCents") FILTER (WHERE kind = 'refunded') AS refunded_cents
    FROM period_movements GROUP BY day
  ), movements_by_plan AS (
    SELECT plan, SUM("amountCents") FILTER (WHERE kind = 'paid') AS paid_cents,
      SUM("amountCents") FILTER (WHERE kind = 'refunded') AS refunded_cents
    FROM period_movements GROUP BY plan
  ), days AS (
    SELECT bounds.from_day + offset_day AS day
    FROM bounds CROSS JOIN LATERAL GENERATE_SERIES(0, bounds.until_day - bounds.from_day - 1) AS offsets(offset_day)
  )
`;

const customerHistory = Prisma.sql`
  signups AS (${usageSignups}),
  first_payments AS (
    SELECT agreement."userId", MIN(agreement.first_paid_at) AS first_paid_at
    FROM metric_agreements agreement
    JOIN signups ON signups.id = agreement."userId"
    CROSS JOIN bounds
    WHERE agreement."startedAt" <= bounds.as_of
    GROUP BY agreement."userId"
  ), conversion AS (
    SELECT COUNT(*) FILTER (WHERE signup.joined_at + INTERVAL '168 hours' <= bounds.as_of) AS eligible,
      COUNT(*) FILTER (WHERE signup.joined_at + INTERVAL '168 hours' > bounds.as_of) AS observing,
      COUNT(*) FILTER (
        WHERE signup.joined_at + INTERVAL '168 hours' <= bounds.as_of
          AND payment.first_paid_at >= signup.joined_at AND payment.first_paid_at < signup.joined_at + INTERVAL '168 hours'
      ) AS converted
    FROM signups signup
    JOIN metric_accounts account ON account.id = signup.id
    LEFT JOIN first_payments payment ON payment."userId" = signup.id
    CROSS JOIN bounds
  ), starting_contracts AS (
    SELECT agreement."userId", agreement."endedAt"
    FROM metric_agreements agreement CROSS JOIN bounds
    WHERE agreement."startedAt" < bounds.from_at AND agreement.first_paid_at < bounds.from_at
      AND (agreement."endedAt" IS NULL OR agreement."endedAt" >= bounds.from_at)
  ), ending_accounts AS (
    SELECT DISTINCT agreement."userId"
    FROM metric_agreements agreement CROSS JOIN bounds
    WHERE (bounds.until_at > bounds.as_of AND agreement.is_paid)
      OR (bounds.until_at <= bounds.as_of AND agreement."startedAt" < bounds.until_at
        AND agreement.first_paid_at < bounds.until_at
        AND (agreement."endedAt" IS NULL OR agreement."endedAt" >= bounds.until_at))
  ), continuity AS (
    SELECT COUNT(*) AS starting_contracts, COUNT(DISTINCT starting."userId") AS starting_accounts,
      COUNT(*) FILTER (WHERE starting."endedAt" >= bounds.from_at AND starting."endedAt" < bounds.until_at
        AND starting."endedAt" <= bounds.as_of) AS ended_contracts,
      COUNT(DISTINCT ending."userId") AS retained_accounts
    FROM starting_contracts starting
    LEFT JOIN ending_accounts ending ON ending."userId" = starting."userId"
    CROSS JOIN bounds
  )
`;

async function readBillingMetricsIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: readonly number[]) {
  const [row] = await tx.$queryRaw<(CoverageRow & { data: unknown })[]>`
    WITH ${metricsContext(period, exclusions)},
    ${billingCoverage}, ${billingAccess}, metric_accounts AS (
      SELECT access.id, access.plan, access.source, issues.duplicate, issues.mismatch
      FROM billing_access access JOIN billing_issues issues USING (id)
      CROSS JOIN complete_billing
    ), metric_agreements AS (
      SELECT agreement.*,
        ${billingIsPaid} AS is_paid, ${billingArrCents} AS arr_cents
      FROM billing_agreements agreement JOIN metric_accounts account ON account.id = agreement."userId"
    ), account_totals AS (
      SELECT COUNT(*) FILTER (WHERE plan = 'free') AS free, COUNT(*) FILTER (WHERE plan = 'pro') AS pro,
        COUNT(*) FILTER (WHERE plan = 'max') AS max, COUNT(*) FILTER (WHERE plan <> 'free' AND source = 'manual') AS manual,
        COUNT(*) FILTER (WHERE duplicate) AS duplicates, COUNT(*) FILTER (WHERE mismatch) AS mismatched
      FROM metric_accounts
    ), contract_totals AS (
      SELECT COUNT(DISTINCT "userId") FILTER (WHERE is_paid) AS paid_accounts, COUNT(*) FILTER (WHERE is_paid) AS paid_contracts,
        COUNT(*) FILTER (WHERE is_paid AND interval = 'month') AS monthly,
        COUNT(*) FILTER (WHERE is_paid AND interval = 'year') AS yearly,
        COALESCE(SUM(arr_cents) FILTER (WHERE is_paid), 0) AS arr_cents,
        COUNT(*) FILTER (WHERE is_effective AND "cancelAtPeriodEnd") AS cancel_scheduled,
        COUNT(*) FILTER (WHERE status = 'past_due') AS past_due,
        COUNT(*) FILTER (WHERE status = 'trialing') AS trials
      FROM metric_agreements
    ), contracts_by_plan AS (
      SELECT plan, COUNT(*) AS contracts, SUM(arr_cents) AS arr_cents
      FROM metric_agreements WHERE is_paid GROUP BY plan
    ), ${periodFacts}, ${customerHistory}
    SELECT coverage.*, CASE WHEN coverage.accounts = coverage.covered AND coverage.stale = 0 THEN jsonb_build_object(
      'currency', 'USD',
      'current', jsonb_build_object(
        'free', accounts.free, 'pro', accounts.pro, 'max', accounts.max, 'manualPaidPlans', accounts.manual,
        'paidAccounts', contracts.paid_accounts, 'paidContracts', contracts.paid_contracts,
        'monthly', contracts.monthly, 'yearly', contracts.yearly, 'arrCents', contracts.arr_cents,
        'cancelScheduled', contracts.cancel_scheduled, 'pastDue', contracts.past_due, 'trials', contracts.trials,
        'duplicates', accounts.duplicates, 'mismatched', accounts.mismatched),
      'period', jsonb_build_object(
        'payments', period.payments, 'refunds', period.refunds, 'failed', period.failed, 'pending', period.pending,
        'refundPending', period.refund_pending, 'refundFailed', period.refund_failed, 'payers', period.payers,
        'paidCents', period.paid_cents, 'refundedCents', period.refunded_cents,
        'paidTaxCents', period.paid_tax_cents, 'refundedTaxCents', period.refunded_tax_cents),
      'daily', (SELECT jsonb_agg(jsonb_build_object(
        'day', to_char(days.day, 'YYYY-MM-DD'), 'payments', COALESCE(movement.payments, 0), 'refunds', COALESCE(movement.refunds, 0),
        'paidCents', COALESCE(movement.paid_cents, 0), 'refundedCents', COALESCE(movement.refunded_cents, 0)) ORDER BY days.day)
        FROM days LEFT JOIN movements_by_day movement USING (day)),
      'plans', (SELECT jsonb_agg(jsonb_build_object(
        'plan', plans.plan, 'paidCents', COALESCE(movement.paid_cents, 0), 'refundedCents', COALESCE(movement.refunded_cents, 0),
        'contracts', COALESCE(agreement.contracts, 0), 'arrCents', COALESCE(agreement.arr_cents, 0)) ORDER BY plans.ordinal)
        FROM (VALUES ('pro', 1), ('max', 2)) AS plans(plan, ordinal)
        LEFT JOIN movements_by_plan movement USING (plan)
        LEFT JOIN contracts_by_plan agreement USING (plan)),
      'conversion', jsonb_build_object('eligible', conversion.eligible, 'converted', conversion.converted, 'observing', conversion.observing),
      'continuity', jsonb_build_object('startingContracts', continuity.starting_contracts, 'endedContracts', continuity.ended_contracts,
        'startingAccounts', continuity.starting_accounts, 'retainedAccounts', continuity.retained_accounts)
    ) END AS data
    FROM coverage CROSS JOIN account_totals accounts CROSS JOIN contract_totals contracts CROSS JOIN period_totals period
    CROSS JOIN conversion CROSS JOIN continuity
  `;
  const coverage = checkedCoverage(row);
  if (row.data === null) return { state: "withheld" as const, coverage, data: null };
  const data = dataSchema.parse(row.data);
  const { payments, refunds, failed, pending, refundPending, refundFailed } = data.period;
  return { state: billingState(payments || refunds || failed || pending || refundPending || refundFailed), coverage, data };
}

function billingState(movements: number | boolean) {
  return movements ? "ready" as const : "empty" as const;
}

const billingSummaryData = z.strictObject({
  currency: z.literal("USD"),
  period: volume,
  current: z.strictObject({ paidAccounts: count, arrCents: count }),
});

export async function readDashboardBillingIn(tx: Prisma.TransactionClient, period: MetricsPeriod, exclusions: number[]) {
  const [row] = await tx.$queryRaw<(CoverageRow & { data: unknown; hasMovements: boolean })[]>`
    WITH ${metricsContext(period, exclusions)}, ${billingCoverage}, contracts AS (
      SELECT COUNT(DISTINCT agreement."userId") FILTER (WHERE ${billingIsPaid}) AS paid_accounts,
        COALESCE(SUM(${billingArrCents}) FILTER (WHERE ${billingIsPaid}), 0) AS arr_cents
      FROM billing_agreements agreement CROSS JOIN complete_billing
    ), movements AS (
      SELECT COUNT(*) > 0 AS has_movements, COUNT(*) FILTER (WHERE movement.kind = 'paid') AS payments,
        COUNT(*) FILTER (WHERE movement.kind = 'refunded') AS refunds,
        COALESCE(SUM(movement."amountCents") FILTER (WHERE movement.kind = 'paid'), 0) AS paid_cents,
        COALESCE(SUM(movement."amountCents") FILTER (WHERE movement.kind = 'refunded'), 0) AS refunded_cents
      FROM "BillingMovement" movement JOIN billing_agreements agreement ON agreement.key = movement."agreementKey"
      CROSS JOIN complete_billing CROSS JOIN bounds
      WHERE ${billingPeriodMovement}
    )
    SELECT coverage.*, movements.has_movements AS "hasMovements",
      CASE WHEN coverage.accounts = coverage.covered AND coverage.stale = 0 THEN jsonb_build_object(
        'currency', 'USD', 'period', jsonb_build_object('payments', movements.payments, 'refunds', movements.refunds,
          'paidCents', movements.paid_cents, 'refundedCents', movements.refunded_cents),
        'current', jsonb_build_object('paidAccounts', contracts.paid_accounts, 'arrCents', contracts.arr_cents)) END AS data
    FROM coverage CROSS JOIN movements CROSS JOIN contracts
  `;
  if (!row) throw new Error("Dashboard billing unavailable");
  const coverage = checkedCoverage(row);
  if (row.data === null) return { state: "withheld" as const, coverage, data: null };
  return { state: billingState(z.boolean().parse(row.hasMovements)), coverage, data: billingSummaryData.parse(row.data) };
}

export async function billingMetricsIn(tx: Prisma.TransactionClient, body: unknown, permissions: readonly string[], asOf: Date, owner = false) {
  if (!metricsPermission(permissions, "billing.metrics")) return { status: 403 };
  const period = metricsPeriod(body, asOf);
  if (!period) return { status: 400 };
  const base = { version: 1, timezone: metricsTimezone, from: period.from, until: period.until, asOf };
  if (!await allowIsolatedBillingIn(tx, owner)) return { status: 200, data: { ...base, state: "withheld", coverage: null, data: null } };
  const exclusions = excludedMetricsGitHubIds(process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS);
  return { status: 200, data: { ...base, ...await readBillingMetricsIn(tx, period, exclusions) } };
}
