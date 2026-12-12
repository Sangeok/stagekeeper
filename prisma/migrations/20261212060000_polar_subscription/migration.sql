ALTER TABLE "Subscription"
  ADD COLUMN "polarSubscriptionId" TEXT,
  ADD COLUMN "polarStatus" TEXT,
  ADD COLUMN "billingInterval" TEXT,
  ADD COLUMN "currentPeriodEnd" TIMESTAMP(3),
  ADD COLUMN "cancelAtPeriodEnd" BOOLEAN,
  ADD COLUMN "syncedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Subscription_polarSubscriptionId_key" ON "Subscription"("polarSubscriptionId");

CREATE TABLE "PolarWebhookDelivery" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PolarWebhookDelivery_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PolarWebhookDelivery_expiresAt_idx" ON "PolarWebhookDelivery"("expiresAt");
