import assert from "node:assert/strict";
import { it } from "node:test";
import {
  billingRatio, calculateBillingPublication, createBillingPublicationIndex, createBillingReader, renderBillingPublication,
} from "./billing-publication";

const from = Date.parse("2026-12-19T15:00:00Z");
const until = Date.parse("2026-12-30T15:00:00Z");
const asOf = Date.parse("2026-12-30T03:00:00Z");
const verifiedAt = Date.parse("2026-12-30T02:00:00Z");
const refundedAt = Date.parse("2026-12-29T03:00:00Z");
const hour = 3_600_000;
const body = { from: "2026-12-20", until: "2026-12-31", billingVersion: 2 };
const members = [
  ["a", "2026-12-01T01:00:00Z"], ["b", "2026-12-01T01:00:00Z"],
  ["c", "2026-12-20T03:00:00Z"], ["d", "2026-12-20T03:00:00Z"], ["e", "2026-12-20T03:00:00Z"],
  ["f", "2026-12-23T03:00:00Z"], ["g", "2026-12-23T03:00:00Z"], ["h", "2026-12-23T03:00:00.001Z"],
  ["i", "2026-12-28T03:00:00Z"], ["j", "2026-12-29T03:00:00Z"],
].map(([id, date]) => ({ id, joinedAt: Date.parse(date) }));

function charge(memberId: string, date: string, amount: number, id = memberId) {
  return {
    id, kind: "payment" as const, status: "succeeded", memberId, subscriptionId: "contract-" + memberId,
    occurredAt: Date.parse(date), amountCents: BigInt(amount), taxCents: BigInt(amount / 11),
  };
}

function contract(memberId: string, amount: number, interval: "month" | "year", status: string, end: number) {
  const effectiveFrom = members.find(member => member.id === memberId)!.joinedAt;
  return {
    id: "contract-" + memberId, kind: "subscription" as const, memberId, status, interval, effectiveFrom,
    effectiveUntil: end, occurredAt: effectiveFrom, amountCents: BigInt(amount), taxCents: BigInt(0),
  };
}

function point(value: number, time = verifiedAt) {
  return { value: BigInt(value), verifiedAt: time, asOf: time, generation: time === verifiedAt ? 2 : 1 };
}

function sample() {
  const facts = [
    charge("a", "2026-12-10T03:00:00Z", 2200), charge("b", "2026-12-10T03:00:00Z", 1100),
    charge("c", "2026-12-27T02:59:59.999Z", 1100), charge("d", "2026-12-27T03:00:00Z", 2200),
    charge("e", "2026-12-20T04:00:00Z", 5500), charge("h", "2026-12-26T03:00:00Z", 11000),
    charge("c", "2026-12-28T03:00:00Z", 1100, "c-2"),
    contract("a", 2000, "month", "active", asOf + 1), contract("b", 1100, "month", "ended", asOf - hour),
    contract("c", 60000, "year", "active", until), contract("d", 2200, "month", "ended", asOf - hour),
    contract("e", 5500, "month", "ended", asOf - hour), contract("h", 11000, "month", "ended", asOf - hour),
    contract("f", 1000, "month", "trialing", until), contract("g", 1000, "month", "active", until),
  ];
  return {
    from, until, asOf, members,
    ledger: {
      facts, unknownImpact: false,
      publication: {
        paidCents: point(20900), paidTaxCents: point(1900), payments: point(5), payers: point(4),
        refunds: point(2, refundedAt), refundedCents: point(880, refundedAt), refundedTaxCents: point(80, refundedAt),
      },
      holds: { refunds: "dispute", refundedCents: "dispute", refundedTaxCents: "dispute" } as const,
    },
  };
}

const ready = (value: number) => ({ state: "ready", value, verifiedAt: "2026-12-30T02:00:00.000Z", reason: null });
const withheld = (value: number) => ({ state: "withheld", value, verifiedAt: "2026-12-29T03:00:00.000Z", reason: "dispute" });
const expected = {
  version: 2, timezone: "Asia/Seoul", from: "2026-12-20", until: "2026-12-31", asOf: "2026-12-30T03:00:00.000Z",
  metrics: {
    paidCents: ready(20900), refundedCents: withheld(880), paidTaxCents: ready(1900), refundedTaxCents: withheld(80),
    payments: ready(5), refunds: withheld(2), payers: ready(4), mrrCents: ready(7000), arrCents: ready(84000),
    eligible: ready(5), converted: ready(2), observing: ready(3), startingAccounts: ready(2), retainedAccounts: ready(1),
  },
};

