import assert from "node:assert/strict";
import { it } from "node:test";
import { billingRatio, renderBillingPublication } from "./billing-publication";
import {
  assessBillingPublication, canResumeLegacyBilling, compareSyntheticBillingPublication,
} from "./billing-publication-policy";

type Review = Parameters<typeof assessBillingPublication>[0];
type Candidate = NonNullable<Review["candidate"]>;
type Evidence = Candidate["sources"][number];
type Metric = keyof Candidate["points"];
const hour = 3_600_000;
const from = Date.parse("2026-12-19T15:00:00Z");
const until = Date.parse("2026-12-30T15:00:00Z");
const asOf = Date.parse("2026-12-30T03:00:00Z");
const scope = { organizationId: "example", environment: "sandbox" as const, from, until };
const run = { ...scope, generation: 2, asOf };
const values = {
  payments: 5, payers: 4, paidCents: 20900, paidTaxCents: 1900,
  refunds: 2, refundedCents: 880, refundedTaxCents: 80, mrrCents: 7000, arrCents: 84000,
  eligible: 5, converted: 2, observing: 3, startingAccounts: 2, retainedAccounts: 1,
};
const keys = Object.keys(values) as Metric[];
const refunds: Metric[] = ["refunds", "refundedCents", "refundedTaxCents"];
const groups = ["receipts", "refunds", "recurring", "conversion", "retention"] as const;
const verifiedAt = asOf - hour;
const previousAt = asOf - 40 * hour;
const unknown = { state: "unknown", value: null, verifiedAt: null, reason: "incomplete" };

function points(time = verifiedAt, refundTime = time) {
  return Object.fromEntries(keys.map(key => [key, {
    value: BigInt(values[key]), generation: run.generation, asOf,
    verifiedAt: refunds.includes(key) ? refundTime : time,
  }])) as Record<Metric, NonNullable<Candidate["points"][Metric]>>;
}

function history() {
  const prior = points(previousAt);
  for (const key of keys) {
    prior[key] = { ...prior[key], generation: 1, asOf: previousAt };
  }
  prior.paidCents = { ...prior.paidCents, value: BigInt(18700) };
  return { ...scope, reusable: groups, points: prior };
}

function candidate(): Candidate {
  const sources: Evidence["source"][] = ["subscription", "payment", "order", "dispute", "refund"];
  return {
    ...run, memberStatus: "verified", authority: "valid", holds: {}, points: points(),
    sources: sources.map(source => ({
      ...run, source, provider: "fixture", basis: "synthetic",
      verifiedAt: source === "order" ? verifiedAt : asOf,
      ranges: [{ from, until }], historyChecked: true, missing: 0, unexpected: 0,
      duplicates: 0, unresolvedLinks: 0, unexplainedStates: 0, unresolvedCurrencyOrReversal: 0,
      centsByCurrency: [0],
    })),
  };
}

function compare(next: Candidate, prior?: Review["history"]) {
  return renderBillingPublication(compareSyntheticBillingPublication({ ...run, candidate: next, history: prior }), "billing").metrics;
}

function changeSource(next: Candidate, source: Evidence["source"], changes: Partial<Evidence>) {
  return { ...next, sources: next.sources.map(item => item.source === source ? { ...item, ...changes } : item) };
}

it("rejects operational publication even with complete claims and injected approval flags", () => {
  for (const basis of ["synthetic", "snapshot", "independent", "sample"] as const) {
    const next = candidate();
    const sources = next.sources.map(source => ({ ...source, basis, trusted: true, complete: true }));
    const review = { ...run, approved: true, approvedProviders: ["fixture"], candidate: { ...next, sources } };
    const result = assessBillingPublication(review);
    const cells = renderBillingPublication(result, "billing").metrics;
    assert.deepEqual(cells, Object.fromEntries(keys.map(key => [key, unknown])));
    const retry = assessBillingPublication({ ...review, history: history() });
    assert.deepEqual(renderBillingPublication(retry, "billing").metrics.paidCents, {
      state: "withheld", reason: "incomplete", value: 18700, verifiedAt: new Date(previousAt).toISOString(),
    });
  }
});

