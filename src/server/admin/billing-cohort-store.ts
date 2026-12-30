export const billingCohortSchema = [
  `CREATE TABLE billing_cohort_watermark (
    organization_id text NOT NULL,
    environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
    minimum_revision bigint NOT NULL CHECK (minimum_revision >= 0),
    PRIMARY KEY (organization_id, environment)
  )`,
  `CREATE TABLE billing_cohort_state (
    scope_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id text NOT NULL,
    environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
    period_from bigint NOT NULL,
    period_until bigint NOT NULL CHECK (period_from < period_until),
    version bigint NOT NULL CHECK (version > 0),
    revision bigint NOT NULL CHECK (revision >= 0),
    as_of bigint NOT NULL,
    verified_at bigint NOT NULL CHECK (verified_at <= as_of),
    eligible bigint CHECK (eligible >= 0),
    converted bigint CHECK (converted BETWEEN 0 AND eligible),
    observing bigint CHECK (observing >= 0),
    rebuild_at bigint CHECK (rebuild_at >= revision),
    CHECK (
      (eligible IS NOT NULL AND converted IS NOT NULL AND observing IS NOT NULL)
      OR (eligible IS NULL AND converted IS NULL AND observing IS NULL AND rebuild_at IS NOT NULL)
    ),
    batch_id text NOT NULL,
    operation text NOT NULL CHECK (operation IN ('initialize', 'update', 'rebuild')),
    UNIQUE (organization_id, environment, period_from, period_until)
  )`,
  `CREATE TABLE billing_cohort_member (
    scope_id bigint NOT NULL REFERENCES billing_cohort_state ON DELETE CASCADE,
    member_id text NOT NULL,
    joined_at bigint NOT NULL,
    first_paid_at bigint CHECK (first_paid_at >= joined_at),
    deadline bigint,
    PRIMARY KEY (scope_id, member_id)
  )`,
  `CREATE INDEX billing_cohort_deadline ON billing_cohort_member (scope_id, deadline)
    WHERE deadline IS NOT NULL`,
];

type Query = (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
type Transaction = <T>(work: (query: Query) => Promise<T>) => Promise<T>;
type Target = {
  organizationId: string;
  environment: "sandbox" | "production";
};
type Scope = Target & { from: number; until: number };
type Purge = Target & { id: string; revision: number };
type Batch = Scope & { revision: number; asOf: number; verifiedAt: number; batchId: string };
export type BillingCohortMember = { id: string; joinedAt: number; firstPaidAt: number | null; excluded?: boolean };
type Change = BillingCohortMember | { id: string; deleted: true };
type Snapshot = Batch & { members: readonly BillingCohortMember[] };
type Update = Batch & { expectedVersion: number; changes: readonly Change[] };
type Counts = { eligible: number; converted: number; observing: number };
type Withheld = { eligible: null; converted: null; observing: null };
export type BillingCohortState = (Counts | Withheld) & {
  version: number;
  revision: number;
  asOf: number;
  verifiedAt: number;
  rebuildAt: number | null;
};
type Operation = "initialize" | "update" | "rebuild";
type Result = {
  state: "published" | "duplicate" | "conflict" | "rebuild-required";
  current: BillingCohortState;
};
type Stored = { scopeId: number; batchId: string; operation: unknown; current: BillingCohortState };
type MemberRows = { ids: string[]; members: BillingCohortMember[] };

const windowMs = 168 * 3_600_000;
const chunkSize = 1000;
const stateColumns = `scope_id, batch_id, operation, version, revision, as_of, verified_at,
  eligible, converted, observing, rebuild_at`;
const targetFilter = `organization_id = $1 AND environment = $2`;
const scopeFilter = `${targetFilter} AND period_from = $3 AND period_until = $4`;

function validId(id: string) {
  return typeof id === "string" && id.trim().length > 0 && !id.includes("\0") && id.isWellFormed();
}

function targetParams({ organizationId, environment }: Target) {
  if (!validId(organizationId) || !["sandbox", "production"].includes(environment)) {
    throw new RangeError("invalid cohort scope");
  }
  return [organizationId, environment];
}

function scopeParams(scope: Scope) {
  const { from, until } = scope;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(until) || from >= until) {
    throw new RangeError("invalid cohort scope");
  }
  return [...targetParams(scope), from, until];
}