it("renders the fixed Korean period and the two-metric example with distinct success times", () => {
  const publication = calculateBillingPublication(sample());
  const full = renderBillingPublication(publication, "billing");
  assert.deepEqual(full, expected);
  assert.deepEqual({ ...full, metrics: { paidCents: full.metrics.paidCents, refundedCents: full.metrics.refundedCents } }, {
    version: 2, timezone: "Asia/Seoul", from: "2026-12-20", until: "2026-12-31", asOf: "2026-12-30T03:00:00.000Z",
    metrics: {
      paidCents: { state: "ready", value: 20900, verifiedAt: "2026-12-30T02:00:00.000Z", reason: null },
      refundedCents: { state: "withheld", value: 880, verifiedAt: "2026-12-29T03:00:00.000Z", reason: "dispute" },
    },
  });
  assert.deepEqual(renderBillingPublication(publication, "dashboard"), {
    ...expected, metrics: { eligible: ready(5), converted: ready(2), observing: ready(3) },
  });
  assert.equal(billingRatio(publication, "converted"), 0.4);
  assert.equal(billingRatio(publication, "retainedAccounts"), 0.5);
});

it("includes the first payment one millisecond before 168 hours and excludes the exact boundary", () => {
  const publication = calculateBillingPublication(sample());
  assert.equal(publication.contributions.get("c")?.converted, true);
  assert.equal(publication.contributions.get("d")?.converted, false);
  assert.equal(publication.contributions.get("f")?.eligible, true);
  assert.equal(publication.contributions.get("h")?.observing, true);
  assert.equal(publication.metrics.payers.point?.value, BigInt(4));
});

it("updates only changed cohorts and expired contracts without advancing a source verification clock", () => {
  const input = sample();
  const before = calculateBillingPublication(input);
  const after = calculateBillingPublication({ ...input, asOf: asOf + 1 }, before);
  assert.equal(after.metrics.eligible.point?.value, BigInt(6));
  assert.equal(after.metrics.observing.point?.value, BigInt(2));
  assert.equal(after.metrics.arrCents.point?.value, BigInt(60000));
  assert.equal(after.metrics.mrrCents.point?.value, BigInt(5000));
  assert.equal(after.metrics.arrCents.point?.verifiedAt, verifiedAt);
  assert.equal(after.metrics.retainedAccounts.point?.value, BigInt(0));
  assert.equal(after.contributions.get("c"), before.contributions.get("c"));
  assert.deepEqual(after.invalidatedDays, []);
  const changed = calculateBillingPublication({
    ...input, asOf: asOf + 2,
    members: [...members.filter(m => m.id !== "j").map(m => m.id === "f" ? { ...m, excluded: true } : m),
      { id: "k", joinedAt: asOf + 2 }],
  }, after);
  assert.equal(changed.metrics.eligible.point?.value, BigInt(5));
  assert.equal(changed.metrics.observing.point?.value, BigInt(2));
  assert.equal(changed.contributions.has("j"), false);
  assert.equal(changed.contributions.has("f"), false);
  assert.equal(changed.contributions.has("k"), true);
});

it("invalidates both event days and recomputes conversion and retention when older payment times are corrected", () => {
  const input = sample();
  const before = calculateBillingPublication(input);
  const facts = input.ledger.facts.map(row => {
    if (row.id === "c") return { ...row, occurredAt: Date.parse("2026-12-28T03:00:00Z") };
    if (row.id === "a") return { ...row, occurredAt: Date.parse("2026-12-21T03:00:00Z") };
    return row;
  });
  const after = calculateBillingPublication({
    ...input, ledger: { ...input.ledger, facts, publication: {
      ...input.ledger.publication, paidCents: point(23100), payments: point(6), payers: point(5), paidTaxCents: point(2100),
    } },
  }, before);
  assert.deepEqual(after.invalidatedDays, ["2026-12-10", "2026-12-21", "2026-12-27", "2026-12-28"]);
  assert.equal(after.metrics.converted.point?.value, BigInt(1));
  assert.equal(after.metrics.startingAccounts.point?.value, BigInt(1));
  assert.equal(after.metrics.retainedAccounts.point?.value, BigInt(0));
});

