BEGIN;

CREATE TABLE billing_cohort_watermark (
    organization_id TEXT NOT NULL,
    environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
    minimum_revision BIGINT NOT NULL CHECK (minimum_revision >= 0),
    PRIMARY KEY (organization_id, environment),
    CHECK (current_database() IN ('stagekeeper_test_suite', 'stagekeeper_test_ci', 'stagekeeper_test_members'))
);

CREATE TABLE billing_cohort_state (
    scope_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id TEXT NOT NULL,
    environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
    period_from BIGINT NOT NULL,
    period_until BIGINT NOT NULL CHECK (period_from < period_until),
    version BIGINT NOT NULL CHECK (version > 0),
    revision BIGINT NOT NULL CHECK (revision >= 0),
    as_of BIGINT NOT NULL,
    verified_at BIGINT NOT NULL CHECK (verified_at <= as_of),
    eligible BIGINT CHECK (eligible >= 0),
    converted BIGINT CHECK (converted BETWEEN 0 AND eligible),
    observing BIGINT CHECK (observing >= 0),
    rebuild_at BIGINT CHECK (rebuild_at >= revision),
    batch_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('initialize', 'update', 'rebuild')),
    CHECK (current_database() IN ('stagekeeper_test_suite', 'stagekeeper_test_ci', 'stagekeeper_test_members')),
    CHECK (
        (eligible IS NOT NULL AND converted IS NOT NULL AND observing IS NOT NULL)
        OR (eligible IS NULL AND converted IS NULL AND observing IS NULL AND rebuild_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX billing_cohort_state_organization_id_environment_period_fro_key
    ON billing_cohort_state (organization_id, environment, period_from, period_until);

CREATE TABLE billing_cohort_member (
    scope_id BIGINT NOT NULL REFERENCES billing_cohort_state ON DELETE CASCADE ON UPDATE CASCADE,
    member_id TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    joined_at BIGINT NOT NULL,
    first_paid_at BIGINT CHECK (first_paid_at >= joined_at),
    deadline BIGINT,
    PRIMARY KEY (scope_id, member_id)
);

CREATE INDEX billing_cohort_member_member_id_idx ON billing_cohort_member (member_id);
CREATE INDEX billing_cohort_deadline ON billing_cohort_member (scope_id, deadline) WHERE deadline IS NOT NULL;

CREATE TABLE billing_shadow_scope (
    scope_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id TEXT NOT NULL CHECK (organization_id = 'stagekeeper-synthetic'),
    environment TEXT NOT NULL CHECK (environment = 'sandbox'),
    period_from BIGINT NOT NULL,
    period_until BIGINT NOT NULL,
    generation BIGINT NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
    as_of BIGINT NOT NULL CHECK (as_of BETWEEN 0 AND 8640000000000000),
    CHECK (current_database() IN ('stagekeeper_test_suite', 'stagekeeper_test_ci', 'stagekeeper_test_members')),
    CHECK (
        period_from >= 0 AND period_from < period_until
        AND period_until - period_from <= 90 * 86400000::BIGINT
        AND (period_from + 32400000) % 86400000 = 0
        AND (period_until + 32400000) % 86400000 = 0
        AND period_until <= as_of + 86400000
    )
);

CREATE UNIQUE INDEX billing_shadow_scope_organization_id_environment_period_fro_key
    ON billing_shadow_scope (organization_id, environment, period_from, period_until);

CREATE TABLE billing_shadow_source (
    scope_id BIGINT NOT NULL REFERENCES billing_shadow_scope ON DELETE CASCADE ON UPDATE CASCADE,
    generation BIGINT NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
    source TEXT NOT NULL CHECK (source IN ('subscription', 'order', 'payment', 'refund', 'dispute')),
    as_of BIGINT NOT NULL CHECK (as_of BETWEEN 0 AND 8640000000000000),
    verified_at BIGINT NOT NULL CHECK (verified_at BETWEEN 0 AND as_of),
    provider TEXT NOT NULL CHECK (provider = 'fixture'),
    basis TEXT NOT NULL CHECK (basis = 'synthetic'),
    history_checked BOOLEAN NOT NULL CHECK (history_checked),
    missing BIGINT NOT NULL CHECK (missing = 0),
    unexpected BIGINT NOT NULL CHECK (unexpected = 0),
    duplicates BIGINT NOT NULL CHECK (duplicates = 0),
    unresolved_links BIGINT NOT NULL CHECK (unresolved_links = 0),
    unexplained_states BIGINT NOT NULL CHECK (unexplained_states = 0),
    unresolved_currency_or_reversal BIGINT NOT NULL CHECK (unresolved_currency_or_reversal = 0),
    usd_delta BIGINT NOT NULL CHECK (usd_delta = 0),
    PRIMARY KEY (scope_id, generation, source)
);

CREATE TABLE billing_shadow_publication (
    scope_id BIGINT NOT NULL REFERENCES billing_shadow_scope ON DELETE CASCADE ON UPDATE CASCADE,
    metric TEXT NOT NULL CHECK (metric IN (
        'payments', 'payers', 'paidCents', 'paidTaxCents', 'refunds', 'refundedCents', 'refundedTaxCents',
        'mrrCents', 'arrCents', 'eligible', 'converted', 'observing', 'startingAccounts', 'retainedAccounts'
    )),
    value BIGINT CHECK (value BETWEEN 0 AND 9007199254740991),
    generation BIGINT CHECK (generation BETWEEN 1 AND 9007199254740991),
    as_of BIGINT CHECK (as_of BETWEEN 0 AND 8640000000000000),
    verified_at BIGINT CHECK (verified_at BETWEEN 0 AND as_of),
    reason TEXT CHECK (reason IN ('ownership', 'dispute', 'price', 'incomplete', 'budget')),
    PRIMARY KEY (scope_id, metric),
    CHECK (
        num_nonnulls(value, generation, as_of, verified_at) = 4
        OR (reason IS NOT NULL AND num_nonnulls(value, generation, as_of, verified_at) = 0)
    )
);

CREATE TABLE billing_shadow_member (
    scope_id BIGINT NOT NULL REFERENCES billing_shadow_scope ON DELETE CASCADE ON UPDATE CASCADE,
    member_id TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    joined_at BIGINT NOT NULL CHECK (joined_at BETWEEN 0 AND 8640000000000000),
    PRIMARY KEY (scope_id, member_id)
);

CREATE INDEX billing_shadow_member_member_id_idx ON billing_shadow_member (member_id);

CREATE FUNCTION invalidate_billing_cohort_membership() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    target_organization TEXT;
    target_environment TEXT;
    minimum BIGINT;
BEGIN
    IF EXISTS (SELECT 1 FROM "User" WHERE id = OLD.member_id) THEN
        RETURN NULL;
    END IF;

    UPDATE billing_cohort_state
    SET version = version + 1, rebuild_at = GREATEST(rebuild_at, revision + 1),
        eligible = NULL, converted = NULL, observing = NULL
    WHERE scope_id = OLD.scope_id
    RETURNING organization_id, environment, rebuild_at INTO target_organization, target_environment, minimum;

    IF FOUND THEN
        INSERT INTO billing_cohort_watermark (organization_id, environment, minimum_revision)
        VALUES (target_organization, target_environment, minimum)
        ON CONFLICT (organization_id, environment) DO UPDATE
        SET minimum_revision = GREATEST(billing_cohort_watermark.minimum_revision, EXCLUDED.minimum_revision);
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION invalidate_billing_shadow_membership() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "User" WHERE id = OLD.member_id) THEN
        DELETE FROM billing_shadow_scope WHERE scope_id = OLD.scope_id;
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER billing_cohort_member_removed AFTER DELETE ON billing_cohort_member
FOR EACH ROW EXECUTE FUNCTION invalidate_billing_cohort_membership();
CREATE TRIGGER billing_shadow_member_removed AFTER DELETE ON billing_shadow_member
FOR EACH ROW EXECUTE FUNCTION invalidate_billing_shadow_membership();

COMMIT;
