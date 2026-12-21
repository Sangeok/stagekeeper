BEGIN;

CREATE TABLE "BillingSnapshot" (
    "userId" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "digest" TEXT NOT NULL,

    CONSTRAINT "BillingSnapshot_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "BillingSnapshot_digest_check" CHECK ("digest" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "BillingSnapshot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "BillingAgreement" (
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL,

    CONSTRAINT "BillingAgreement_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "BillingAgreement_key_check" CHECK ("key" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "BillingAgreement_plan_check" CHECK ("plan" IN ('pro', 'max')),
    CONSTRAINT "BillingAgreement_interval_check" CHECK ("interval" IN ('month', 'year')),
    CONSTRAINT "BillingAgreement_status_check" CHECK (
        "status" IN ('incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused', 'trial_ended')
    ),
    CONSTRAINT "BillingAgreement_amount_check" CHECK ("amountCents" >= 0),
    CONSTRAINT "BillingAgreement_dates_check" CHECK (
        ("startedAt" IS NULL OR "startedAt" <= "periodEnd")
        AND ("startedAt" IS NULL OR "endedAt" IS NULL OR "startedAt" <= "endedAt")
    ),
    CONSTRAINT "BillingAgreement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "BillingSnapshot" ("userId") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "BillingMovement" (
    "key" TEXT NOT NULL,
    "agreementKey" TEXT NOT NULL,
    "orderKey" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "plan" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "taxCents" INTEGER NOT NULL,

    CONSTRAINT "BillingMovement_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "BillingMovement_keys_check" CHECK ("key" ~ '^[a-f0-9]{64}$' AND "orderKey" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "BillingMovement_plan_check" CHECK ("plan" IN ('pro', 'max')),
    CONSTRAINT "BillingMovement_interval_check" CHECK ("interval" IN ('month', 'year')),
    CONSTRAINT "BillingMovement_kind_check" CHECK (
        "kind" IN ('paid', 'failed', 'pending', 'refunded', 'refund_pending', 'refund_failed')
    ),
    CONSTRAINT "BillingMovement_amount_check" CHECK (
        "amountCents" >= 0 AND "taxCents" >= 0 AND "taxCents" <= "amountCents"
        AND ("kind" NOT IN ('paid', 'refunded') OR "amountCents" > 0)
    ),
    CONSTRAINT "BillingMovement_agreementKey_fkey" FOREIGN KEY ("agreementKey") REFERENCES "BillingAgreement" ("key") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "BillingAgreement_userId_idx" ON "BillingAgreement"("userId");
CREATE INDEX "BillingMovement_agreementKey_at_idx" ON "BillingMovement"("agreementKey", "at");
CREATE INDEX "BillingMovement_orderKey_idx" ON "BillingMovement"("orderKey");
CREATE INDEX "BillingMovement_kind_at_idx" ON "BillingMovement"("kind", "at");
CREATE INDEX "BillingMovement_at_idx" ON "BillingMovement"("at");
CREATE UNIQUE INDEX "BillingMovement_paid_order_key" ON "BillingMovement"("orderKey") WHERE "kind" = 'paid';

COMMIT;