function validRevision(revision: number) {
  return Number.isSafeInteger(revision) && revision >= 0;
}

function prepare(input: Batch, operation: Operation, expectedVersion: number) {
  const { organizationId, environment, from, until, asOf, verifiedAt, revision, batchId } = input;
  const batch = { organizationId, environment, from, until, asOf, verifiedAt, revision, batchId };
  const scope = scopeParams(batch);
  if (!validId(batchId) || !Number.isSafeInteger(asOf) || !Number.isSafeInteger(verifiedAt) || verifiedAt > asOf
    || !Number.isSafeInteger(expectedVersion) || (operation !== "initialize" && expectedVersion < 1)) {
    throw new RangeError("invalid cohort batch");
  }
  return { scope, batch, expectedVersion, operation };
}

function prepareMembers(batch: Batch, changes: readonly Change[], operation: Operation): MemberRows | null {
  if (!validRevision(batch.revision) || !Array.isArray(changes)) return null;
  const ids = new Set<string>();
  const members: BillingCohortMember[] = [];
  for (const change of changes) {
    if (!change || !validId(change.id) || ids.has(change.id)) return null;
    ids.add(change.id);
    if ("deleted" in change) {
      if (operation !== "update" || change.deleted !== true || "joinedAt" in change
        || "firstPaidAt" in change || "excluded" in change) return null;
      continue;
    }
    const { id, joinedAt, firstPaidAt, excluded } = change;
    if (!Number.isSafeInteger(joinedAt) || !Number.isSafeInteger(joinedAt + windowMs)
      || (firstPaidAt !== null && (!Number.isSafeInteger(firstPaidAt) || firstPaidAt < joinedAt))
      || (excluded !== undefined && typeof excluded !== "boolean")) return null;
    if (!excluded && joinedAt >= batch.from && joinedAt < batch.until) {
      members.push({ id, joinedAt, firstPaidAt });
    }
  }
  return { ids: [...ids], members };
}

function prepareSnapshot(snapshot: Snapshot, operation: "initialize" | "rebuild", expectedVersion: number) {
  const input = prepare(snapshot, operation, expectedVersion);
  const rows = prepareMembers(input.batch, snapshot.members, operation);
  if (!rows) throw new RangeError("invalid cohort snapshot");
  return { ...input, rows };
}

function integer(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "bigint" || (typeof value === "string" && /^-?\d+$/.test(value))) {
    const number = Number(value);
    if (Number.isSafeInteger(number)) return number;
  }
  throw new RangeError("invalid cohort integer");
}

function counts(row: Record<string, unknown>): Counts {
  return { eligible: integer(row.eligible), converted: integer(row.converted), observing: integer(row.observing) };
}

function stored(row: Record<string, unknown>): Stored {
  if (typeof row.batch_id !== "string") throw new Error("invalid cohort state");
  const withheld = row.eligible === null && row.converted === null && row.observing === null;
  const figures = withheld ? { eligible: null, converted: null, observing: null } : counts(row);
  return {
    scopeId: integer(row.scope_id), batchId: row.batch_id, operation: row.operation,
    current: {
      ...figures, version: integer(row.version), revision: integer(row.revision),
      asOf: integer(row.as_of), verifiedAt: integer(row.verified_at),
      rebuildAt: row.rebuild_at === null ? null : integer(row.rebuild_at),
    },
  };
}

async function lockTarget(query: Query, target: string[]) {
  const lock = `SELECT minimum_revision FROM billing_cohort_watermark WHERE ${targetFilter} FOR UPDATE`;
  const { rows } = await query(lock, target);
  if (rows.length) return integer(rows[0].minimum_revision);
  await query(`
    INSERT INTO billing_cohort_watermark (organization_id, environment, minimum_revision)
    VALUES ($1, $2, 0) ON CONFLICT (organization_id, environment) DO NOTHING`, target);
  const created = await query(lock, target);
  return integer(created.rows[0].minimum_revision);
}

