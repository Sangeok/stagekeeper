CREATE OR REPLACE FUNCTION observe_pipeline_stage() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    work_run BOOLEAN := TG_TABLE_NAME = 'PipelineWorkRun';
    observed_at TIMESTAMP(3);
    item_held BOOLEAN := false;
    next_node TEXT;
    known_node BOOLEAN;
    old_gate BOOLEAN;
    observed_outcome TEXT;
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
            observed_outcome := 'interrupted';
            IF NEW."versionId" = OLD."versionId" AND NOT item_held THEN
                SELECT step.next_node INTO next_node FROM pipeline_observation_next(OLD."versionId", OLD.node, work_run) AS step;
                known_node := FOUND;
                IF NEW."closedAt" IS NULL AND NULLIF(NEW."entryId", '') IS NOT NULL
                    AND NEW."entryId" <> OLD."entryId" AND next_node = NEW.node THEN
                    IF NOT old_gate THEN
                        observed_outcome := 'advanced';
                    ELSIF work_run THEN
                        approval := jsonb_build_array(jsonb_build_object('node', OLD.node, 'entryId', OLD."entryId"));
                        IF NEW.approvals @> approval AND NOT OLD.approvals @> approval THEN
                            observed_outcome := 'approved';
                        END IF;
                    ELSIF current_setting('stagekeeper.pipeline_approval', true) = jsonb_build_array(
                        pg_current_xact_id()::TEXT, OLD."boardItemId", OLD.id, OLD."entryId", OLD."versionId", OLD.node
                    )::TEXT THEN
                        observed_outcome := 'approved';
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
                            observed_outcome := 'closed';
                        END IF;
                    ELSE
                        item_completion := NULLIF(NEW."entryId", '') IS NOT NULL AND NEW."entryId" <> OLD."entryId";
                    END IF;
                END IF;
            END IF;

            UPDATE "PipelineStageObservation" AS o
            SET "endedAt" = observed_at,
                "outcome" = CASE WHEN observed_at < o."startedAt" THEN 'interrupted' ELSE observed_outcome END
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
