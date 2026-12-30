import { isDeepStrictEqual } from "node:util";
import {
  factKey, verifyFacts, type Fact, type Impact, type Member, type Products, type Sources,
} from "./reconciliation-facts";
import { sources, type ReconcileLease, type ReconcileScope, type ReconcileTarget } from "./reconciliation-scope";
import { createReconciliationStore, type IndependentSnapshot, type SourcePage, type SourceRow } from "./reconciliation-store";

type Period = Pick<ReconcileScope, "from" | "until">;
type Source = ReconcileScope["source"];
type Batch = Readonly<{ leases: readonly ReconcileLease[]; through: number }>;
type Event = Readonly<{ id: string; memberId: string; source: Source; targetId: string; verified: boolean }>;
type Options = {
  target: ReconcileTarget;
  period: Period;
  historyFrom?: number;
  evidenceUntil?: number;
  leaseMs: number;
  clock: () => number;
  members: readonly Member[];
  products: Products;
  approvedPeriods?: readonly Period[];
};

function totals(facts: Iterable<Fact>, { from, until }: Period) {
  const payers = new Set<string>();
  const values = {
    paidCents: BigInt(0), paidTaxCents: BigInt(0), payments: BigInt(0), payers: BigInt(0),
    refundedCents: BigInt(0), refundedTaxCents: BigInt(0), refunds: BigInt(0),
  };
  for (const fact of facts) {
    if (fact.occurredAt < from || fact.occurredAt >= until) continue;
    if (fact.kind === "payment") {
      values.paidCents += fact.amountCents;
      values.paidTaxCents += fact.taxCents;
      values.payments++;
      payers.add(fact.memberId);
    } else if (fact.kind === "refund") {
      values.refundedCents += fact.amountCents;
      values.refundedTaxCents += fact.taxCents;
      values.refunds++;
    }
  }
  values.payers = BigInt(payers.size);
  return values;
}

type Metric = keyof ReturnType<typeof totals>;
type Value = Readonly<{ value: bigint; asOf: number; verifiedAt: number; generation: number }>;
type Publication = Partial<Record<Metric, Value>>;
type Result = { changed: number; holds: Impact; unknownImpact: boolean };

function changes(previous: ReadonlyMap<string, Fact>, rows: Sources, checked: ReturnType<typeof verifyFacts>) {
  const incoming = new Map<string, SourceRow>();
  for (const source of sources) {
    for (const row of rows[source]) incoming.set(factKey(source, row), row);
  }
  const next = new Map(previous);
  let changed = 0;
  for (const [key, fact] of previous) {
    const row = incoming.get(key);
    if (!row || row.memberId !== fact.memberId || row.customerId !== fact.customerId
      || row.subscriptionId !== fact.subscriptionId || row.orderId !== fact.orderId || row.paymentId !== fact.paymentId) return null;
    const held = fact.kind === "payment" ? checked.holds.paidCents
      : fact.kind === "refund" ? checked.holds.refundedCents : checked.holds.mrrCents;
    if (!held && !checked.facts.has(key)) {
      next.delete(key);
      changed++;
    }
  }
  for (const [key, fact] of checked.facts) {
    if (isDeepStrictEqual(previous.get(key), fact)) continue;
    next.set(key, Object.freeze(fact));
    changed++;
  }
  return { next, changed };
}

