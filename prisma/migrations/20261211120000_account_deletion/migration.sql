CREATE TABLE "AccountDeletion" (
  "id" TEXT NOT NULL,
  "githubIdHash" TEXT NOT NULL,
  "deletedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AccountDeletion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AccountDeletion_deletedAt_idx" ON "AccountDeletion"("deletedAt");
CREATE INDEX "AccountDeletion_githubIdHash_idx" ON "AccountDeletion"("githubIdHash");
