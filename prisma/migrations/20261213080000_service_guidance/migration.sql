BEGIN;

CREATE TYPE "ServiceNoticeKind" AS ENUM ('announcement', 'maintenance');
CREATE TYPE "ServiceNoticeSurface" AS ENUM ('projects', 'devices', 'both');
CREATE TYPE "ServiceNoticeClosure" AS ENUM ('cancelled', 'ended');
CREATE TYPE "ServiceDisplayKey" AS ENUM ('project_guide', 'maintenance_lead');
CREATE TYPE "ServiceDisplayValue" AS ENUM ('guide_off', 'guide_on', 'lead_at_start', 'lead_1h', 'lead_24h');

CREATE TABLE "ServiceNotice" (
    "id" UUID NOT NULL,
    "kind" "ServiceNoticeKind" NOT NULL,
    "surface" "ServiceNoticeSurface" NOT NULL,
    "title" VARCHAR(72) NOT NULL,
    "message" VARCHAR(280) NOT NULL,
    "visibleFrom" TIMESTAMP(3) NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" INTEGER NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedBy" INTEGER,
    "closure" "ServiceNoticeClosure",

    CONSTRAINT "ServiceNotice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ServiceNotice_id_v4" CHECK ("id"::text ~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
    CONSTRAINT "ServiceNotice_text_check" CHECK (
        "title" = btrim("title") AND "title" ~ '[A-Za-z]' AND "title" !~ '[^A-Za-z0-9 .,?''()-]'
        AND "message" = btrim("message") AND "message" ~ '[A-Za-z]' AND "message" !~ '[^A-Za-z0-9 .,?''()-]'
    ),
    CONSTRAINT "ServiceNotice_schedule_check" CHECK (
        "createdAt" <= "visibleFrom" AND "visibleFrom" <= "startsAt" AND "startsAt" < "endsAt"
        AND "endsAt" <= "createdAt" + INTERVAL '30 days'
        AND ("kind" = 'maintenance' OR "visibleFrom" = "startsAt")
    ),
    CONSTRAINT "ServiceNotice_closure_check" CHECK (
        "createdBy" > 0 AND (
            ("closure" IS NULL AND "closedAt" IS NULL AND "closedBy" IS NULL)
            OR ("closure" IS NOT NULL AND "closedAt" IS NOT NULL AND "closedBy" IS NOT NULL AND "closedBy" > 0
                AND "closedAt" >= "createdAt" AND "closedAt" < "endsAt"
                AND (("closure" = 'cancelled' AND "closedAt" < "startsAt")
                    OR ("closure" = 'ended' AND "closedAt" >= "startsAt")))
        )
    ),
    CONSTRAINT "ServiceNotice_projects_overlap_check"
        EXCLUDE USING gist (tsrange("visibleFrom", "endsAt", '[)') WITH &&)
        WHERE ("closedAt" IS NULL AND "surface" IN ('projects', 'both')),
    CONSTRAINT "ServiceNotice_devices_overlap_check"
        EXCLUDE USING gist (tsrange("visibleFrom", "endsAt", '[)') WITH &&)
        WHERE ("closedAt" IS NULL AND "surface" IN ('devices', 'both'))
);

CREATE INDEX "ServiceNotice_createdAt_id_idx" ON "ServiceNotice"("createdAt", "id");
CREATE INDEX "ServiceNotice_surface_visibleFrom_endsAt_idx" ON "ServiceNotice"("surface", "visibleFrom", "endsAt");

CREATE TABLE "ServiceDisplaySetting" (
    "key" "ServiceDisplayKey" NOT NULL,
    "value" "ServiceDisplayValue" NOT NULL,
    "previousValue" "ServiceDisplayValue" NOT NULL,
    "revision" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceDisplaySetting_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "ServiceDisplaySetting_state_check" CHECK (
        "revision" > 0 AND "value" <> "previousValue"
        AND (
            ("key" = 'project_guide' AND "value" IN ('guide_off', 'guide_on') AND "previousValue" IN ('guide_off', 'guide_on'))
            OR ("key" = 'maintenance_lead' AND "value" IN ('lead_at_start', 'lead_1h', 'lead_24h')
                AND "previousValue" IN ('lead_at_start', 'lead_1h', 'lead_24h'))
        )
    )
);

COMMIT;