async function purgeMember(query: Query, target: string[], id: string, revision: number) {
  const previous = await lockTarget(query, target);
  const { rows } = await query(`
    SELECT MAX(COALESCE(rebuild_at, revision)) AS latest FROM billing_cohort_state WHERE ${targetFilter}`, target);
  const latest = rows[0].latest === null ? 0 : integer(rows[0].latest);
  const minimumRevision = Math.max(previous, revision, latest);
  if (minimumRevision > previous) {
    await query(`
      UPDATE billing_cohort_watermark SET minimum_revision = $3 WHERE ${targetFilter}`, [...target, minimumRevision]);
  }
  const result = await query(`
    WITH removed AS (
      DELETE FROM billing_cohort_member AS member USING billing_cohort_state AS state
      WHERE state.organization_id = $1 AND state.environment = $2
        AND member.scope_id = state.scope_id AND member.member_id = $3
      RETURNING member.scope_id
    ), withheld AS (
      UPDATE billing_cohort_state SET
        version = version + 1, rebuild_at = $4, eligible = NULL, converted = NULL, observing = NULL
      WHERE scope_id IN (SELECT scope_id FROM removed) RETURNING scope_id
    )
    SELECT (SELECT COUNT(*) FROM removed) AS deleted, (SELECT COUNT(*) FROM withheld) AS withheld`,
    [...target, id, minimumRevision]);
  const deleted = integer(result.rows[0].deleted);
  const withheld = integer(result.rows[0].withheld);
  if (withheld !== deleted) throw new Error("cohort purge conflict");
  return { minimumRevision, deleted, withheld };
}

async function readState(query: Query, scope: unknown[], lock: boolean) {
  const { rows } = await query(
    `SELECT ${stateColumns} FROM billing_cohort_state WHERE ${scopeFilter}${lock ? " FOR UPDATE" : ""}`, scope,
  );
  return rows.length ? stored(rows[0]) : null;
}

function add(totals: Counts, delta: Counts, direction: 1 | -1) {
  totals.eligible += direction * delta.eligible;
  totals.converted += direction * delta.converted;
  totals.observing += direction * delta.observing;
}

const mature = `joined_at + ${windowMs} <= $2`;
const conversionCounts = `
  COUNT(*) FILTER (WHERE ${mature}) AS eligible,
  COUNT(*) FILTER (WHERE ${mature} AND first_paid_at < joined_at + ${windowMs}) AS converted`;
const memberCounts = `${conversionCounts},
  COUNT(*) FILTER (WHERE joined_at <= $2 AND NOT (${mature})) AS observing`;

async function insertMembers(query: Query, scopeId: number, asOf: number, members: BillingCohortMember[], totals: Counts) {
  for (let start = 0; start < members.length; start += chunkSize) {
    const chunk = members.slice(start, start + chunkSize);
    const { rows } = await query(`
      WITH inserted AS (
        INSERT INTO billing_cohort_member (scope_id, member_id, joined_at, first_paid_at, deadline)
        SELECT $1, member_id, joined_at, first_paid_at,
          CASE WHEN joined_at > $2 THEN joined_at
               WHEN joined_at + ${windowMs} > $2 THEN joined_at + ${windowMs} END
        FROM unnest($3::text[], $4::bigint[], $5::bigint[]) AS input(member_id, joined_at, first_paid_at)
        RETURNING joined_at, first_paid_at
      )
      SELECT ${memberCounts} FROM inserted`, [
      scopeId, asOf, chunk.map(member => member.id), chunk.map(member => member.joinedAt),
      chunk.map(member => member.firstPaidAt),
    ]);
    add(totals, counts(rows[0]), 1);
  }
}