it("distinguishes zero from unknown, retains the oldest mandatory verification, and prioritizes a hold over expiry", () => {
  const input = sample();
  const times = { subscription: verifiedAt, payment: verifiedAt, order: asOf - 36 * hour, refund: refundedAt, dispute: verifiedAt };
  const fresh = calculateBillingPublication({ ...input, sourceTimes: times });
  assert.equal(renderBillingPublication(fresh, "billing").metrics.paidCents.state, "ready");
  assert.equal(fresh.metrics.eligible.point?.verifiedAt, times.order);
  const older = calculateBillingPublication({ ...input, sourceTimes: { ...times, order: times.order - 1 } });
  const aged = renderBillingPublication(older, "billing").metrics;
  assert.equal(aged.paidCents.state, "stale");
  assert.equal(aged.paidCents.reason, "expired");
  assert.equal(billingRatio(older, "converted"), null);
  assert.equal(billingRatio(older, "retainedAccounts"), null);
  assert.equal(aged.refundedCents.state, "withheld");
  const zero = calculateBillingPublication({
    ...input, members: [], ledger: { ...input.ledger, facts: [], publication: {
      paidCents: point(0), paidTaxCents: point(0), payments: point(0), payers: point(0),
    } },
  });
  assert.deepEqual(renderBillingPublication(zero, "billing").metrics.paidCents, ready(0));
  assert.equal(billingRatio(zero, "converted"), null);
  assert.equal(billingRatio(zero, "retainedAccounts"), null);
  const missing = calculateBillingPublication({ ...input, ledger: { facts: [], publication: {}, holds: {}, unknownImpact: false } });
  assert.deepEqual(renderBillingPublication(missing, "billing").metrics.paidCents,
    { state: "unknown", value: null, verifiedAt: null, reason: "incomplete" });
});

it("holds every metric after a failed run without advancing a matured cohort or leaking removed history", () => {
  const input = sample();
  const previous = calculateBillingPublication(input);
  const later = { ...input, asOf: asOf + 37 * hour };
  for (const failure of ["incomplete", "budget"] as const) {
    const ledger = { ...input.ledger, failure };
    const held = calculateBillingPublication({ ...later, ledger }, previous);
    const cells = renderBillingPublication(held, "billing").metrics;
    const before = renderBillingPublication(previous, "billing").metrics;
    for (const [key, cell] of Object.entries(cells)) {
      assert.deepEqual(cell, { ...before[key], state: "withheld", reason: failure });
    }
    assert.equal(billingRatio(held, "converted"), null);
    const cold = calculateBillingPublication({ ...later, ledger: { ...ledger, publication: {} } });
    for (const cell of Object.values(renderBillingPublication(cold, "billing").metrics)) {
      assert.deepEqual(cell, { state: "unknown", value: null, verifiedAt: null, reason: failure });
    }
    const deleted = calculateBillingPublication({
      ...later, ledger, members: members.filter(member => member.id !== "c"),
    }, previous);
    assert.equal(deleted.metrics.paidCents.point, null);
    assert.equal(deleted.metrics.converted.point, null);
  }
});

it("keeps same-day derived results on a mixed generation and removes disallowed historical values after deletion", () => {
  const input = sample();
  const before = calculateBillingPublication(input);
  const mixed = calculateBillingPublication({
    ...input, asOf: asOf + 1,
    ledger: { ...input.ledger, publication: { ...input.ledger.publication, payers: point(3, refundedAt) } },
  }, before);
  assert.deepEqual(renderBillingPublication(mixed, "billing").metrics.eligible, { ...ready(5), state: "withheld", reason: "incomplete" });
  assert.equal(billingRatio(mixed, "converted"), null);
  const deleted = calculateBillingPublication({
    ...input, members: members.filter(member => member.id !== "a"),
    ledger: { facts: [], publication: { paidCents: point(20900) }, holds: {}, unknownImpact: true },
  }, before);
  const metrics = renderBillingPublication(deleted, "billing").metrics;
  assert.equal(metrics.paidCents.state, "withheld");
  assert.equal(metrics.paidCents.value, 20900);
  assert.equal(metrics.payers.value, null);
  assert.equal(metrics.converted.value, null);
  assert.equal(deleted.contributions.has("a"), false);
});

