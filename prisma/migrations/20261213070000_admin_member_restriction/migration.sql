BEGIN;

ALTER TABLE "User" ADD COLUMN "restrictedAt" TIMESTAMP(3);

CREATE TABLE "AccountDeletionGrant" (
    "userId" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "memberActionVersion" INTEGER NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountDeletionGrant_pkey" PRIMARY KEY ("userId")
);

CREATE INDEX "AccountDeletionGrant_expiresAt_idx" ON "AccountDeletionGrant"("expiresAt");

ALTER TABLE "AccountDeletionGrant" ADD CONSTRAINT "AccountDeletionGrant_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
