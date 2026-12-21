CREATE TABLE "UsageDaily" (
    "day" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "screen" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "seconds" INTEGER NOT NULL,
    CONSTRAINT "UsageDaily_pkey" PRIMARY KEY ("day", "name", "screen", "detail"),
    CONSTRAINT "UsageDaily_screen_check" CHECK ("screen" IN (
        'home', 'docs', 'pricing', 'login', 'connect', 'devices', 'projects', 'new_project',
        'board', 'backlog', 'pipeline', 'inbox', 'history', 'billing', 'settings'
    )),
    CONSTRAINT "UsageDaily_event_check" CHECK ("count" > 0 AND CASE "name"
        WHEN 'page_viewed' THEN "seconds" = 0 AND "detail" IN ('direct', 'internal', 'search', 'github', 'other')
        WHEN 'navigation_taken' THEN "seconds" = 0 AND "screen" <> "detail" AND "detail" IN (
            'home', 'docs', 'pricing', 'login', 'connect', 'devices', 'projects', 'new_project',
            'board', 'backlog', 'pipeline', 'inbox', 'history', 'billing', 'settings'
        )
        WHEN 'action_clicked' THEN "seconds" = 0 AND "detail" IN ('install_copy', 'sign_in', 'new_project', 'open_pipeline')
        WHEN 'setup_attempted' THEN "seconds" = 0 AND "detail" IN ('connect', 'register')
        WHEN 'visible_interval' THEN "detail" = 'visible' AND "seconds" BETWEEN "count" AND "count"::BIGINT * 1800
        ELSE false
    END)
);

CREATE TABLE "UsageReceipt" (
    "digest" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UsageReceipt_pkey" PRIMARY KEY ("digest"),
    CONSTRAINT "UsageReceipt_digest_check" CHECK ("digest" ~ '^[0-9a-f]{64}$')
);
CREATE INDEX "UsageReceipt_expiresAt_idx" ON "UsageReceipt"("expiresAt");

