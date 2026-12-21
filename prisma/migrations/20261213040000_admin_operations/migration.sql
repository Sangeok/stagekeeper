CREATE TABLE "OpsBucket" (
    "minute" TIMESTAMP(3) NOT NULL,
    "area" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "ceilingMs" INTEGER NOT NULL,
    "pluginVersion" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "elapsedMs" BIGINT NOT NULL,
    "firstAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OpsBucket_pkey" PRIMARY KEY ("minute", "area", "outcome", "ceilingMs", "pluginVersion"),
    CONSTRAINT "OpsBucket_area_check" CHECK ("area" IN ('connect', 'device', 'projects', 'runner', 'runbook', 'templates', 'mcp', 'mcp_owner', 'github', 'polar', 'maintenance')),
    CONSTRAINT "OpsBucket_outcome_check" CHECK (
        "outcome" IN ('exception', 'server_error', 'denied', 'limited', 'invalid', 'tool_limited', 'tool_rejected', 'unclassified', 'ok')
        AND ("area" IN ('mcp', 'mcp_owner') OR "outcome" NOT IN ('tool_limited', 'tool_rejected', 'unclassified'))
    ),
    CONSTRAINT "OpsBucket_version_check" CHECK (
        CASE WHEN "area" IN ('runner', 'mcp', 'mcp_owner') AND "outcome" IN ('ok', 'tool_limited', 'tool_rejected')
            THEN "pluginVersion" IN ('0.6.33', '0.6.34', '0.6.35', 'other', 'unknown')
            ELSE "pluginVersion" = 'none'
        END
    ),
    CONSTRAINT "OpsBucket_amount_check" CHECK ("ceilingMs" IN (50, 100, 250, 500, 1000, 2000, 5000, 10000, 30000, -1) AND "count" > 0 AND "elapsedMs" >= 0),
    CONSTRAINT "OpsBucket_time_check" CHECK (
        "minute" = date_trunc('minute', "minute") AND "firstAt" >= "minute"
        AND "lastAt" >= "firstAt" AND "lastAt" < "minute" + INTERVAL '1 minute'
    )
);

CREATE TABLE "OpsMonitor" (
    "id" TEXT NOT NULL,
    "through" TIMESTAMP(3) NOT NULL,
    "evaluatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OpsMonitor_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OpsMonitor_id_check" CHECK ("id" = 'default'),
    CONSTRAINT "OpsMonitor_time_check" CHECK (
        "through" = date_bin(INTERVAL '5 minutes', "through", TIMESTAMP '1970-01-01')
        AND "through" <= "evaluatedAt" - INTERVAL '1 minute'
    )
);

CREATE TABLE "OpsIncident" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "area" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "openedWindow" TIMESTAMP(3) NOT NULL,
    "firstAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "hits" BIGINT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    CONSTRAINT "OpsIncident_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OpsIncident_kind_check" CHECK (
        "area" IN ('connect', 'device', 'projects', 'runner', 'runbook', 'templates', 'mcp', 'mcp_owner', 'github', 'polar', 'maintenance')
        AND "rule" IN ('errors', 'slow') AND "hits" > 0
    ),
    CONSTRAINT "OpsIncident_time_check" CHECK (
        "openedWindow" = date_bin(INTERVAL '5 minutes', "openedWindow", TIMESTAMP '1970-01-01')
        AND "firstAt" >= "openedWindow" AND "firstAt" < "openedWindow" + INTERVAL '5 minutes'
        AND "lastAt" >= "firstAt"
        AND ("resolvedAt" IS NULL OR (
            "resolvedAt" > "lastAt"
            AND "resolvedAt" = date_bin(INTERVAL '5 minutes', "resolvedAt", TIMESTAMP '1970-01-01')
        ))
    )
);

CREATE TABLE "OpsNotice" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "incidentId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "deliveredAt" TIMESTAMP(3),
    CONSTRAINT "OpsNotice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OpsNotice_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "OpsIncident"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "OpsNotice_kind_check" CHECK ("kind" IN ('opened', 'resolved') AND "attempts" >= 0),
    CONSTRAINT "OpsNotice_time_check" CHECK ("deliveredAt" IS NULL OR ("deliveredAt" >= "createdAt" AND "attempts" > 0))
);

CREATE TABLE "OpsReceipt" (
    "noticeId" UUID NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OpsReceipt_pkey" PRIMARY KEY ("noticeId"),
    CONSTRAINT "OpsReceipt_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "OpsNotice"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "OpsBucket_area_minute_idx" ON "OpsBucket" ("area", "minute");
CREATE INDEX "OpsIncident_openedWindow_idx" ON "OpsIncident" ("openedWindow");
CREATE INDEX "OpsIncident_resolvedAt_idx" ON "OpsIncident" ("resolvedAt");
CREATE UNIQUE INDEX "OpsIncident_open_area_rule_key" ON "OpsIncident" ("area", "rule") WHERE "resolvedAt" IS NULL;
CREATE UNIQUE INDEX "OpsNotice_incidentId_kind_key" ON "OpsNotice" ("incidentId", "kind");
CREATE INDEX "OpsNotice_deliveredAt_createdAt_idx" ON "OpsNotice" ("deliveredAt", "createdAt");