async function removeMembers(query: Query, scopeId: number, asOf: number, ids: string[], totals: Counts) {
  for (let start = 0; start < ids.length; start += chunkSize) {
    const { rows } = await query(`
      WITH removed AS (
        DELETE FROM billing_cohort_member WHERE scope_id = $1 AND member_id = ANY($3::text[])
        RETURNING joined_at, first_paid_at
      )
      SELECT ${memberCounts} FROM removed`, [scopeId, asOf, ids.slice(start, start + chunkSize)]);
    add(totals, counts(rows[0]), -1);
  }
}

async function advanceDeadlines(query: Query, scopeId: number, before: number, asOf: number, totals: Counts) {
  if (before === asOf) return;
  const { rows } = await query(`
    WITH due AS (
      UPDATE billing_cohort_member
      SET deadline = CASE WHEN joined_at + ${windowMs} > $2 THEN joined_at + ${windowMs} END
      WHERE scope_id = $1 AND deadline <= $2
      RETURNING joined_at, first_paid_at
    )
    SELECT ${conversionCounts},
      COUNT(*) FILTER (WHERE joined_at > $3) - COUNT(*) FILTER (WHERE ${mature}) AS observing
    FROM due`, [scopeId, asOf, before]);
  add(totals, counts(rows[0]), 1);
}

function samePoint(batch: Batch, current: BillingCohortState) {
  return batch.revision === current.revision && batch.asOf === current.asOf && batch.verifiedAt === current.verifiedAt;
}

function replay(previous: Stored, batch: Batch, operation: Operation, expectedVersion: number): Result {
  const { current } = previous;
  const duplicate = current.rebuildAt === null && previous.operation === operation
    && expectedVersion === current.version - 1 && samePoint(batch, current);
  return { state: duplicate ? "duplicate" : "conflict", current };
}

async function hold(query: Query, previous: Stored, revision: number, minimumRevision: number): Promise<Result> {
  const { scopeId, current } = previous;
  const rebuildAt = Math.max(current.rebuildAt ?? current.revision, minimumRevision, validRevision(revision) ? revision : 0);
  if (current.rebuildAt === rebuildAt) return { state: "rebuild-required", current };
  const { rows } = await query(`
    UPDATE billing_cohort_state SET rebuild_at = $3, version = version + 1
    WHERE scope_id = $1 AND version = $2 RETURNING ${stateColumns}`, [scopeId, current.version, rebuildAt]);
  if (rows.length !== 1) throw new Error("cohort version conflict");
  return { state: "rebuild-required", current: stored(rows[0]).current };
}

async function publish(
  query: Query, previous: Stored, batch: Batch, operation: Operation, totals: Counts,
): Promise<Result> {
  const { scopeId, current } = previous;
  const { rows } = await query(`
    UPDATE billing_cohort_state SET
      version = version + 1, revision = $3, as_of = $4, verified_at = $5,
      eligible = $6, converted = $7, observing = $8, rebuild_at = NULL, batch_id = $9, operation = $10
    WHERE scope_id = $1 AND version = $2 RETURNING ${stateColumns}`, [
    scopeId, current.version, batch.revision, batch.asOf, batch.verifiedAt,
    totals.eligible, totals.converted, totals.observing, batch.batchId, operation,
  ]);
  if (rows.length !== 1) throw new Error("cohort version conflict");
  return { state: "published", current: stored(rows[0]).current };
}