export function createReconciliationLedger(options: Options) {
  const { target, leaseMs, clock } = options;
  const period = { ...options.period };
  const from = options.historyFrom ?? period.from;
  const until = options.evidenceUntil ?? period.until;
  const approved = options.approvedPeriods?.some(p => p.from === period.from && p.until === period.until);
  const members = new Map(options.members.map(member => [member.id, member.customerId]));
  const products = new Map(options.products);
  const store = createReconciliationStore(target, leaseMs, clock, row =>
    row.memberId === undefined ? row.customerId === undefined
      : !!row.customerId && members.get(row.memberId) === row.customerId);
  const pending = new Map<string, Event & { sequence: number }>();
  const received = new Map<string, string>();
  let sequence = 0;
  let batch: Batch | null = null;
  let facts = new Map<string, Fact>();
  let publication: Publication = {};
  let holds: Impact = {};
  let unknownImpact = false;
  let failure: "incomplete" | "budget" | undefined;
  let closed = false;

  function notify(event: Event) {
    if (closed || !event.verified || !members.has(event.memberId) || !event.id || !event.targetId
      || !sources.includes(event.source) || received.has(event.id)) return false;
    received.set(event.id, event.memberId);
    pending.set(event.id, {
      id: event.id, memberId: event.memberId, source: event.source, targetId: event.targetId,
      verified: true, sequence: ++sequence,
    });
    return true;
  }

  function begin(now: number) {
    if (closed || (batch && now < batch.leases[0].leaseUntil)
      || !Number.isSafeInteger(period.from) || !Number.isSafeInteger(period.until)
      || period.from >= period.until || from > period.from || until < period.until) return null;
    const leases: ReconcileLease[] = [];
    for (const source of sources) {
      const lease = store.acquire({ ...target, source, from, until }, now);
      if (!lease) return null;
      leases.push(lease);
    }
    batch = Object.freeze({ leases: Object.freeze(leases), through: sequence });
    return batch;
  }

  function savePage(lease: ReconcileLease, page: SourcePage) {
    return !closed && store.savePage(lease, page);
  }

  function fail(run: Batch, reason: "incomplete" | "budget") {
    if (!closed && run === batch) failure = reason;
  }

  function publish(run: Batch, proofs: Readonly<Record<Source, IndependentSnapshot | null>>): Result | null {
    if (run !== batch || closed) return null;
    try {
      return publishBatch(run, proofs);
    } catch (error) {
      fail(run, "incomplete");
      throw error;
    }
  }

  function publishBatch(run: Batch, proofs: Readonly<Record<Source, IndependentSnapshot | null>>): Result | null {
    let result: Result | null = null;
    const checks = run.leases.map(lease => ({ lease, independent: proofs[lease.scope.source] }));
    store.publishBatch(checks, verified => {
      const asOf = verified[0].asOf;
      const rows = Object.fromEntries(verified.map(({ scope, rows }) => [scope.source, rows])) as Sources;
      const checked = verifyFacts(rows, members, products);
      const values = totals(checked.facts.values(), period);
      const update = changes(facts, rows, checked);
      const metrics = Object.keys(values) as Metric[];
      for (const metric of metrics) {
        if (values[metric] > BigInt(Number.MAX_SAFE_INTEGER)) checked.holds[metric] = "incomplete";
      }
      return verifiedAt => {
        if (run !== batch || closed || verified.some(source => source.asOf !== asOf)
          || [...checked.facts.values()].some(fact => members.get(fact.memberId) !== fact.customerId)) return false;
        if (checked.unknownImpact || !update) {
          unknownImpact = true;
          failure = undefined;
          result = { changed: 0, holds: {}, unknownImpact: true };
          return false;
        }
        const next = { ...publication };
        for (const metric of metrics) {
          if (!checked.holds[metric]) {
            next[metric] = Object.freeze({ value: values[metric], asOf, verifiedAt, generation: run.leases[0].generation });
          }
        }
        facts = update.next;
        publication = next;
        holds = checked.holds;
        unknownImpact = false;
        failure = undefined;
        batch = null;
        if (!Object.keys(holds).length) {
          for (const [id, event] of pending) {
            if (event.sequence <= run.through && rows[event.source].some(row =>
              row.id === event.targetId && row.memberId === event.memberId)) pending.delete(id);
          }
        }
        result = { changed: update.changed, holds: { ...holds }, unknownImpact };
        return true;
      };
    });
    if (!result) fail(run, "incomplete");
    return result;
  }

  function removeMember(memberId: string) {
    if (!members.delete(memberId)) return;
    store.removeMember(memberId);
    for (const [id, member] of received) {
      if (member === memberId) {
        received.delete(id);
        pending.delete(id);
      }
    }
    let affected = false;
    for (const [key, fact] of facts) {
      if (fact.memberId === memberId) {
        facts.delete(key);
        affected = true;
      }
    }
    if (affected) {
      closed = true;
      const retain = approved && !unknownImpact && !holds.paidCents && (publication.payers?.value ?? BigInt(0)) > BigInt(1);
      publication = retain ? { paidCents: publication.paidCents } : {};
      holds = {};
      unknownImpact = true;
      failure = undefined;
    }
  }

  function read() {
    return {
      facts: [...facts.values()], publication: { ...publication }, holds: { ...holds }, unknownImpact, failure,
      pending: [...pending.values()].map(event => ({ ...event })), receivedCount: received.size,
    };
  }

  return { begin, savePage, publish, fail, notify, removeMember, read, readScope: store.read };
}