it("retains safe prior results across a Korean day boundary but suppresses stale amounts after exclusion", () => {
  const input = sample();
  const before = calculateBillingPublication(input);
  const held = calculateBillingPublication({
    ...input, asOf: until, ledger: { ...input.ledger, publication: {}, holds: { payments: "budget" } },
  }, before);
  assert.deepEqual(renderBillingPublication(held, "billing").metrics.eligible,
    { ...ready(5), state: "withheld", reason: "budget" });
  assert.equal(held.metrics.paidCents.point?.value, BigInt(20900));
  const excluded = calculateBillingPublication({
    ...input, members: members.map(member => member.id === "c" ? { ...member, excluded: true } : member),
  }, before);
  assert.equal(excluded.metrics.paidCents.point, null);
  assert.equal(excluded.metrics.converted.point, null);
  assert.equal(excluded.contributions.has("c"), false);
  const unsafe = calculateBillingPublication({
    ...input, members: members.filter(member => member.id !== "c"),
    ledger: { ...input.ledger, facts: input.ledger.facts.filter(fact => fact.memberId !== "c"), unknownImpact: true },
  }, before);
  assert.equal(unsafe.metrics.paidCents.point, null);
  assert.equal(unsafe.metrics.refundedCents.point, null);
});

it("invalidates the previous and corrected KST refund days independently of payment dates", () => {
  const input = sample();
  const refund = {
    ...charge("c", "2026-12-27T14:59:59.999Z", 880), kind: "refund" as const, id: "refund",
  };
  const before = calculateBillingPublication({
    ...input, ledger: { ...input.ledger, facts: [...input.ledger.facts, refund] },
  });
  const next = calculateBillingPublication({
    ...input, ledger: { ...input.ledger, facts: [...input.ledger.facts, { ...refund, occurredAt: refund.occurredAt + 1 }] },
  }, before);
  assert.deepEqual(next.invalidatedDays, ["2026-12-27", "2026-12-28"]);
  assert.equal(next.metrics.converted.point?.value, BigInt(2));
});

const scope = { organizationId: "org", environment: "sandbox" as const, from, until };
type Index = ReturnType<typeof createBillingPublicationIndex>;
type Publication = ReturnType<typeof calculateBillingPublication>;

function compareSummary(actual: Index["initial"], full: Publication) {
  const { from, until, asOf, metrics, invalidatedDays } = full;
  assert.deepEqual(actual, { from, until, asOf, metrics, invalidatedDays });
  assert.deepEqual(renderBillingPublication(actual, "billing"), renderBillingPublication(full, "billing"));
  assert.deepEqual(renderBillingPublication(actual, "dashboard"), renderBillingPublication(full, "dashboard"));
  assert.equal(billingRatio(actual, "converted"), billingRatio(full, "converted"));
  assert.equal(billingRatio(actual, "retainedAccounts"), billingRatio(full, "retainedAccounts"));
}

it("visits only the eight ledger owners and one deadline with 100,000 unchanged free members", () => {
  const input = sample();
  const free = Array.from({ length: 100_000 }, (_, id) => ({
    id: "free-" + id, joinedAt: id < 50_000 ? from : asOf - hour,
  }));
  const snapshot = { ...input, ...scope, members: [...members, ...free], revision: 1 };
  const index = createBillingPublicationIndex(snapshot);
  const before = calculateBillingPublication(snapshot);
  compareSummary(index.initial, before);

  const update = { ...scope, asOf, ledger: input.ledger, revision: 1, changes: [] };
  const result = index.update(update);
  assert.equal(result.state, "published");
  assert.equal(result.visitedMembers, 8);
  assert.equal(result.visitedFreeMembers, 0);
  assert.equal(result.checkedDeadlines, 1);
  assert.equal(result.publication.metrics.eligible.point?.value, BigInt(50_005));
  assert.equal(result.publication.metrics.observing.point?.value, BigInt(50_003));
  compareSummary(result.publication, calculateBillingPublication(snapshot, before));

  const next = index.update({ ...update, asOf: asOf + 1 });
  assert.equal(next.state, "published");
  assert.equal(next.visitedMembers, 8);
  assert.equal(next.visitedFreeMembers, 0);
  compareSummary(next.publication, calculateBillingPublication({ ...snapshot, asOf: asOf + 1 }, before));
});

