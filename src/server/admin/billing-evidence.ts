import { Prisma } from "@/generated/prisma/client";
import { normalizedPlanSql } from "./member-page";
export { allowFixedSyntheticMetricsIn as allowIsolatedBillingIn } from "./metrics-access";
export const billingStatuses = ["active", "trialing", "past_due", "paused", "canceled", "unpaid", "incomplete", "incomplete_expired", "trial_ended"] as const;
export const billablePlans = ["pro", "max"] as const;
export const billingIntervals = ["month", "year"] as const;
export const billingKinds = ["paid", "failed", "pending", "refunded", "refund_pending", "refund_failed"] as const;

export const billingEvidence = Prisma.sql`
  billing_observations AS (
    SELECT account.id, account."createdAt" AS joined_at, snapshot."observedAt" AS observed_at
    FROM billing_population account
    JOIN "BillingSnapshot" snapshot ON snapshot."userId" = account.id
    CROSS JOIN bounds
    WHERE snapshot."observedAt" BETWEEN account."createdAt" AND bounds.as_of
  ), agreement_evidence AS (
    SELECT agreement.*, observation.joined_at, observation.observed_at,
      MIN(movement.at) FILTER (WHERE movement.kind = 'paid') AS first_paid_at,
      COALESCE(BOOL_OR(movement.at NOT BETWEEN observation.joined_at AND observation.observed_at
        OR (movement.kind = 'paid' AND movement.at > agreement."endedAt")), FALSE) AS invalid_movement_at
    FROM billing_observations observation
    JOIN "BillingAgreement" agreement ON agreement."userId" = observation.id
    LEFT JOIN "BillingMovement" movement ON movement."agreementKey" = agreement.key
    GROUP BY agreement.key, observation.joined_at, observation.observed_at
  ), incomplete_billing_accounts AS (
    SELECT DISTINCT agreement."userId" AS id
    FROM agreement_evidence agreement
    WHERE agreement.invalid_movement_at OR agreement."periodEnd" <= agreement.joined_at
      OR agreement."startedAt" NOT BETWEEN agreement.joined_at AND agreement.observed_at
      OR agreement."endedAt" NOT BETWEEN agreement.joined_at AND agreement.observed_at
      OR (agreement.first_paid_at IS NOT NULL AND (
        agreement."startedAt" IS NULL OR (agreement."endedAt" IS NULL
          AND agreement.status IN ('canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'trial_ended'))
      ))
  ), billing_accounts AS (
    SELECT account.*, observation.observed_at,
      observation.observed_at < bounds.as_of - INTERVAL '36 hours' AS stale
    FROM billing_population account
    LEFT JOIN incomplete_billing_accounts incomplete USING (id)
    LEFT JOIN billing_observations observation ON observation.id = account.id AND incomplete.id IS NULL
    CROSS JOIN bounds
  ), billing_agreements AS (
    SELECT agreement.*,
      (agreement.status IN ('active', 'past_due', 'paused') AND agreement."startedAt" IS NOT NULL
        AND agreement."startedAt" <= bounds.as_of
        AND (agreement."endedAt" IS NULL OR agreement."endedAt" > bounds.as_of)) AS is_effective
    FROM agreement_evidence agreement
    JOIN billing_accounts account ON account.id = agreement."userId" AND account.observed_at IS NOT NULL
    CROSS JOIN bounds
  )
`;

export const billingAccess = Prisma.sql`
  billing_access AS (
    SELECT account.id, account.observed_at,
      ${normalizedPlanSql(Prisma.sql`subscription.plan`)} AS plan,
      CASE
        WHEN subscription.id IS NULL THEN 'default'
        WHEN subscription.source IN ('polar', 'manual') THEN subscription.source
        ELSE 'unknown'
      END AS source,
      CASE WHEN subscription.source = 'polar' AND subscription."polarSubscriptionId" <> '' THEN
        encode(sha256(convert_to('subscription:' || subscription."polarSubscriptionId", 'UTF8')), 'hex')
      END AS polar_key
    FROM billing_accounts account
    LEFT JOIN "Subscription" subscription ON subscription."userId" = account.id
  ), billing_candidates AS (
    SELECT agreement."userId", agreement.key, agreement.plan,
      DENSE_RANK() OVER (PARTITION BY agreement."userId" ORDER BY (agreement.plan = 'max') DESC, agreement."periodEnd" DESC) AS rank
    FROM billing_agreements agreement
    WHERE agreement.status IN ('active', 'trialing', 'past_due')
  ), billing_issues AS (
    SELECT access.id, COUNT(candidate.key) > 1 AS duplicate,
      CASE
        WHEN access.observed_at IS NULL THEN FALSE
        WHEN COUNT(candidate.key) = 0 THEN access.source = 'polar' AND access.plan <> 'free'
        ELSE NOT COALESCE(BOOL_OR(candidate.rank = 1 AND access.source = 'polar'
          AND access.plan = candidate.plan AND access.polar_key = candidate.key), FALSE)
      END AS mismatch
    FROM billing_access access
    LEFT JOIN billing_candidates candidate ON candidate."userId" = access.id
    GROUP BY access.id, access.observed_at, access.source, access.plan, access.polar_key
  )
`;
