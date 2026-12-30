import { isDeepStrictEqual } from "node:util";
import { createReconciliationBudget, type Reply } from "./reconciliation-budget";
import { factKey } from "./reconciliation-facts";
import type { createReconciliationLedger } from "./reconciliation-publish";
import { scopeKey, selectScope, sources, type ReconcileScope, type ReconcileTarget, type Turn } from "./reconciliation-scope";
import type { IndependentSnapshot, SourcePage, SourceRow } from "./reconciliation-store";

type Ledger = ReturnType<typeof createReconciliationLedger>;
type Source = ReconcileScope["source"];
type EvidencePage = IndependentSnapshot & { cursor: number; next: number | null };
type Product = ReconcileTarget & { id: string; interval: "month" | "year" };
type Interval = { from: number; until: number };
type Authority = {
  scope: ReconcileScope;
  asOf: number;
  permission: "billing" | "subscription";
  fields: readonly string[];
  complete: boolean;
  run: number;
};

export function canShareSubscription(request: Authority, evidence: Authority) {
  return request.scope.source === "subscription" && scopeKey(request.scope) === scopeKey(evidence.scope)
    && request.run === evidence.run && request.asOf === evidence.asOf && request.permission === evidence.permission
    && request.complete && evidence.complete && isDeepStrictEqual([...request.fields].sort(), [...evidence.fields].sort());
}

function unionMs(intervals: readonly Interval[]) {
  let end = -Infinity;
  let total = 0;
  for (const { from, until } of [...intervals].sort((a, b) => a.from - b.from)) {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(until) || from > until) throw new Error("Invalid interval");
    total += Math.max(0, until - Math.max(from, end));
    end = Math.max(end, until);
  }
  return total;
}

export function activity(ledger: readonly Interval[], authority: readonly Interval[]) {
  const ledgerMs = unionMs(ledger);
  const authorityMs = unionMs(authority);
  const combinedMs = unionMs([...ledger, ...authority]);
  return { ledgerMs, authorityMs, combinedMs, overlapMs: ledgerMs + authorityMs - combinedMs };
}

type Status = "verified" | "withheld" | "failed" | "auth" | "budget" | "skipped";
type Maintenance = { startedAt: number; httpStatus: number; status?: Status };
const hour = 3_600_000;

export function observeReconciliation(now: number, lastVerifiedAt: number | null, maintenance?: Maintenance) {
  const day = 24 * hour;
  const localMidnight = Math.floor((now + 9 * hour) / day) * day - 9 * hour;
  const scheduled = localMidnight + 3 * hour;
  const scheduledAt = scheduled > now ? scheduled - day : scheduled;
  const current = maintenance && maintenance.startedAt >= scheduledAt && maintenance.startedAt <= now;
  const status = !current ? "missing" : maintenance.httpStatus !== 200 ? "failed" : maintenance.status ?? "skipped";
  const age = lastVerifiedAt === null ? null : now - lastVerifiedAt;
  return {
    scheduledAt, status, alert: status === "auth" || (status !== "verified" && now >= scheduledAt + hour),
    recover: status !== "verified" && age !== null && age >= 30 * hour,
    freshness: age === null ? "unknown" : age > 36 * hour ? "stale" : "fresh",
  };
}

type Options = {
  ledger: Ledger;
  clock: () => number;
  wait: (ms: number) => void;
  deadline: number;
  products: readonly Product[];
  product: (id: string, remainingMs: number) => Reply<Product>;
  page: (scope: ReconcileScope, cursor: number, remainingMs: number) => Reply<SourcePage>;
  independent: (scope: ReconcileScope, cursor: number, remainingMs: number) => Reply<EvidencePage>;
  authority?: { calls: number; retries: number; waitMs: number; intervals: readonly Interval[] };
};

function changedRows(source: Source, before: readonly SourceRow[], after: readonly SourceRow[]) {
  const old = new Map(before.map(row => [factKey(source, row), row]));
  let changed = 0;
  for (const row of after) {
    const key = factKey(source, row);
    if (!isDeepStrictEqual(row, old.get(key))) changed++;
    old.delete(key);
  }
  return changed + old.size;
}