it("reschedules corrected joins, drops excluded and deleted deadlines, and activates future members exactly once", () => {
  const input = sample();
  const initial = [
    { id: "future", joinedAt: asOf + 1 }, { id: "deleted", joinedAt: asOf - 168 * hour + 1 },
    { id: "excluded", joinedAt: asOf - 168 * hour + 1 }, { id: "corrected", joinedAt: asOf - 168 * hour + 1 },
  ];
  const ledger = { ...input.ledger, facts: [] };
  const index = createBillingPublicationIndex({ ...scope, asOf, ledger, members: initial, revision: 3 });
  const corrected = { ...initial[3], joinedAt: initial[3].joinedAt + 1 };
  const joined = { id: "new", joinedAt: asOf - 168 * hour };
  const changes = [
    { id: "deleted", deleted: true as const }, { ...initial[2], excluded: true },
    corrected, joined,
  ];
  const current = [initial[0], corrected, joined];
  const next = { ...scope, asOf: asOf + 1, ledger, revision: 4, changes };
  const updated = index.update(next);
  assert.equal(updated.state, "published");
  assert.equal(updated.visitedFreeMembers, 5);
  assert.equal(updated.publication.metrics.eligible.point?.value, BigInt(1));
  assert.equal(updated.publication.metrics.observing.point?.value, BigInt(2));
  const full = calculateBillingPublication({ ...next, members: current });
  compareSummary(updated.publication, full);

  const matured = index.update({ ...next, asOf: asOf + 2, changes: [] });
  assert.equal(matured.state, "published");
  assert.equal(matured.visitedFreeMembers, 1);
  assert.equal(matured.publication.metrics.eligible.point?.value, BigInt(2));
  assert.equal(matured.publication.metrics.observing.point?.value, BigInt(1));
  compareSummary(matured.publication, calculateBillingPublication({ ...next, asOf: asOf + 2, members: current }, full));
});

it("applies ledger corrections and removals, contract expiry, and mixed-source holds without a membership change", () => {
  const input = sample();
  const index = createBillingPublicationIndex({ ...input, ...scope, revision: 5 });
  const before = calculateBillingPublication(input);
  const facts = input.ledger.facts.filter(fact => fact.id !== "e").map(fact => {
    if (fact.id === "a") return { ...fact, occurredAt: Date.parse("2026-12-21T03:00:00Z") };
    if (fact.id === "c") return { ...fact, occurredAt: Date.parse("2026-12-28T03:00:00Z") };
    return fact;
  });
  const next = { ...scope, asOf: asOf + 1, revision: 5, changes: [], ledger: { ...input.ledger, facts } };
  const corrected = index.update(next);
  assert.equal(corrected.state, "published");
  assert.deepEqual(corrected.publication.invalidatedDays,
    ["2026-12-10", "2026-12-20", "2026-12-21", "2026-12-27", "2026-12-28"]);
  assert.equal(corrected.publication.metrics.arrCents.point?.value, BigInt(60000));
  assert.equal(corrected.publication.metrics.converted.point?.value, BigInt(1));
  assert.equal(corrected.publication.metrics.retainedAccounts.point?.value, BigInt(0));
  const full = calculateBillingPublication({ ...next, members }, before);
  compareSummary(corrected.publication, full);

  const sourceTimes = { subscription: verifiedAt, payment: verifiedAt, order: null, dispute: verifiedAt, refund: refundedAt };
  const held = index.update({ ...next, sourceTimes });
  assert.equal(held.state, "published");
  assert.deepEqual(renderBillingPublication(held.publication, "billing").metrics.paidCents,
    { ...ready(20900), state: "withheld", reason: "incomplete" });
  compareSummary(held.publication, calculateBillingPublication({ ...next, members, sourceTimes }, full));
});

it("suppresses removed ownership and preserves only an authorized total after withdrawal", () => {
  const input = sample();
  const index = createBillingPublicationIndex({ ...input, ...scope, revision: 1 });
  const removed = { ...scope, asOf, revision: 2, changes: [{ id: "a", deleted: true as const }] };
  const ledger = { facts: [], publication: { paidCents: point(20900) }, holds: {}, unknownImpact: true };
  const result = index.update({ ...removed, ledger });
  assert.equal(result.state, "published");
  assert.equal(result.publication.metrics.paidCents.point?.value, BigInt(20900));
  assert.equal(result.publication.metrics.payers.point, null);
  assert.equal(result.publication.metrics.converted.point, null);
  const remaining = members.filter(member => member.id !== "a");
  const full = calculateBillingPublication({ ...removed, ledger, members: remaining }, calculateBillingPublication(input));
  compareSummary(result.publication, full);

  const orphan = { ...removed, changes: [], ledger: input.ledger };
  const replay = index.update(orphan);
  assert.equal(replay.state, "published");
  assert.equal(replay.publication.metrics.paidCents.point, null);
  assert.equal(replay.publication.metrics.payments.reason, "ownership");
  compareSummary(replay.publication, calculateBillingPublication({ ...orphan, members: remaining }, full));
});

