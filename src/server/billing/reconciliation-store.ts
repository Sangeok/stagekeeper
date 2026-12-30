import { isDeepStrictEqual } from "node:util";
import {
  allowedScope, scopeKey, selectScope,
  type ReconcileLease, type ReconcileScope, type ReconcileTarget, type Turn,
} from "./reconciliation-scope";

export type SourceRow = Readonly<{
  id: string;
  status: string;
  occurredAt: number;
  amountCents: bigint;
  taxCents: bigint;
  currency: string;
  memberId?: string;
  orderId?: string;
  paymentId?: string;
  subscriptionId?: string;
  customerId?: string;
  productId?: string;
  priceId?: string;
  interval?: "month" | "year";
  effectiveFrom?: number;
  effectiveUntil?: number;
  itemCount?: number;
  itemCents?: bigint;
  itemTaxCents?: bigint;
  subtotalCents?: bigint;
  netCents?: bigint;
  refundedCents?: bigint;
  refundedTaxCents?: bigint;
}>;

export type SourcePage = Readonly<{
  scope: ReconcileScope;
  asOf: number;
  rows: readonly SourceRow[];
  cursor: number;
  next: number | null;
}>;

export type IndependentSnapshot = Readonly<{
  scope: ReconcileScope;
  asOf: number;
  expectedRows: readonly SourceRow[];
}>;

type Publication = Readonly<{ verifiedAt: number; asOf: number; rows: readonly SourceRow[] }>;
type Proof = { lease: ReconcileLease; independent: IndependentSnapshot | null };
type VerifiedSource = { scope: ReconcileScope; asOf: number; rows: readonly SourceRow[] };
type Run = {
  lease: ReconcileLease;
  attemptedAt: number;
  status: "running" | "cancelled" | "verified";
  cursor: number | null;
  asOf: number | null;
  candidates: Map<string, SourceRow>;
  publication: Publication | null;
};

const rowFields = new Set([
  "id", "status", "occurredAt", "amountCents", "taxCents", "currency",
  "memberId", "orderId", "paymentId", "subscriptionId", "customerId", "productId", "priceId",
  "interval", "effectiveFrom", "effectiveUntil", "itemCount", "itemCents", "itemTaxCents",
  "subtotalCents", "netCents", "refundedCents", "refundedTaxCents",
]);

function indexRows(
  { source, from, until }: ReconcileScope, asOf: number, input: readonly SourceRow[],
  previous: ReadonlyMap<string, SourceRow> = new Map(),
) {
  const rows = new Map(previous);
  for (const row of input) {
    const key = source === "subscription" ? JSON.stringify([row.id, row.effectiveFrom]) : row.id;
    if (Object.keys(row).some(key => !rowFields.has(key))
      || !row.id || rows.has(key) || !Number.isSafeInteger(row.occurredAt)
      || row.occurredAt < from || row.occurredAt >= until || row.occurredAt > asOf) return null;
    rows.set(key, Object.freeze({ ...row }));
  }
  return rows;
}