function sourceEvidence(ledger: Ledger, proofs: Record<Source, IndependentSnapshot>) {
  return sources.flatMap(source => {
    const { scope, expectedRows, asOf } = proofs[source];
    const checked = ledger.readScope(scope);
    const publication = checked?.publication;
    if (checked?.status !== "verified" || !publication || publication.asOf !== asOf) return [];
    const expected = new Map(expectedRows.map(row => [factKey(source, row), row]));
    const observed = new Map(publication.rows.map(row => [factKey(source, row), row]));
    const missing = [...expected.keys()].filter(key => !observed.has(key)).length;
    const unexpected = [...observed.keys()].filter(key => !expected.has(key)).length;
    const duplicates = expectedRows.length - expected.size + publication.rows.length - observed.size;
    const differences = [...observed].filter(([key, row]) => !isDeepStrictEqual(row, expected.get(key))).length;
    const total = (rows: readonly SourceRow[]) => rows.reduce((sum, row) => sum + row.amountCents, BigInt(0));
    const usdDelta = total(publication.rows) - total(expectedRows);
    const currencies = [...expectedRows, ...publication.rows].filter(row => row.currency !== "usd").length;
    return [{
      scope, asOf, generation: checked.generation, verifiedAt: publication.verifiedAt,
      missing, unexpected, duplicates, unresolvedLinks: differences, unexplainedStates: differences,
      unresolvedCurrencyOrReversal: currencies, usdDelta,
    }];
  });
}

export function runReconciliation(options: Options) {
  const budget = createReconciliationBudget(options.clock, options.wait, options.deadline);
  return runWithBudget(options, budget);
}

function runWithBudget(options: Options, budget: ReturnType<typeof createReconciliationBudget>, cycleStartedAt = -Infinity) {
  const { ledger, clock, authority } = options;
  const intervals: Interval[] = [];
  const store = <T>(work: () => T) => {
    const from = clock();
    try {
      return work();
    } finally {
      intervals.push({ from, until: clock() });
    }
  };
  const run = budget.canRequest() ? store(() => ledger.begin(clock())) : null;
  const proofs = {} as Record<Source, IndependentSnapshot>;
  let sourceRows = 0;
  let sourceChanges = 0;
  let changedFacts = 0;
  let status: Status = run ? "failed" : "skipped";

  function readSources() {
    if (!run || options.products.length !== 4 || new Set(options.products.map(p => p.id)).size !== 4) return false;
    const { organizationId, environment } = run.leases[0].scope;
    for (const expected of options.products) {
      if (expected.organizationId !== organizationId || expected.environment !== environment) return false;
      const product = budget.request("product", ms => options.product(expected.id, ms));
      if (!isDeepStrictEqual(product, expected)) return false;
    }
    for (const lease of run.leases) {
      const { scope } = lease;
      let cursor: number | null = 1;
      while (cursor !== null) {
        const page: SourcePage | null = budget.request("page", ms => options.page(scope, cursor!, ms));
        if (!page || page.asOf < cycleStartedAt || !store(() => ledger.savePage(lease, page))) return false;
        sourceRows += page.rows.length;
        cursor = page.next;
      }
    }
    for (const { scope } of run.leases) {
      const expectedRows: SourceRow[] = [];
      let cursor: number | null = 1;
      let asOf: number | undefined;
      while (cursor !== null) {
        const page: EvidencePage | null = budget.request("independent", ms => options.independent(scope, cursor!, ms));
        if (!page || scopeKey(scope) !== scopeKey(page.scope) || page.cursor !== cursor
          || (asOf !== undefined && asOf !== page.asOf) || page.expectedRows.length > 100
          || (page.next !== null && (page.next !== cursor + 1 || !page.expectedRows.length))) return false;
        asOf = page.asOf;
        expectedRows.push(...page.expectedRows);
        cursor = page.next;
      }
      proofs[scope.source] = { scope, asOf: asOf!, expectedRows };
    }
    return true;
  }

  if (run && readSources() && budget.canPublish()) {
    const before = run.leases.map(({ scope }) => ledger.readScope(scope)?.publication?.rows ?? []);
    const result = store(() => ledger.publish(run, proofs));
    if (result) {
      status = result.unknownImpact || Object.keys(result.holds).length ? "withheld" : "verified";
      changedFacts = result.changed;
      if (!result.unknownImpact) {
        for (const [index, { scope }] of run.leases.entries()) {
          sourceChanges += changedRows(scope.source, before[index], proofs[scope.source].expectedRows);
        }
      }
    }
  }
  const report = budget.report();
  if (run && (status === "failed" || report.stop)) {
    ledger.fail(run, report.stop === "budget" ? "budget" : "incomplete");
  }
  const progress = run?.leases.map(({ scope }) => {
    const current = ledger.readScope(scope)!;
    return { source: scope.source, generation: current.generation, cursor: current.cursor, candidates: current.candidateCount };
  }) ?? [];
  const verified = Object.values(ledger.read().publication).map(point => point.verifiedAt);
  const evidence = (status === "verified" || status === "withheld") && !ledger.read().unknownImpact
    ? sourceEvidence(ledger, proofs) : [];
  return {
    status: report.stop ?? status, ...report, sourceRows, sourceChanges, changedFacts, progress, evidence,
    lastVerifiedAt: verified.length ? Math.min(...verified) : null,
    authorityCalls: authority?.calls ?? 0, authorityRetries: authority?.retries ?? 0,
    authorityWaitMs: authority?.waitMs ?? 0, totalCalls: report.count + (authority?.calls ?? 0),
    activity: activity(intervals, authority?.intervals ?? []),
  };
}