async function initialize(query: Query, input: ReturnType<typeof prepareSnapshot>): Promise<Result> {
  const { scope, batch } = input;
  const minimumRevision = await lockTarget(query, targetParams(batch));
  if (batch.revision < minimumRevision) throw new RangeError("stale cohort snapshot");
  const { rows } = await query(`
    INSERT INTO billing_cohort_state (
      organization_id, environment, period_from, period_until, version, revision, as_of, verified_at,
      eligible, converted, observing, batch_id, operation
    ) VALUES ($1, $2, $3, $4, 1, $5, $6, $7, 0, 0, 0, $8, 'initialize')
    ON CONFLICT (organization_id, environment, period_from, period_until) DO NOTHING
    RETURNING ${stateColumns}`, [...scope, batch.revision, batch.asOf, batch.verifiedAt, batch.batchId]);
  if (!rows.length) {
    const previous = await readState(query, scope, true);
    if (!previous) throw new Error("missing cohort state");
    if (previous.batchId === batch.batchId) return replay(previous, batch, "initialize", 0);
    return { state: "conflict", current: previous.current };
  }
  const { scopeId } = stored(rows[0]);
  const totals = { eligible: 0, converted: 0, observing: 0 };
  await insertMembers(query, scopeId, batch.asOf, input.rows.members, totals);
  const result = await query(`
    UPDATE billing_cohort_state SET eligible = $2, converted = $3, observing = $4
    WHERE scope_id = $1 AND version = 1 RETURNING ${stateColumns}`, [
    scopeId, totals.eligible, totals.converted, totals.observing,
  ]);
  if (result.rows.length !== 1) throw new Error("cohort version conflict");
  return { state: "published", current: stored(result.rows[0]).current };
}

async function write(query: Query, input: ReturnType<typeof prepare>, rows: MemberRows | null): Promise<Result> {
  const { scope, batch, operation, expectedVersion } = input;
  const minimumRevision = await lockTarget(query, targetParams(batch));
  if (operation === "rebuild" && batch.revision < minimumRevision) throw new RangeError("stale cohort snapshot");
  const previous = await readState(query, scope, true);
  if (!previous) throw new RangeError("cohort is not initialized");
  const { scopeId, current } = previous;
  if (previous.batchId === batch.batchId && rows && batch.revision >= minimumRevision) {
    return replay(previous, batch, operation, expectedVersion);
  }
  if (current.version !== expectedVersion) return { state: "conflict", current };
  if (batch.asOf < current.asOf || batch.verifiedAt < current.verifiedAt) throw new RangeError("cohort time reversed");
  if (!rows || batch.revision < minimumRevision) return hold(query, previous, batch.revision, minimumRevision);
  let totals: Counts;
  if (operation === "rebuild") {
    if (batch.revision < (current.rebuildAt ?? current.revision)) throw new RangeError("stale cohort snapshot");
    await query("DELETE FROM billing_cohort_member WHERE scope_id = $1", [scopeId]);
    totals = { eligible: 0, converted: 0, observing: 0 };
  } else {
    if (current.rebuildAt !== null || batch.revision !== current.revision + Number(rows.ids.length > 0)) {
      return hold(query, previous, batch.revision, minimumRevision);
    }
    if (!rows.ids.length && samePoint(batch, current)) return { state: "duplicate", current };
    totals = counts(current);
    await removeMembers(query, scopeId, current.asOf, rows.ids, totals);
    await advanceDeadlines(query, scopeId, current.asOf, batch.asOf, totals);
  }
  await insertMembers(query, scopeId, batch.asOf, rows.members, totals);
  return publish(query, previous, batch, operation, totals);
}

export function createBillingCohortStore(transaction: Transaction) {
  return {
    async read(scope: Scope) {
      const params = scopeParams(scope);
      return transaction(async query => (await readState(query, params, false))?.current ?? null);
    },
    async initialize(snapshot: Snapshot) {
      const prepared = prepareSnapshot(snapshot, "initialize", 0);
      return transaction(query => initialize(query, prepared));
    },
    async update(input: Update) {
      const prepared = prepare(input, "update", input.expectedVersion);
      const rows = prepareMembers(prepared.batch, input.changes, "update");
      return transaction(query => write(query, prepared, rows));
    },
    async rebuild(snapshot: Snapshot & { expectedVersion: number }) {
      const prepared = prepareSnapshot(snapshot, "rebuild", snapshot.expectedVersion);
      return transaction(query => write(query, prepared, prepared.rows));
    },
    async purgeMember(input: Purge) {
      const target = targetParams(input);
      const { id, revision } = input;
      if (!validId(id) || !validRevision(revision)) throw new RangeError("invalid cohort purge");
      return transaction(query => purgeMember(query, target, id, revision));
    },
  };
}