export function createReconciliationStore(
  target: ReconcileTarget, leaseMs: number, clock: () => number,
  eligible: (row: SourceRow) => boolean = () => true,
) {
  const allowed = { organizationId: target.organizationId, environment: target.environment };
  const runs = new Map<string, Run>();
  let turn: Turn = "recent";

  function acquire(scope: ReconcileScope, now: number): ReconcileLease | null {
    if (!allowedScope(allowed, scope) || !Number.isSafeInteger(now)
      || !Number.isSafeInteger(now + leaseMs) || leaseMs <= 0) return null;
    const key = scopeKey(scope);
    const previous = runs.get(key);
    if (previous && (now < previous.attemptedAt || now < (previous.publication?.verifiedAt ?? -Infinity)
      || (previous.status === "running" && now < previous.lease.leaseUntil))) return null;
    const { organizationId, environment, source, from, until } = scope;
    const lease = Object.freeze({
      scope: Object.freeze({ organizationId, environment, source, from, until }),
      generation: (previous?.lease.generation ?? 0) + 1,
      leaseUntil: now + leaseMs,
    });
    runs.set(key, {
      lease, attemptedAt: now, status: "running", cursor: 1, asOf: null,
      candidates: new Map(), publication: previous?.publication ?? null,
    });
    return lease;
  }

  function acquireNext(scopes: readonly ReconcileScope[], now: number) {
    const pending = [];
    for (const scope of scopes) {
      if (!allowedScope(allowed, scope)) return null;
      const run = runs.get(scopeKey(scope));
      if (run?.status === "verified" || (run?.status === "running" && now < run.lease.leaseUntil)) continue;
      pending.push({ scope, attemptedAt: run?.attemptedAt ?? null });
    }
    const scope = selectScope(pending, turn);
    if (!scope) return null;
    const lease = acquire(scope, now);
    if (lease) turn = turn === "recent" ? "oldest" : "recent";
    return lease;
  }

  function active(lease: ReconcileLease) {
    const run = runs.get(scopeKey(lease.scope));
    return run?.lease === lease && run.status === "running" ? run : null;
  }

  function current(run: Run, asOf: number | null, now: number) {
    return Number.isSafeInteger(now) && now >= run.attemptedAt && now < run.lease.leaseUntil
      && now >= (asOf ?? -Infinity) && active(run.lease) === run;
  }

  function commit(run: Run, asOf: number | null, change: () => Run | null) {
    const now = clock();
    if (!current(run, asOf, now)) return false;
    const staged = change();
    if (!staged) return false;
    runs.set(scopeKey(run.lease.scope), staged);
    return true;
  }

  function savePage(lease: ReconcileLease, page: SourcePage) {
    const run = active(lease);
    const { scope, cursor, next, asOf, rows } = page;
    if (!run || run.cursor === null || !allowedScope(allowed, scope) || scopeKey(scope) !== scopeKey(lease.scope)
      || cursor !== run.cursor || !Number.isSafeInteger(asOf)
      || asOf < (run.publication?.asOf ?? -Infinity) || (run.asOf !== null && asOf !== run.asOf)
      || rows.length > 100 || (next !== null && (next !== cursor + 1 || !rows.length))) return false;
    const candidates = indexRows(scope, asOf, rows, run.candidates);
    if (!candidates) return false;
    return commit(run, asOf, () => [...candidates.values()].every(eligible)
      ? { ...run, asOf, cursor: next, candidates } : null);
  }

  function cancel(lease: ReconcileLease) {
    const run = active(lease);
    return !!run && commit(run, run.asOf, () => ({ ...run, status: "cancelled", cursor: null, candidates: new Map() }));
  }

  function verify({ lease, independent }: Proof) {
    const run = active(lease);
    if (!run || !independent || run.cursor !== null) return null;
    const { scope, asOf, expectedRows } = independent;
    if (run.asOf !== asOf || !allowedScope(allowed, scope) || scopeKey(scope) !== scopeKey(lease.scope)
      || !Array.isArray(expectedRows)) return null;
    const expected = indexRows(scope, asOf, expectedRows);
    if (!isDeepStrictEqual(run.candidates, expected)) return null;
    const rows = Object.freeze([...run.candidates.values()]);
    return { run, source: { scope: lease.scope, asOf, rows } };
  }

  function publishBatch(
    proofs: readonly Proof[],
    prepare?: (sources: readonly VerifiedSource[]) => (verifiedAt: number) => boolean,
  ) {
    const checks = proofs.map(verify);
    if (!checks.length || checks.some(check => !check)) return false;
    const verified = checks.filter(check => check !== null);
    if (new Set(verified.map(check => check.run)).size !== verified.length) return false;
    const apply = prepare?.(verified.map(check => check.source));
    const verifiedAt = clock();
    if (!verified.every(({ run, source }) => current(run, source.asOf, verifiedAt)
      && source.rows.every(eligible))) return false;
    if (apply && !apply(verifiedAt)) return false;
    for (const { run, source: { asOf, rows } } of verified) {
      runs.set(scopeKey(run.lease.scope), {
        ...run, status: "verified", candidates: new Map(),
        publication: Object.freeze({ verifiedAt, asOf, rows }),
      });
    }
    return true;
  }

  function publish(lease: ReconcileLease, independent: IndependentSnapshot | null) {
    return publishBatch([{ lease, independent }]);
  }

  function removeMember(memberId: string) {
    const belongs = (row: SourceRow) => row.memberId === memberId;
    for (const [key, run] of runs) {
      if (run.publication?.rows.some(belongs) || [...run.candidates.values()].some(belongs)) {
        runs.set(key, { ...run, status: "cancelled", cursor: null, candidates: new Map(), publication: null });
      }
    }
  }

  function read(scope: ReconcileScope) {
    const run = runs.get(scopeKey(scope));
    if (!run) return null;
    const { lease, status, attemptedAt, cursor, candidates, publication } = run;
    return {
      generation: lease.generation, leaseUntil: lease.leaseUntil, attemptedAt, cursor, status,
      reason: status === "verified" ? null : status === "running" ? "incomplete" : "cancelled",
      candidateCount: candidates.size, publication,
    };
  }

  return { acquire, acquireNext, savePage, cancel, publish, publishBatch, removeMember, read };
}
