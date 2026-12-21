BEGIN;

CREATE TYPE "AdminChangeState" AS ENUM ('prepared', 'applied', 'expired', 'conflict');

ALTER TABLE "AdminOperator" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "AdminChangeTicket" (
    "id" UUID NOT NULL,
    "operatorId" INTEGER NOT NULL,
    "sessionProof" TEXT NOT NULL,
    "intentProof" TEXT NOT NULL,
    "stateProof" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "targetKind" TEXT NOT NULL,
    "targetOperatorId" INTEGER,
    "targetMemberId" TEXT,
    "before" TEXT,
    "after" TEXT,
    "affected" INTEGER,
    "state" "AdminChangeState" NOT NULL DEFAULT 'prepared',
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "AdminChangeTicket_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "AdminAccessLog"
    ADD COLUMN "changeTicketId" UUID,
    ADD COLUMN "changeAction" TEXT,
    ADD COLUMN "targetKind" TEXT,
    ADD COLUMN "targetOperatorId" INTEGER,
    ADD COLUMN "before" TEXT,
    ADD COLUMN "after" TEXT,
    ADD COLUMN "affected" INTEGER,
    ADD COLUMN "replayed" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "AdminChangeTicket_expiresAt_idx" ON "AdminChangeTicket"("expiresAt");
CREATE INDEX "AdminChangeTicket_targetMemberId_idx" ON "AdminChangeTicket"("targetMemberId");
CREATE INDEX "AdminAccessLog_action_at_idx" ON "AdminAccessLog"("action", "at");
CREATE INDEX "AdminAccessLog_changeTicketId_idx" ON "AdminAccessLog"("changeTicketId");

ALTER TABLE "AdminChangeTicket" ADD CONSTRAINT "AdminChangeTicket_targetMemberId_fkey"
    FOREIGN KEY ("targetMemberId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AdminAccessLog" ADD CONSTRAINT "AdminAccessLog_changeTicketId_fkey"
    FOREIGN KEY ("changeTicketId") REFERENCES "AdminChangeTicket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
