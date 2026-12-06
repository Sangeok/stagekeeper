ALTER TABLE "UserToken" ADD COLUMN "deviceOs" TEXT;
ALTER TABLE "UserToken" ADD CONSTRAINT "UserToken_deviceOs_check" CHECK ("deviceOs" IN ('macos', 'windows', 'linux', 'other'));

CREATE TABLE "DeviceConnectRequest" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "secretHash" TEXT NOT NULL,
  "deviceName" TEXT NOT NULL,
  "deviceOs" TEXT NOT NULL,
  "clientKey" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'pending',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "polledAt" TIMESTAMP(3),
  "decidedAt" TIMESTAMP(3),
  "userId" TEXT,
  "tokenId" TEXT,
  CONSTRAINT "DeviceConnectRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DeviceConnectRequest_state_check" CHECK ("state" IN ('pending', 'allowed', 'denied', 'received')),
  CONSTRAINT "DeviceConnectRequest_deviceOs_check" CHECK ("deviceOs" IN ('macos', 'windows', 'linux', 'other')),
  CONSTRAINT "DeviceConnectRequest_decision_check" CHECK (
    ("state" = 'pending' AND "userId" IS NULL AND "decidedAt" IS NULL) OR
    ("state" <> 'pending' AND "userId" IS NOT NULL AND "decidedAt" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "DeviceConnectRequest_code_key" ON "DeviceConnectRequest"("code");
CREATE UNIQUE INDEX "DeviceConnectRequest_secretHash_key" ON "DeviceConnectRequest"("secretHash");
CREATE UNIQUE INDEX "DeviceConnectRequest_tokenId_key" ON "DeviceConnectRequest"("tokenId");
CREATE INDEX "DeviceConnectRequest_clientKey_createdAt_idx" ON "DeviceConnectRequest"("clientKey", "createdAt");
CREATE INDEX "DeviceConnectRequest_expiresAt_idx" ON "DeviceConnectRequest"("expiresAt");
ALTER TABLE "DeviceConnectRequest" ADD CONSTRAINT "DeviceConnectRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeviceConnectRequest" ADD CONSTRAINT "DeviceConnectRequest_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "UserToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "RequestRateWindow" DROP CONSTRAINT "RequestRateWindow_subject_check";
ALTER TABLE "RequestRateWindow" ADD CONSTRAINT "RequestRateWindow_subject_check" CHECK (
  ("scope" IN ('account', 'connect-code') AND "subjectId" = "ownerUserId" AND "projectId" IS NULL) OR
  ("scope" = 'project' AND "projectId" IS NOT NULL AND "subjectId" = "projectId")
);
