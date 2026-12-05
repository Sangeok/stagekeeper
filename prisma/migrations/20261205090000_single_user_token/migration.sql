ALTER TABLE "UserToken" ADD COLUMN "sessionApprovals" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "UserToken" ALTER COLUMN "sessionApprovals" SET DEFAULT true;
ALTER TABLE "UserToken" ADD COLUMN "parentTokenId" TEXT;
CREATE INDEX "UserToken_parentTokenId_idx" ON "UserToken"("parentTokenId");
ALTER TABLE "UserToken" ADD CONSTRAINT "UserToken_parentTokenId_fkey" FOREIGN KEY ("parentTokenId") REFERENCES "UserToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;
DELETE FROM "Runner" WHERE "tokenId" NOT IN (SELECT "id" FROM "UserToken");
UPDATE "ModelAttempt" SET "state" = 'failed', "endedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC', "reason" = 'The selected role stopped before completing the step.'
WHERE "state" IN ('reserved', 'running', 'uncertain') AND "tokenId" NOT IN (SELECT "id" FROM "UserToken");
UPDATE "AgentRun" SET "closedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
WHERE "agent" = 'work-assigner' AND "closedAt" IS NULL AND "tokenId" NOT IN (SELECT "id" FROM "UserToken");