it("limits synthetic success to sandbox and uses the oldest required source for each group", () => {
  const next = changeSource(candidate(), "refund", { verifiedAt: previousAt });
  const cells = compare({ ...next, points: points(verifiedAt, previousAt) });
  assert.deepEqual(cells, Object.fromEntries(keys.map(key => [key, {
    state: refunds.includes(key) ? "stale" : "ready", value: values[key],
    reason: refunds.includes(key) ? "expired" : null,
    verifiedAt: new Date(refunds.includes(key) ? previousAt : verifiedAt).toISOString(),
  }])));
  const production = { ...run, environment: "production" as const };
  const result = compareSyntheticBillingPublication({
    ...production, candidate: { ...candidate(), ...production, sources: next.sources.map(source => ({ ...source, ...production })) },
  });
  assert.deepEqual(renderBillingPublication(result, "billing").metrics.paidCents, unknown);
});

it("distinguishes a verified empty set from matching empty samples and identical omissions", () => {
  const empty = points();
  for (const key of keys) empty[key] = { ...empty[key], value: BigInt(0) };
  const next = { ...candidate(), points: empty };
  const result = compareSyntheticBillingPublication({ ...run, candidate: next });
  assert.deepEqual(renderBillingPublication(result, "billing").metrics.payments, {
    state: "ready", value: 0, reason: null, verifiedAt: new Date(verifiedAt).toISOString(),
  });
  assert.equal(billingRatio(result, "converted"), null);
  assert.deepEqual(compare(changeSource(next, "payment", { centsByCurrency: [] })).payments, unknown);
  assert.deepEqual(compare(changeSource(next, "payment", { basis: "sample" })).payments, unknown);
  for (const missing of [1, 2]) {
    const sameOmission = changeSource(next, "payment", { missing });
    assert.deepEqual(compare(sameOmission).paidCents, unknown);
  }
});

it("rejects a missing source, offsetting row differences, unexplained states and opposite currency deltas", () => {
  const next = candidate();
  const withoutOrder = next.sources.filter(source => source.source !== "order");
  assert.deepEqual(compare({ ...next, sources: withoutOrder }).payments, unknown);
  for (const changes of [
    { missing: 1, duplicates: 1 }, { unexpected: 1 }, { unresolvedLinks: 1 }, { unexplainedStates: 1 },
    { unresolvedCurrencyOrReversal: 1 }, { centsByCurrency: [1, -1] }, { centsByCurrency: [] }, { historyChecked: false },
  ]) {
    const result = compare(changeSource(next, "payment", changes), history());
    assert.deepEqual(result.paidCents, {
      state: "withheld", reason: "incomplete", value: 18700, verifiedAt: new Date(previousAt).toISOString(),
    });
  }
});

it("requires adjacent half-open ranges covering the full period at one common cutoff", () => {
  const middle = from + 24 * hour;
  const first = { from, until: middle };
  const second = { from: middle, until };
  const next = candidate();
  assert.equal(compare(changeSource(next, "payment", { ranges: [first, second] })).payments.state, "ready");
  for (const ranges of [
    [], [first], [second], [first, { ...second, from: middle + 1 }], [first, { ...second, from: middle - 1 }],
    [first, { ...second, until: until + 1 }], [{ from, until: from }, first, second],
  ]) {
    assert.deepEqual(compare(changeSource(next, "payment", { ranges })).payments, unknown);
  }
  assert.throws(() => assessBillingPublication({ ...run, from: from + 1 }), /invalid billing scope/);
});

it("accepts exactly 90 Korean days through the next local midnight and rejects later boundaries", () => {
  const day = 24 * hour;
  const query = { ...run, from: until - 90 * day };
  assert.equal(assessBillingPublication(query).from, query.from);
  assert.throws(() => assessBillingPublication({ ...query, from: query.from - day }), /invalid billing scope/);
  assert.throws(() => assessBillingPublication({ ...run, until: until + day }), /invalid billing scope/);
  assert.throws(() => assessBillingPublication({ ...run, asOf: from - 1 }), /invalid billing scope/);
  assert.equal(assessBillingPublication({ ...run, asOf: until }).until, until);
});

it("fails all fourteen groups on a mixed source scope, generation, cutoff or duplicate source", () => {
  const next = candidate();
  const expected = Object.fromEntries(keys.map(key => [key, unknown]));
  for (const changes of [
    { organizationId: "other" }, { environment: "production" as const }, { from: from - 24 * hour },
    { until: until + 24 * hour }, { generation: 1 }, { asOf: asOf - 1 },
  ]) {
    assert.deepEqual(compare(changeSource(next, "refund", changes)), expected);
    assert.deepEqual(compare({ ...next, ...changes }), expected);
  }
  assert.deepEqual(compare({ ...next, sources: [...next.sources, next.sources[0]] }), expected);
});

