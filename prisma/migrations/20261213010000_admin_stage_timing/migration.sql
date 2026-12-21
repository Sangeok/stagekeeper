CREATE TABLE "PipelineStageObservation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "itemRunId" TEXT REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "workRunId" TEXT REFERENCES "PipelineWorkRun"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "entryId" TEXT NOT NULL CHECK ("entryId" <> ''),
    "stage" TEXT NOT NULL CHECK ("stage" IN (
        'discovery', 'assignment', 'proposal', 'plan', 'verification', 'implementation',
        'implementationCheck', 'qa', 'acceptance', 'audit', 'other'
    )),
    "gate" BOOLEAN NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "outcome" TEXT NOT NULL CHECK ("outcome" IN ('open', 'advanced', 'approved', 'closed', 'interrupted')),

    CONSTRAINT "PipelineStageObservation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PipelineStageObservation_one_run" CHECK (num_nonnulls("itemRunId", "workRunId") = 1),
    CONSTRAINT "PipelineStageObservation_valid_outcome" CHECK (
        ("endedAt" IS NULL) = ("outcome" = 'open')
        AND ("outcome" <> 'approved' OR "gate")
        AND ("outcome" NOT IN ('advanced', 'closed') OR NOT "gate")
        AND ("outcome" = 'interrupted' OR "endedAt" >= "startedAt")
    )
);

CREATE UNIQUE INDEX "PipelineStageObservation_itemRunId_entryId_key" ON "PipelineStageObservation"("itemRunId", "entryId");
CREATE UNIQUE INDEX "PipelineStageObservation_workRunId_entryId_key" ON "PipelineStageObservation"("workRunId", "entryId");
CREATE INDEX "PipelineStageObservation_startedAt_idx" ON "PipelineStageObservation"("startedAt");
CREATE INDEX "PipelineStageObservation_endedAt_idx" ON "PipelineStageObservation"("endedAt");

CREATE FUNCTION pipeline_observation_database() RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    SELECT current_database() IN ('stagekeeper_test_suite', 'stagekeeper_test_ci', 'stagekeeper_test_members');
$$;

