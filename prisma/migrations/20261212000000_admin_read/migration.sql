CREATE TABLE "AdminOperator" (
    "githubId" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastStep" INTEGER NOT NULL DEFAULT -1,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "retryAt" TIMESTAMP(3),

    CONSTRAINT "AdminOperator_pkey" PRIMARY KEY ("githubId")
);

CREATE TABLE "AdminSession" (
    "digest" TEXT NOT NULL,
    "operatorId" INTEGER NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "touchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("digest")
);

CREATE TABLE "AdminNonce" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminNonce_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AdminAccessLog" (
    "requestId" TEXT NOT NULL,
    "operatorId" INTEGER,
    "action" TEXT NOT NULL,
    "subject" TEXT,
    "reason" TEXT,
    "status" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAccessLog_pkey" PRIMARY KEY ("requestId")
);

CREATE INDEX "AdminSession_operatorId_idx" ON "AdminSession"("operatorId");

CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");

CREATE INDEX "AdminNonce_expiresAt_idx" ON "AdminNonce"("expiresAt");

CREATE INDEX "AdminAccessLog_at_idx" ON "AdminAccessLog"("at");

ALTER TABLE "AdminSession" ADD CONSTRAINT "AdminSession_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "AdminOperator"("githubId") ON DELETE CASCADE ON UPDATE CASCADE;

