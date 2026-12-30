BEGIN;

CREATE TABLE "BillingCandidateScope" (
    "key" TEXT PRIMARY KEY CHECK ("key" ~ '^[a-f0-9]{64}$'),
    "environment" TEXT NOT NULL CHECK ("environment" = 'production'),
    "productsKey" TEXT NOT NULL CHECK ("productsKey" ~ '^[a-f0-9]{64}$'),
    "generation" BIGINT NOT NULL CHECK ("generation" > 0),
    "startedAt" TIMESTAMP(3) NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL CHECK ("observedAt" >= "startedAt")
);

CREATE UNIQUE INDEX "BillingCandidateScope_environment_key" ON "BillingCandidateScope" ("environment");

CREATE TABLE "BillingCandidateAgreement" (
    "key" TEXT PRIMARY KEY CHECK ("key" ~ '^[a-f0-9]{64}$'),
    "scopeKey" TEXT NOT NULL REFERENCES "BillingCandidateScope" ("key") ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "customerKey" TEXT NOT NULL CHECK ("customerKey" ~ '^[a-f0-9]{64}$'),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "modifiedAt" TIMESTAMP(3) CHECK ("modifiedAt" >= "createdAt"),
    "plan" TEXT NOT NULL CHECK ("plan" IN ('pro', 'max')),
    "interval" TEXT NOT NULL CHECK ("interval" IN ('month', 'year')),
    "status" TEXT NOT NULL CHECK (
        "status" IN ('incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused', 'trial_ended')
    ),
    "amountCents" INTEGER NOT NULL CHECK ("amountCents" >= 0),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL,
    CHECK ("startedAt" <= "periodEnd" AND "startedAt" <= "endedAt")
);

CREATE INDEX "BillingCandidateAgreement_scopeKey_idx" ON "BillingCandidateAgreement" ("scopeKey");
CREATE INDEX "BillingCandidateAgreement_userId_idx" ON "BillingCandidateAgreement" ("userId");

CREATE TABLE "BillingCandidateOrder" (
    "key" TEXT PRIMARY KEY CHECK ("key" ~ '^[a-f0-9]{64}$'),
    "agreementKey" TEXT NOT NULL REFERENCES "BillingCandidateAgreement" ("key") ON DELETE CASCADE ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "modifiedAt" TIMESTAMP(3) CHECK ("modifiedAt" >= "createdAt"),
    "plan" TEXT NOT NULL CHECK ("plan" IN ('pro', 'max')),
    "interval" TEXT NOT NULL CHECK ("interval" IN ('month', 'year')),
    "status" TEXT NOT NULL CHECK ("status" IN ('draft', 'pending', 'paid', 'refunded', 'partially_refunded', 'void')),
    "amountCents" INTEGER NOT NULL CHECK ("amountCents" >= 0),
    "taxCents" INTEGER NOT NULL CHECK ("taxCents" BETWEEN 0 AND "amountCents")
);

CREATE INDEX "BillingCandidateOrder_agreementKey_idx" ON "BillingCandidateOrder" ("agreementKey");

CREATE TABLE "BillingCandidateMovement" (
    "key" TEXT PRIMARY KEY CHECK ("key" ~ '^[a-f0-9]{64}$'),
    "orderKey" TEXT NOT NULL REFERENCES "BillingCandidateOrder" ("key") ON DELETE CASCADE ON UPDATE CASCADE,
    "at" TIMESTAMP(3) NOT NULL,
    "modifiedAt" TIMESTAMP(3) CHECK ("modifiedAt" >= "at"),
    "kind" TEXT NOT NULL CHECK (
        "kind" IN ('zero', 'paid', 'failed', 'pending', 'refunded', 'refund_pending', 'refund_failed')
    ),
    "amountCents" INTEGER NOT NULL CHECK ("amountCents" >= 0),
    "taxCents" INTEGER NOT NULL CHECK ("taxCents" BETWEEN 0 AND "amountCents"),
    CHECK ("kind" NOT IN ('paid', 'refunded') OR "amountCents" > 0),
    CHECK ("kind" <> 'zero' OR "amountCents" = 0)
);

CREATE INDEX "BillingCandidateMovement_orderKey_idx" ON "BillingCandidateMovement" ("orderKey");
CREATE UNIQUE INDEX "BillingCandidateMovement_paid_order_key" ON "BillingCandidateMovement" ("orderKey") WHERE "kind" = 'paid';

COMMIT;