it("does not advance success on future, absent or inconsistent verification times", () => {
  const next = candidate();
  for (const time of [asOf + 1, NaN]) {
    assert.deepEqual(compare(changeSource(next, "order", { verifiedAt: time })).paidCents, unknown);
  }
  const result = compare({ ...next, points: points(asOf) }, history());
  assert.deepEqual(result.paidCents, {
    state: "withheld", reason: "incomplete", value: 18700, verifiedAt: new Date(previousAt).toISOString(),
  });
});

it("preserves a whole group on mixed values, generations or times and never fills a missing cell", () => {
  for (const change of [{ generation: 1 }, { asOf: asOf - 1 }, { verifiedAt: asOf }, { value: BigInt(-1) }]) {
    const next = candidate();
    const updated = { ...next.points, eligible: { ...next.points.eligible!, ...change } };
    const result = compare({ ...next, points: updated }, history());
    assert.equal(result.converted.state, "withheld");
    assert.equal(result.observing.verifiedAt, new Date(previousAt).toISOString());
    assert.equal(result.paidCents.state, "ready");
  }
  const next = candidate();
  delete next.points.mrrCents;
  assert.deepEqual(compare(next).arrCents, unknown);
  const prior = history();
  prior.points.eligible = { ...prior.points.eligible, generation: 2 };
  assert.deepEqual(compare({ ...next, holds: { conversion: "incomplete" } }, prior).converted, unknown);
});

it("blocks every dependent group when a receipt is missing or uses another generation", () => {
  const next = candidate();
  const missing = { ...next.points };
  delete missing.payments;
  const mixed = { ...next.points, payers: { ...next.points.payers!, generation: 1 } };
  for (const points of [missing, mixed]) {
    const result = compare({ ...next, points }, history());
    assert.deepEqual(keys.map(key => result[key].state), keys.map(() => "withheld"));
    assert.equal(result.paidCents.value, 18700);
    assert.equal(result.refundedCents.verifiedAt, new Date(previousAt).toISOString());
  }
});

it("retains newer verification times when a candidate would rewind receipts or refunds", () => {
  const older = previousAt - 1;
  const next = changeSource(candidate(), "order", { verifiedAt: older });
  const receipts = compare({ ...next, points: points(older) }, history());
  assert.deepEqual(keys.map(key => receipts[key].state), keys.map(() => "withheld"));
  assert.equal(receipts.paidCents.value, 18700);
  assert.equal(receipts.paidCents.verifiedAt, new Date(previousAt).toISOString());
  const refund = changeSource(candidate(), "refund", { verifiedAt: older });
  const result = compare({ ...refund, points: points(verifiedAt, older) }, history());
  assert.equal(result.paidCents.state, "ready");
  assert.equal(result.refunds.state, "withheld");
  assert.equal(result.refunds.verifiedAt, new Date(previousAt).toISOString());
});

it("limits a refund gap to three cells and leaves the dashboard conversion group usable", () => {
  const next = changeSource(candidate(), "refund", { basis: "sample" });
  const result = compareSyntheticBillingPublication({ ...run, candidate: next, history: history() });
  const cells = renderBillingPublication(result, "billing").metrics;
  for (const key of keys) assert.equal(cells[key].state, refunds.includes(key) ? "withheld" : "ready");
  assert.equal(cells.refundedCents.verifiedAt, new Date(previousAt).toISOString());
  assert.deepEqual(renderBillingPublication(result, "dashboard").metrics, {
    eligible: cells.eligible, converted: cells.converted, observing: cells.observing,
  });
  assert.equal(billingRatio(result, "converted"), 0.4);
});

it("propagates payment ownership failures and confines proven local issues to the affected group", () => {
  const next = candidate();
  const ownership = compare({ ...next, holds: { receipts: "ownership" } }, history());
  assert.deepEqual(keys.map(key => ownership[key].reason), keys.map(() => "ownership"));
  for (const [holds, affected] of [
    [{ recurring: "price" }, ["mrrCents", "arrCents"]],
    [{ conversion: "incomplete" }, ["eligible", "converted", "observing"]],
    [{ retention: "dispute" }, ["startingAccounts", "retainedAccounts"]],
    [{ refunds: "ownership" }, refunds],
  ] as const) {
    const result = compare({ ...next, holds }, history());
    assert.deepEqual(keys.filter(key => result[key].state === "withheld").sort(), [...affected].sort());
  }
});