type Range = { scope: ReconcileScope; ledger: Ledger };

function completedAt({ scope, ledger }: Range, cycleStartedAt: number, now: number) {
  const state = ledger.read();
  if (state.unknownImpact || Object.keys(state.holds).length) return null;
  const times = sources.map(source => ledger.readScope({ ...scope, source }));
  if (times.some(row => row?.status !== "verified" || !row.publication || row.publication.asOf < cycleStartedAt)) return null;
  const oldest = Math.min(...times.map(row => row!.publication!.verifiedAt));
  return oldest >= cycleStartedAt && oldest <= now && now - oldest <= 36 * hour ? oldest : null;
}

export function createRangeSchedule(ranges: readonly Range[]) {
  const ordered = [...ranges].sort((a, b) => a.scope.from - b.scope.from);
  const first = ordered[0]?.scope;
  if (!first || ordered.some(({ scope }, i) => scope.organizationId !== first.organizationId
    || scope.environment !== first.environment || scope.source !== first.source
    || scope.from >= scope.until || (i > 0 && ordered[i - 1].scope.until !== scope.from))) {
    throw new Error("Invalid reconciliation ranges");
  }
  let turn: Turn = "recent";
  return (options: Omit<Options, "ledger"> & { cycleStartedAt: number }) => {
    const budget = createReconciliationBudget(options.clock, options.wait, options.deadline);
    const { cycleStartedAt } = options;
    const startedAt = options.clock();
    if (!Number.isSafeInteger(cycleStartedAt) || cycleStartedAt > startedAt) throw new Error("Invalid reconciliation cycle");
    let pending = ordered.filter(range => completedAt(range, cycleStartedAt, startedAt) === null);
    const attempted: ReconcileScope[] = [];
    let status: Status = "skipped";
    while (pending.length && budget.canRequest()) {
      const now = options.clock();
      const choices = pending.flatMap(({ scope, ledger }) => {
        const run = ledger.readScope(scope);
        if (run?.status === "running" && run.leaseUntil > now) return [];
        return [{ scope, attemptedAt: run?.attemptedAt ?? null }];
      });
      const scope = selectScope(choices, turn);
      if (!scope) break;
      const index = pending.findIndex(range => range.scope === scope);
      const range = pending[index];
      attempted.push(scope);
      const result = runWithBudget({ ...options, ledger: range.ledger }, budget, cycleStartedAt);
      turn = turn === "recent" ? "oldest" : "recent";
      status = result.status;
      if (status !== "verified") break;
      const nowAfter = options.clock();
      pending = ordered.filter(range => completedAt(range, cycleStartedAt, nowAfter) === null);
    }
    const report = budget.report();
    const finishedAt = options.clock();
    const times = ordered.map(range => completedAt(range, cycleStartedAt, finishedAt));
    const complete = times.every(time => time !== null);
    return {
      ...report, attempted, completed: times.filter(time => time !== null).length,
      status: complete ? "verified" : report.stop ?? (status === "verified" ? "withheld" : status),
      lastVerifiedAt: complete ? Math.min(...times as number[]) : null,
    };
  };
}
