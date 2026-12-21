BEGIN;

CREATE TABLE "UsageResetPass" (
    "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "source" TEXT NOT NULL,
    "grantKey" TEXT NOT NULL,
    "position" INTEGER NOT NULL CHECK ("position" > 0),
    "orderId" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "usedAt" TIMESTAMP(3),
    CHECK (
      ("source" = 'signup' AND "grantKey" = 'signup' AND "position" = 1 AND "expiresAt" IS NULL AND "orderId" IS NULL)
      OR ("source" = 'first_payment' AND "grantKey" = 'first_payment' AND "position" <= 3 AND "expiresAt" IS NULL AND "orderId" IS NOT NULL)
      OR ("source" IN ('event', 'compensation') AND "grantKey" LIKE 'operator:%' AND "orderId" IS NULL)
    ),
    CHECK ("expiresAt" IS NULL OR ("expiresAt" > "issuedAt" AND ("usedAt" IS NULL OR "usedAt" < "expiresAt")))
);
CREATE UNIQUE INDEX "UsageResetPass_userId_grantKey_position_key" ON "UsageResetPass"("userId", "grantKey", "position");
CREATE INDEX "UsageResetPass_userId_usedAt_expiresAt_idx" ON "UsageResetPass"("userId", "usedAt", "expiresAt");

CREATE FUNCTION grant_signup_usage_reset() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  INSERT INTO "UsageResetPass" ("userId", "source", "grantKey", "position")
  VALUES (NEW."id", 'signup', 'signup', 1);
  RETURN NEW;
END;
$$;
CREATE TRIGGER usage_reset_on_signup AFTER INSERT ON "User"
  FOR EACH ROW EXECUTE FUNCTION grant_signup_usage_reset();

INSERT INTO "UsageResetPass" ("userId", "source", "grantKey", "position")
SELECT "id", 'signup', 'signup', 1 FROM "User";

COMMIT;