it("blocks all groups on a failed run, unknown impact, lost authority or an incomplete member revision", () => {
  const next = candidate();
  for (const changes of [
    { failure: "budget" }, { failure: "incomplete" }, { failure: "dispute" },
    { memberStatus: "incomplete" }, { memberStatus: "ownership" }, { authority: "revoked" },
  ] as const) {
    const result = compare({ ...next, ...changes }, history());
    assert.deepEqual(keys.map(key => result[key].state), keys.map(() => "withheld"));
    assert.equal(result.paidCents.value, 18700);
    assert.equal(result.paidCents.verifiedAt, new Date(previousAt).toISOString());
  }
  assert.deepEqual(compare({ ...next, failure: "budget" }).payments, { ...unknown, reason: "budget" });
});

it("uses the last success on a missed run, expires after 36 hours and suppresses stale ratios", () => {
  const prior = history();
  const boundary = asOf - 36 * hour;
  for (const key of keys) prior.points[key] = { ...prior.points[key], verifiedAt: boundary, asOf: boundary };
  const exact = assessBillingPublication({ ...run, history: prior });
  assert.equal(renderBillingPublication(exact, "billing").metrics.payments.state, "ready");
  assert.equal(billingRatio(exact, "converted"), 0.4);
  const late = assessBillingPublication({ ...run, asOf: asOf + 1, history: prior });
  assert.deepEqual(renderBillingPublication(late, "billing").metrics.payments, {
    state: "stale", value: 5, verifiedAt: new Date(asOf - 36 * hour).toISOString(), reason: "expired",
  });
  assert.equal(billingRatio(late, "converted"), null);
  assert.deepEqual(renderBillingPublication(assessBillingPublication(run), "billing").metrics.payments, unknown);
});

it("excludes deleted, forbidden and out-of-scope history even on a failed publication", () => {
  const prior = history();
  const next = { ...candidate(), failure: "incomplete" as const };
  for (const changes of [
    { organizationId: "other" }, { environment: "production" as const }, { from: from - 24 * hour },
    { until: until + 24 * hour }, { reusable: [] },
  ]) {
    assert.deepEqual(compare(next, { ...prior, ...changes }).paidCents, unknown);
  }
  const retained = compare(next, { ...prior, reusable: ["receipts"] });
  assert.equal(retained.paidCents.value, 18700);
  assert.deepEqual(retained.refundedCents, unknown);
  assert.deepEqual(retained.eligible, unknown);
  prior.points.payments = { ...prior.points.payments, verifiedAt: asOf + 1 };
  assert.deepEqual(compare(next, prior).paidCents, unknown);
});

it("requires a verified legacy result for at most ten members with matching retained totals", () => {
  const prior = history();
  prior.points.paidCents = { ...prior.points.paidCents, value: BigInt(20900) };
  const review = { ...run, history: prior };
  const totals = Object.fromEntries(keys.map(key => [key, prior.points[key].value]));
  const legacy = { ...scope, memberCount: 10, verifiedAt, evidence: "verified" as const, totals };
  assert.equal(canResumeLegacyBilling(review, legacy), true);
  assert.equal(canResumeLegacyBilling(review, { ...legacy, memberCount: 11 }), false);
  assert.equal(canResumeLegacyBilling(review, { ...legacy, memberCount: 9, totals: { ...totals, paidCents: BigInt(18700) } }), false);
  assert.equal(canResumeLegacyBilling(review, { ...legacy, evidence: "incomplete" }), false);
  assert.equal(canResumeLegacyBilling(review, { ...legacy, evidence: "ineligible" }), false);
  assert.equal(canResumeLegacyBilling(review, { ...legacy, verifiedAt: asOf - 36 * hour }), true);
  assert.equal(canResumeLegacyBilling(review, { ...legacy, verifiedAt: asOf - 36 * hour - 1 }), false);
  assert.equal(canResumeLegacyBilling(review, { ...legacy, verifiedAt: asOf + 1 }), false);
  assert.equal(canResumeLegacyBilling({ ...review, history: { ...prior, reusable: [] } }, legacy), false);
  assert.equal(canResumeLegacyBilling(review, { ...legacy, organizationId: "other" }), false);
});