it("keeps removed transactions withheld across repeated calculations until each movement is reverified", () => {
  const input = sample();
  const index = createBillingPublicationIndex({ ...input, ...scope, revision: 1 });
  const ledger = { ...input.ledger, facts: input.ledger.facts.filter(fact => fact.memberId !== "a") };
  const removed = { ...scope, asOf, ledger, revision: 2, changes: [{ id: "a", deleted: true as const }] };
  const remaining = members.filter(member => member.id !== "a");
  let previous = calculateBillingPublication(input);
  for (const update of [removed, { ...removed, changes: [] }]) {
    const result = index.update(update);
    assert.equal(result.state, "published");
    previous = calculateBillingPublication({ ...update, members: remaining }, previous);
    assert.deepEqual(previous.metrics.paidCents, { point: null, reason: "ownership" });
    assert.deepEqual(result.publication.metrics.paidCents, { point: null, reason: "ownership" });
    assert.equal(result.publication.metrics.arrCents.point, null);
    compareSummary(result.publication, previous);
  }

  const paidCents = { ...point(18700), generation: 3 };
  const verified = { ...removed, changes: [], ledger: { ...ledger, publication: { ...ledger.publication, paidCents } } };
  const result = index.update(verified);
  assert.equal(result.state, "published");
  assert.deepEqual(result.publication.metrics.paidCents, { point: paidCents, reason: null });
  assert.equal(result.publication.metrics.payers.point, null);
  compareSummary(result.publication, calculateBillingPublication({ ...verified, members: remaining }, previous));
});

it("blocks revision gaps, reversals, duplicate IDs and repeated changes until an authoritative rebuild", () => {
  const input = sample();
  const snapshot = { ...input, ...scope, revision: 7 };
  const update = { ...scope, asOf, ledger: input.ledger, revision: 8, changes: [{ id: "a", deleted: true as const }] };
  for (const invalid of [
    { ...update, revision: 9 }, { ...update, revision: 6 }, { ...update, revision: 7 },
    { ...update, changes: [] }, { ...update, changes: [...update.changes, ...update.changes] },
  ]) {
    const index = createBillingPublicationIndex(snapshot);
    assert.deepEqual(index.update(invalid), { state: "rebuild-required" });
    assert.deepEqual(index.update(update), { state: "rebuild-required" });
    assert.throws(() => index.rebuild({ ...snapshot, revision: 6 }), /stale billing snapshot/);
    const ledger = { ...input.ledger, facts: input.ledger.facts.filter(fact => fact.memberId !== "a") };
    const rebuilt = { ...snapshot, revision: 9, members: members.filter(member => member.id !== "a"), ledger };
    const result = index.rebuild(rebuilt);
    assert.equal(result.metrics.paidCents.point, null);
    compareSummary(result, calculateBillingPublication(rebuilt, calculateBillingPublication(input)));
    assert.equal(index.update({ ...update, ledger, revision: 9, changes: [] }).state, "published");
  }
});

it("rejects scope changes, backward clocks and invalid snapshots without consuming the next revision", () => {
  const input = sample();
  const snapshot = { ...scope, ...input, revision: 0 };
  const index = createBillingPublicationIndex(snapshot);
  const update = { ...scope, asOf, ledger: input.ledger, revision: 1, changes: [{ id: "new", joinedAt: asOf }] };
  for (const invalid of [
    { ...update, organizationId: "other" }, { ...update, environment: "production" as const },
    { ...update, from: from - 1 }, { ...update, until: until + 1 },
  ]) assert.throws(() => index.update(invalid), /billing scope changed/);
  assert.throws(() => index.update({ ...update, asOf: asOf - 1 }), /invalid billing time/);
  assert.throws(() => index.rebuild({ ...snapshot, members: [...members, members[0]] }), /invalid member snapshot/);
  const malformed = { ...input.ledger, facts: [{ ...input.ledger.facts[0], occurredAt: Number.MAX_SAFE_INTEGER }] };
  assert.throws(() => index.update({ ...update, ledger: malformed }), RangeError);

  const result = index.update(update);
  assert.equal(result.state, "published");
  assert.equal(result.publication.metrics.observing.point?.value, BigInt(4));
  compareSummary(result.publication, calculateBillingPublication({ ...input, members: [...members, ...update.changes] },
    calculateBillingPublication(input)));
});