CREATE TABLE "UsageAccountDay" (
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UsageAccountDay_pkey" PRIMARY KEY ("userId", "day", "kind"),
    CONSTRAINT "UsageAccountDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UsageAccountDay_kind_check" CHECK ("kind" IN ('connected', 'backlog_edit')),
    CONSTRAINT "UsageAccountDay_day_check" CHECK ("day" = ("at" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Seoul')::date)
);
CREATE INDEX "UsageAccountDay_at_idx" ON "UsageAccountDay"("at");

CREATE TABLE "UsagePlanChange" (
    "userId" TEXT NOT NULL,
    "at" TIMESTAMP(6) NOT NULL,
    "plan" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    CONSTRAINT "UsagePlanChange_pkey" PRIMARY KEY ("userId", "at", "plan", "source"),
    CONSTRAINT "UsagePlanChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UsagePlanChange_plan_check" CHECK ("plan" IN ('free', 'pro', 'max')),
    CONSTRAINT "UsagePlanChange_source_check" CHECK ("source" IN ('default', 'manual', 'polar'))
);
CREATE INDEX "UsagePlanChange_at_idx" ON "UsagePlanChange"("at");

CREATE TABLE "UsageRunPlan" (
    "runId" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UsageRunPlan_pkey" PRIMARY KEY ("runId"),
    CONSTRAINT "UsageRunPlan_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UsageRunPlan_plan_check" CHECK ("plan" IN ('free', 'pro', 'max'))
);
CREATE INDEX "UsageRunPlan_at_idx" ON "UsageRunPlan"("at");

CREATE FUNCTION usage_measurement_database() RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    SELECT current_database() IN ('stagekeeper_test_suite', 'stagekeeper_test_ci', 'stagekeeper_test_members');
$$;

CREATE FUNCTION capture_usage_measurement() RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    SELECT usage_measurement_database() AND current_setting('stagekeeper.capture_usage', true) IS NOT DISTINCT FROM 'on';
$$;

CREATE FUNCTION observe_usage_connection() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    observed_at TIMESTAMP(3);
BEGIN
    IF NOT capture_usage_measurement() THEN
        RETURN NULL;
    END IF;

    BEGIN
        observed_at := date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC');
        INSERT INTO "UsageAccountDay" ("userId", "day", "kind", "at")
        SELECT token."userId", (observed_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Seoul')::date, 'connected', observed_at
        FROM "UserToken" AS token
        WHERE token.id = NEW."tokenId" AND token."userId" = NEW."userId" AND token."parentTokenId" IS NULL
        ON CONFLICT ("userId", "day", "kind") DO UPDATE SET "at" = EXCLUDED."at"
        WHERE EXCLUDED."at" < "UsageAccountDay"."at";
    EXCEPTION WHEN OTHERS THEN
        RETURN NULL;
    END;
    RETURN NULL;
END;
$$;

CREATE TRIGGER observe_usage_connection_receipt
AFTER UPDATE OF "state", "tokenId" ON "DeviceConnectRequest"
FOR EACH ROW WHEN (OLD.state = 'allowed' AND NEW.state = 'received' AND OLD."userId" = NEW."userId")
EXECUTE FUNCTION observe_usage_connection();

CREATE FUNCTION observe_usage_plan() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF NOT capture_usage_measurement() THEN
        RETURN NULL;
    END IF;

    BEGIN
        IF TG_TABLE_NAME = 'User' THEN
            INSERT INTO "UsagePlanChange" ("userId", "at", "plan", "source")
            VALUES (NEW.id, clock_timestamp() AT TIME ZONE 'UTC', 'free', 'default');
        ELSIF TG_OP = 'DELETE' THEN
            INSERT INTO "UsagePlanChange" ("userId", "at", "plan", "source")
            SELECT u.id, clock_timestamp() AT TIME ZONE 'UTC', 'free', 'default'
            FROM "User" AS u WHERE u.id = OLD."userId";
        ELSE
            INSERT INTO "UsagePlanChange" ("userId", "at", "plan", "source")
            VALUES (NEW."userId", clock_timestamp() AT TIME ZONE 'UTC', NEW.plan, NEW.source);
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RETURN NULL;
    END;
    RETURN NULL;
END;
$$;

CREATE TRIGGER observe_usage_initial_plan
AFTER INSERT ON "User"
FOR EACH ROW EXECUTE FUNCTION observe_usage_plan();

CREATE TRIGGER observe_usage_subscription_created_or_removed
AFTER INSERT OR DELETE ON "Subscription"
FOR EACH ROW EXECUTE FUNCTION observe_usage_plan();

CREATE TRIGGER observe_usage_subscription_changed
AFTER UPDATE OF "plan", "source" ON "Subscription"
FOR EACH ROW WHEN ((OLD.plan, OLD.source) IS DISTINCT FROM (NEW.plan, NEW.source))
EXECUTE FUNCTION observe_usage_plan();

CREATE FUNCTION observe_usage_run_plan() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF NOT capture_usage_measurement() THEN
        RETURN NULL;
    END IF;

    BEGIN
        INSERT INTO "UsageRunPlan" ("runId", "plan", "at")
        SELECT NEW.id, CASE WHEN subscription.plan IN ('free', 'pro', 'max') THEN subscription.plan ELSE 'free' END, NEW."createdAt"
        FROM "BoardItem" AS item
        JOIN "Project" AS project ON project.id = item."projectId"
        JOIN "User" AS owner ON owner.id = project."ownerUserId"
        LEFT JOIN "Subscription" AS subscription ON subscription."userId" = owner.id
        WHERE item.id = NEW."boardItemId";
    EXCEPTION WHEN OTHERS THEN
        RETURN NULL;
    END;
    RETURN NULL;
END;
$$;

CREATE TRIGGER observe_usage_run_creation
AFTER INSERT ON "PipelineRun"
FOR EACH ROW EXECUTE FUNCTION observe_usage_run_plan();

CREATE FUNCTION prune_usage_measurements()
RETURNS TABLE(receipts BIGINT, daily BIGINT, account_days BIGINT, plan_changes BIGINT, run_plans BIGINT)
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    pruned_at TIMESTAMPTZ := clock_timestamp();
    utc_now TIMESTAMP := pruned_at AT TIME ZONE 'UTC';
    korean_day DATE := (pruned_at AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
    IF NOT usage_measurement_database() THEN
        RAISE EXCEPTION 'Usage retention requires an approved synthetic database';
    END IF;

    DELETE FROM "UsageReceipt" WHERE "expiresAt" <= utc_now;
    GET DIAGNOSTICS receipts = ROW_COUNT;
    DELETE FROM "UsageDaily" WHERE "day" < (korean_day - INTERVAL '13 months')::date;
    GET DIAGNOSTICS daily = ROW_COUNT;
    DELETE FROM "UsageAccountDay" WHERE "at" <= utc_now - INTERVAL '90 days';
    GET DIAGNOSTICS account_days = ROW_COUNT;
    DELETE FROM "UsagePlanChange" WHERE "at" <= utc_now - INTERVAL '90 days';
    GET DIAGNOSTICS plan_changes = ROW_COUNT;
    DELETE FROM "UsageRunPlan" WHERE "at" <= utc_now - INTERVAL '90 days';
    GET DIAGNOSTICS run_plans = ROW_COUNT;
    RETURN NEXT;
END;
$$;