CREATE FUNCTION pipeline_observation_stage(slot TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT SET search_path FROM CURRENT AS $$
    SELECT CASE stage
        WHEN 'assign-work' THEN 'assignment'
        WHEN 'propose' THEN 'proposal'
        WHEN 'plan' THEN 'plan'
        WHEN 'verify' THEN 'verification'
        WHEN 'implement' THEN 'implementation'
        WHEN 'impl-verify' THEN 'implementationCheck'
        WHEN 'qa' THEN 'qa'
        WHEN 'accept' THEN 'acceptance'
        WHEN 'scout' THEN 'discovery'
        WHEN 'doc-audit' THEN 'audit'
        ELSE CASE
            WHEN stage ~ '^(feature-scout|work-discoverer|discover-work)(#([2-9]|[1-9][0-9]+))?$' THEN 'discovery'
            WHEN stage ~ '^doc-auditor(#([2-9]|[1-9][0-9]+))?$' THEN 'audit'
            ELSE 'other'
        END
    END
    FROM (SELECT regexp_replace(slot, '^before-', '') AS stage) AS normalized;
$$;

CREATE FUNCTION pipeline_observation_next(version_id TEXT, slot TEXT, work_run BOOLEAN)
RETURNS TABLE(next_node TEXT)
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    WITH version AS (
        SELECT "nodes", "gates", array_position("nodes", 'assign-work') AS assignment
        FROM "PipelineVersion" WHERE "id" = version_id
    ), stages AS (
        SELECT step.node, step.position, version.gates, version.assignment,
            min(step.position) FILTER (WHERE pipeline_observation_stage(step.node) NOT IN ('discovery', 'audit'))
                OVER () AS first_item_position
        FROM version CROSS JOIN LATERAL unnest(version.nodes) WITH ORDINALITY AS step(node, position)
    ), scoped AS (
        SELECT node, position, gates FROM stages
        WHERE CASE
            WHEN NOT work_run THEN position > COALESCE(assignment, 0)
            WHEN assignment IS NOT NULL THEN position <= assignment
            ELSE first_item_position IS NULL OR position < first_item_position
        END
    ), sequence AS (
        SELECT position, 0 AS priority, 'before-' || node AS node
        FROM scoped WHERE ('before-' || node) = ANY(gates)
        UNION ALL
        SELECT position, 1, node FROM scoped
    ), steps AS (
        SELECT node, lead(node) OVER (ORDER BY position, priority) AS next_node FROM sequence
    )
    SELECT steps.next_node FROM steps WHERE steps.node = slot;
$$;

CREATE FUNCTION observe_pipeline_stage() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    work_run BOOLEAN := TG_TABLE_NAME = 'PipelineWorkRun';
    observed_at TIMESTAMP(3);
    item_held BOOLEAN := false;
    next_node TEXT;
    known_node BOOLEAN;
    old_gate BOOLEAN;
    outcome TEXT;
    item_completion BOOLEAN := false;
    approval JSONB;
BEGIN
    IF NOT pipeline_observation_database()
        OR current_setting('stagekeeper.capture_pipeline', true) IS DISTINCT FROM 'on' THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' AND (OLD."entryId", OLD."versionId", OLD.node, OLD."closedAt")
        IS NOT DISTINCT FROM (NEW."entryId", NEW."versionId", NEW.node, NEW."closedAt") THEN
        RETURN NULL;
    END IF;

    BEGIN
        observed_at := clock_timestamp() AT TIME ZONE 'UTC';
        IF NOT work_run THEN
            SELECT b.status = 'on_hold' OR b."discardedAt" IS NOT NULL INTO item_held
            FROM "BoardItem" AS b WHERE b.id = NEW."boardItemId";
        END IF;

        IF TG_OP = 'UPDATE' AND OLD."closedAt" IS NULL AND NULLIF(OLD."entryId", '') IS NOT NULL THEN
            old_gate := starts_with(OLD.node, 'before-');
            outcome := 'interrupted';
            IF NEW."versionId" = OLD."versionId" AND NOT item_held THEN
                SELECT step.next_node INTO next_node FROM pipeline_observation_next(OLD."versionId", OLD.node, work_run) AS step;
                known_node := FOUND;
                IF NEW."closedAt" IS NULL AND NULLIF(NEW."entryId", '') IS NOT NULL
                    AND NEW."entryId" <> OLD."entryId" AND next_node = NEW.node THEN
                    IF NOT old_gate THEN
                        outcome := 'advanced';
                    ELSIF work_run THEN
                        approval := jsonb_build_array(jsonb_build_object('node', OLD.node, 'entryId', OLD."entryId"));
                        IF NEW.approvals @> approval AND NOT OLD.approvals @> approval THEN
                            outcome := 'approved';
                        END IF;
                    ELSIF current_setting('stagekeeper.pipeline_approval', true) = jsonb_build_array(
                        pg_current_xact_id()::TEXT, OLD."boardItemId", OLD.id, OLD."entryId", OLD."versionId", OLD.node
                    )::TEXT THEN
                        outcome := 'approved';
                    END IF;
                ELSIF known_node AND next_node IS NULL AND NOT old_gate
                    AND NEW."closedAt" IS NOT NULL AND OLD.node = NEW.node THEN
                    IF work_run THEN
                        IF NEW."entryId" = OLD."entryId" AND (
                            (OLD.node = 'assign-work' AND OLD."assignedBoardItemId" IS NOT NULL
                                AND OLD."assignedBoardItemId" = NEW."assignedBoardItemId" AND NEW."waitReason" IS NULL)
                            OR (OLD.node <> 'assign-work' AND NEW."waitReason" = 'Waiting for backlog changes.'
                                AND EXISTS (
                                    SELECT 1
                                    FROM (
                                        SELECT a.id, a."stepId" FROM "AgentRun" AS a
                                        WHERE a."workRunId" = OLD.id AND a."workEntryId" = OLD."entryId"
                                            AND a."projectId" = OLD."projectId" AND a."closedAt" IS NOT NULL
                                        ORDER BY a."openedAt" DESC, a.id DESC LIMIT 1
                                    ) AS execution
                                    JOIN "AgentRunStep" AS s ON s."runId" = execution.id
                                    WHERE s.accepted AND s.outcome = 'ok' AND s."stepId" = CASE
                                        WHEN pipeline_observation_stage(OLD.node) = 'discovery' THEN 'report'
                                        ELSE execution."stepId"
                                    END
                                ))
                        ) THEN
                            outcome := 'closed';
                        END IF;
                    ELSE
                        item_completion := NULLIF(NEW."entryId", '') IS NOT NULL AND NEW."entryId" <> OLD."entryId";
                    END IF;
                END IF;
            END IF;

            UPDATE "PipelineStageObservation" AS o
            SET "endedAt" = observed_at,
                "outcome" = CASE WHEN observed_at < o."startedAt" THEN 'interrupted' ELSE observe_pipeline_stage.outcome END
            WHERE o."entryId" = OLD."entryId" AND o."outcome" = 'open'
                AND ((work_run AND o."workRunId" = OLD.id) OR (NOT work_run AND o."itemRunId" = OLD.id));

            IF FOUND AND item_completion THEN
                PERFORM set_config('stagekeeper.pipeline_completion', jsonb_build_array(
                    pg_current_xact_id()::TEXT, NEW."boardItemId", NEW.id, NEW."entryId", NEW."versionId", OLD."entryId"
                )::TEXT, true);
            END IF;
        END IF;

        IF NEW."closedAt" IS NULL AND NOT item_held AND NULLIF(NEW."entryId", '') IS NOT NULL
            AND (TG_OP = 'INSERT' OR NEW."entryId" IS DISTINCT FROM OLD."entryId") THEN
            INSERT INTO "PipelineStageObservation" ("itemRunId", "workRunId", "entryId", "stage", "gate", "startedAt", "outcome")
            VALUES (CASE WHEN NOT work_run THEN NEW.id END, CASE WHEN work_run THEN NEW.id END,
                NEW."entryId", pipeline_observation_stage(NEW.node), starts_with(NEW.node, 'before-'), observed_at, 'open')
            ON CONFLICT DO NOTHING;
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RETURN NULL;
    END;
    RETURN NULL;
END;
$$;

CREATE FUNCTION observe_pipeline_item_event() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    current_run RECORD;
    completion JSONB;
BEGIN
    IF NOT pipeline_observation_database()
        OR current_setting('stagekeeper.capture_pipeline', true) IS DISTINCT FROM 'on' THEN
        RETURN NULL;
    END IF;

    BEGIN
        SELECT r.id, r.node, r."entryId", r."versionId", r."closedAt", p."ownerUserId" INTO current_run
        FROM "BoardItem" AS b
        JOIN "PipelineRun" AS r ON r.id = b."currentRunId" AND r."boardItemId" = b.id
        JOIN "Project" AS p ON p.id = b."projectId"
        WHERE b.id = NEW."boardItemId" AND b."discardedAt" IS NULL AND b.status <> 'on_hold';
        IF NOT FOUND OR NULLIF(current_run."entryId", '') IS NULL THEN
            RETURN NULL;
        END IF;

        IF NEW.actor = 'human' AND NEW."actorId" = current_run."ownerUserId"
            AND NEW.channel IN ('web', 'session') AND current_run."closedAt" IS NULL
            AND starts_with(current_run.node, 'before-') AND (
                (current_run.node = 'before-plan' AND NEW.note IS NULL AND NEW."from" = 'proposed' AND NEW."to" = 'planning')
                OR (current_run.node = 'before-implement' AND NEW.note IS NULL AND NEW."from" = 'in_review' AND NEW."to" = 'implementing')
                OR (NEW.note = 'gate:' || current_run.node AND NEW."from" = NEW."to")
            ) THEN
            PERFORM set_config('stagekeeper.pipeline_approval', jsonb_build_array(
                pg_current_xact_id()::TEXT, NEW."boardItemId", current_run.id, current_run."entryId", current_run."versionId", current_run.node
            )::TEXT, true);
        ELSIF NEW.actor = 'pipeline' AND NEW."actorId" = current_run.id AND current_run."closedAt" IS NOT NULL
            AND NEW.note = 'pipeline-completed:' || current_run.id AND NEW."from" = NEW."to" THEN
            completion := NULLIF(current_setting('stagekeeper.pipeline_completion', true), '')::JSONB;
            IF completion = jsonb_build_array(pg_current_xact_id()::TEXT, NEW."boardItemId",
                current_run.id, current_run."entryId", current_run."versionId", completion ->> 5) THEN
                UPDATE "PipelineStageObservation" AS o SET "outcome" = 'closed'
                WHERE o."itemRunId" = current_run.id AND o."entryId" = completion ->> 5
                    AND o."outcome" = 'interrupted' AND NOT o.gate AND o."endedAt" >= o."startedAt";
            END IF;
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RETURN NULL;
    END;
    RETURN NULL;
END;
$$;

CREATE TRIGGER observe_item_pipeline_stage
AFTER INSERT OR UPDATE OF "entryId", "versionId", "node", "closedAt" ON "PipelineRun"
FOR EACH ROW EXECUTE FUNCTION observe_pipeline_stage();

CREATE TRIGGER observe_work_pipeline_stage
AFTER INSERT OR UPDATE OF "entryId", "versionId", "node", "closedAt" ON "PipelineWorkRun"
FOR EACH ROW EXECUTE FUNCTION observe_pipeline_stage();

CREATE TRIGGER observe_item_pipeline_evidence
AFTER INSERT ON "TransitionEvent"
FOR EACH ROW WHEN (
    (NEW.actor = 'human' AND NEW.channel IN ('web', 'session'))
    OR (NEW.actor = 'pipeline' AND starts_with(NEW.note, 'pipeline-completed:'))
)
EXECUTE FUNCTION observe_pipeline_item_event();

CREATE FUNCTION prune_pipeline_stage_observations() RETURNS BIGINT
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    removed BIGINT;
BEGIN
    IF NOT pipeline_observation_database() THEN
        RAISE EXCEPTION 'Pipeline stage retention requires an approved synthetic database';
    END IF;
    DELETE FROM "PipelineStageObservation"
    WHERE "startedAt" < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '90 days';
    GET DIAGNOSTICS removed = ROW_COUNT;
    RETURN removed;
END;
$$;