const legacy = new TextEncoder().encode('{"version":1, "state":"empty","data":null}\n');
const request = {
  body, scope: "billing" as const, asOf, permissions: ["billing.metrics", "analytics.read"], session: "active" as const,
  legacy: () => legacy, version2: () => expected,
};

it("preserves legacy bytes, rejects unsupported versions and strict input errors, and keeps dashboard compare", async () => {
  const read = createBillingReader();
  const old = { from: body.from, until: body.until };
  assert.deepEqual(await read({ ...request, body: old }), { status: 200, cache: "no-store", data: legacy });
  for (const invalid of [
    { ...old, timezone: "UTC" }, { ...body, billingVersion: 1 }, { ...body, billingVersion: "2" },
    { ...body, until: "2027-01-01" }, { ...body, from: "2026-02-29" }, { ...body, from: body.until },
    { ...body, compare: "none" },
  ]) assert.deepEqual(await read({ ...request, body: invalid }), { status: 400 });
  const dashboard = { ...request, scope: "dashboard" as const, body: { ...body, compare: "previous" } };
  const version2 = () => renderBillingPublication(calculateBillingPublication(sample()), "dashboard");
  assert.deepEqual(await read({ ...dashboard, version2 }), { status: 200, cache: "no-store", data: version2() });
  assert.deepEqual(await read({ ...dashboard, body }), { status: 400 });
});

it("checks session and component permissions before reading and omits unauthorized dashboard billing", async () => {
  const read = createBillingReader();
  let calls = 0;
  const denied = { ...request, permissions: ["analytics.read"], version2: () => { calls++; return expected; } };
  assert.deepEqual(await read({ ...denied, session: "expired" }), { status: 401 });
  assert.deepEqual(await read(denied), { status: 403 });
  assert.deepEqual(await read({ ...denied, scope: "dashboard", body: { ...body, compare: "none" } }),
    { status: 200, cache: "no-store", data: {} });
  assert.equal(calls, 0);
});

it("rejects mixed periods, extra fields, unsupported states and incoherent derived values", async () => {
  const read = createBillingReader();
  const metrics = expected.metrics;
  for (const invalid of [
    { ...expected, from: "2026-12-21" }, { ...expected, version: 1 }, { ...expected, extra: 0 },
    { ...expected, metrics: { ...metrics, extra: ready(0) } },
    { ...expected, metrics: { ...metrics, converted: ready(6) } },
    { ...expected, metrics: { ...metrics, mrrCents: ready(7001) } },
    { ...expected, metrics: { ...metrics, payments: ready(0) } },
    { ...expected, metrics: { ...metrics, refunds: withheld(0) } },
    { ...expected, metrics: { ...metrics, payments: ready(20901) } },
    { ...expected, metrics: { ...metrics, refunds: withheld(881) } },
    { ...expected, metrics: { ...metrics, paidCents: { ...ready(0), verifiedAt: "2026-12-30T02:00:00Z" } } },
    { ...expected, metrics: { ...metrics, paidCents: { state: "unknown", value: null, verifiedAt: null, reason: null } } },
    { ...expected, metrics: { ...metrics, paidCents: { ...ready(0), value: Number.MAX_SAFE_INTEGER + 1 } } },
  ]) assert.deepEqual(await read({ ...request, version2: () => invalid }), { status: 502 });
});

it("discards cancelled and superseded responses even if they arrive after the latest read", async () => {
  const read = createBillingReader();
  const controller = new AbortController();
  const cancelled = read({ ...request, signal: controller.signal });
  controller.abort();
  assert.equal(await cancelled, null);
  const aborted = read({ ...request, version2: () => Promise.reject(new Error("cancelled")) });
  assert.deepEqual(await read(request), { status: 200, cache: "no-store", data: expected });
  assert.equal(await aborted, null);
  let resume!: (data: unknown) => void;
  const prior = read({ ...request, version2: () => new Promise(resolve => { resume = resolve; }) });
  assert.deepEqual(await read(request), { status: 200, cache: "no-store", data: expected });
  resume(expected);
  assert.equal(await prior, null);
});
