import { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { billablePlans, billingAccess, billingEvidence, billingIntervals, billingKinds, billingStatuses } from "./billing-evidence";

const pageSize = 20;
const count = z.int().nonnegative();
const instant = z.iso.datetime({ precision: 3 });
const status = z.enum(billingStatuses);
const interval = z.enum(billingIntervals);
const contractFields = {
  plan: z.enum(billablePlans),
  interval,
  amountCents: count,
};
const agreementSchema = z.strictObject({
  ...contractFields,
  status,
  startedAt: instant.nullable(),
  endedAt: instant.nullable(),
  periodEnd: instant,
  cancelAtPeriodEnd: z.boolean(),
  hasPayment: z.boolean(),
});
const entrySchema = z.strictObject({
  ...contractFields,
  at: instant,
  kind: z.enum(billingKinds),
  taxCents: count,
});

const agreementsSchema = z.array(agreementSchema).max(10);
const entriesSchema = z.array(entrySchema).max(pageSize);

type MemberRow = {
  plan: "free" | "pro" | "max";
  source: "default" | "manual" | "polar" | "unknown";
  polarStatus: string | null;
  billingInterval: string | null;
  periodEnd: Date | null;
  cancelAtPeriodEnd: boolean | null;
  syncedAt: Date | null;
  observedAt: Date | null;
  stale: boolean;
  duplicate: boolean;
  mismatch: boolean;
  pastDue: boolean;
  cancelScheduled: boolean;
  agreementTotal: bigint;
  page: bigint;
  total: bigint;
  agreements: unknown;
  entries: unknown;
};

function formatUtc(timestamp: Prisma.Sql) {
  return Prisma.sql`to_char(${timestamp}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

function appliedAccess(row: MemberRow, asOf: Date) {
  const polar = row.source === "polar";
  return {
    plan: row.plan,
    source: row.source,
    status: polar ? status.safeParse(row.polarStatus).data ?? null : null,
    interval: polar ? interval.safeParse(row.billingInterval).data ?? null : null,
    periodEnd: polar ? row.periodEnd : null,
    cancelAtPeriodEnd: polar ? row.cancelAtPeriodEnd : null,
    syncedAt: polar && row.syncedAt && row.syncedAt <= asOf ? row.syncedAt : null,
  };
}

export async function memberBilling(tx: Prisma.TransactionClient, memberRef: string, page: number, asOf: Date) {
  const [row] = await tx.$queryRaw<MemberRow[]>`
    WITH bounds AS (SELECT ${asOf}::timestamp AS as_of),
    billing_population AS (SELECT id, "createdAt" FROM "User" WHERE id = ${memberRef}),
    ${billingEvidence}, ${billingAccess},
    agreement_totals AS (
      SELECT COUNT(*) AS total, COALESCE(BOOL_OR(status = 'past_due'), FALSE) AS past_due,
        COALESCE(BOOL_OR(is_effective AND "cancelAtPeriodEnd"), FALSE) AS cancel_scheduled
      FROM billing_agreements
    ), recent_agreements AS (
      SELECT * FROM billing_agreements ORDER BY is_effective DESC, "periodEnd" DESC, key COLLATE "C" LIMIT 10
    ), entries AS (
      SELECT movement.*
      FROM "BillingMovement" movement JOIN billing_agreements agreement ON agreement.key = movement."agreementKey"
    ), entry_totals AS (
      SELECT COUNT(*) AS total, LEAST(${page}::bigint, GREATEST(1, (COUNT(*) + ${pageSize - 1}) / ${pageSize})) AS page
      FROM entries
    ), recent_entries AS (
      SELECT * FROM entries ORDER BY at DESC, key COLLATE "C" LIMIT ${pageSize}
      OFFSET (SELECT (page - 1) * ${pageSize} FROM entry_totals)
    )
    SELECT access.plan, access.source, subscription."polarStatus", subscription."billingInterval",
      subscription."currentPeriodEnd" AS "periodEnd", subscription."cancelAtPeriodEnd", subscription."syncedAt",
      account.observed_at AS "observedAt", account.stale, issues.duplicate, issues.mismatch,
      agreement.past_due AS "pastDue", agreement.cancel_scheduled AS "cancelScheduled",
      agreement.total AS "agreementTotal", movement.total, movement.page,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'plan', plan, 'interval', interval, 'status', status, 'amountCents', "amountCents",
        'startedAt', ${formatUtc(Prisma.sql`"startedAt"`)}, 'endedAt', ${formatUtc(Prisma.sql`"endedAt"`)},
        'periodEnd', ${formatUtc(Prisma.sql`"periodEnd"`)}, 'cancelAtPeriodEnd', "cancelAtPeriodEnd",
        'hasPayment', first_paid_at IS NOT NULL
      ) ORDER BY is_effective DESC, "periodEnd" DESC, key COLLATE "C") FROM recent_agreements), '[]'::jsonb) AS agreements,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'at', ${formatUtc(Prisma.sql`at`)}, 'plan', plan, 'interval', interval, 'kind', kind,
        'amountCents', "amountCents", 'taxCents', CASE WHEN kind IN ('paid', 'refunded') THEN "taxCents" ELSE 0 END
      ) ORDER BY at DESC, key COLLATE "C") FROM recent_entries), '[]'::jsonb) AS entries
    FROM billing_accounts account
    JOIN billing_access access USING (id)
    JOIN billing_issues issues USING (id)
    LEFT JOIN "Subscription" subscription ON subscription."userId" = account.id
    CROSS JOIN agreement_totals agreement CROSS JOIN entry_totals movement
  `;
  if (!row) return null;
  const issues = [
    row.duplicate && "duplicate",
    row.mismatch && "mismatch",
    row.pastDue && "past_due",
    row.cancelScheduled && "cancel_scheduled",
  ].filter(issue => typeof issue === "string");
  return {
    version: 1, asOf, memberRef, access: appliedAccess(row, asOf),
    coverage: { state: row.observedAt ? row.stale ? "stale" : "fresh" : "missing", observedAt: row.observedAt },
    issues,
    agreements: agreementsSchema.parse(row.agreements),
    agreementTotal: count.parse(Number(row.agreementTotal)),
    page: z.int().positive().parse(Number(row.page)),
    pageSize,
    total: count.parse(Number(row.total)),
    entries: entriesSchema.parse(row.entries),
  };
}
