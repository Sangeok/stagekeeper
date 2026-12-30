import type { renderBillingPublication } from "./billing-publication";

export const groups = {
  receipts: ["payments", "payers", "paidCents", "paidTaxCents"],
  refunds: ["refunds", "refundedCents", "refundedTaxCents"],
  recurring: ["mrrCents", "arrCents"],
  conversion: ["eligible", "converted", "observing"],
  retention: ["startingAccounts", "retainedAccounts"],
} as const;
const commonSources = ["subscription", "order", "payment", "dispute"] as const;
const approvedProviders: readonly string[] = Object.freeze([]);
const hour = 3_600_000;
const day = 24 * hour;
const kst = 9 * hour;

type Group = keyof typeof groups;
type Source = typeof commonSources[number] | "refund";
type Summary = Parameters<typeof renderBillingPublication>[0];
type Metric = keyof Summary["metrics"];
type Point = NonNullable<Summary["metrics"][Metric]["point"]>;
type Reason = NonNullable<Summary["metrics"][Metric]["reason"]>;
type Points = Partial<Record<Metric, Point>>;
type Period = { from: number; until: number };
type Scope = Period & { organizationId: string; environment: "sandbox" | "production" };
type Run = Scope & { asOf: number; generation: number };
type Evidence = Run & {
  source: Source;
  provider: string;
  basis: "sample" | "synthetic" | "snapshot" | "independent";
  verifiedAt: number;
  ranges: readonly Period[];
  historyChecked: boolean;
  missing: number;
  unexpected: number;
  duplicates: number;
  unresolvedLinks: number;
  unexplainedStates: number;
  unresolvedCurrencyOrReversal: number;
  centsByCurrency: readonly number[];
};
export type Candidate = Run & {
  sources: readonly Evidence[];
  memberStatus: "verified" | "ownership" | "incomplete";
  authority: "valid" | "revoked";
  failure?: Reason;
  holds: Partial<Record<Group, Reason>>;
  points: Points;
};
type ServerVerifiedHistory = Scope & { reusable: readonly Group[]; points: Points };
export type Review = Run & { candidate?: Candidate; history?: ServerVerifiedHistory };

function sameScope(left: Scope, right: Scope) {
  return left.organizationId === right.organizationId && left.environment === right.environment
    && left.from === right.from && left.until === right.until;
}

function sameRun(left: Run, right: Run) {
  return sameScope(left, right) && left.asOf === right.asOf && left.generation === right.generation;
}

function validRun(run: Run) {
  const midnight = (time: number) => Number.isSafeInteger(time) && (time + kst) % day === 0;
  const tomorrow = (Math.floor((run.asOf + kst) / day) + 1) * day - kst;
  return !!run.organizationId && ["production", "sandbox"].includes(run.environment)
    && midnight(run.from) && midnight(run.until) && run.from < run.until
    && run.until - run.from <= 90 * day && run.until <= tomorrow
    && Number.isSafeInteger(run.asOf) && Number.isSafeInteger(run.generation) && run.generation > 0;
}

function complete(evidence: Evidence) {
  if (!Number.isSafeInteger(evidence.verifiedAt) || evidence.verifiedAt > evidence.asOf
    || !evidence.historyChecked || evidence.missing !== 0 || evidence.unexpected !== 0
    || evidence.duplicates !== 0 || evidence.unresolvedLinks !== 0 || evidence.unexplainedStates !== 0
    || evidence.unresolvedCurrencyOrReversal !== 0 || !evidence.centsByCurrency.length
    || !evidence.centsByCurrency.every(delta => delta === 0)) {
    return false;
  }
  let end = evidence.from;
  for (const range of evidence.ranges) {
    if (range.from !== end || !Number.isSafeInteger(range.until) || range.until <= end) return false;
    end = range.until;
  }
  return end === evidence.until;
}

function coherent(points: Points, group: Group, asOf: number) {
  const first = points[groups[group][0]];
  if (!first || !Number.isSafeInteger(first.generation) || first.generation <= 0
    || !Number.isSafeInteger(first.asOf) || first.asOf > asOf
    || !Number.isSafeInteger(first.verifiedAt) || first.verifiedAt > first.asOf) return null;
  for (const key of groups[group]) {
    const point = points[key];
    if (!point || point.generation !== first.generation || point.asOf !== first.asOf
      || point.verifiedAt !== first.verifiedAt || point.value < 0 || point.value > BigInt(Number.MAX_SAFE_INTEGER)) {
      return null;
    }
  }
  return first;
}

function previous(review: Review, group: Group) {
  const { history } = review;
  if (!history || !sameScope(review, history) || !history.reusable.includes(group)) return null;
  const first = coherent(history.points, group, review.asOf);
  return first && first.generation <= review.generation ? { points: history.points, verifiedAt: first.verifiedAt } : null;
}

function groupFailure(review: Review, candidate: Candidate, group: Group, verifiedAt: number) {
  const first = coherent(candidate.points, group, review.asOf);
  const prior = previous(review, group);
  if (!first || first.asOf !== review.asOf || first.generation !== review.generation
    || first.verifiedAt !== verifiedAt || (prior && first.verifiedAt < prior.verifiedAt)) {
    return candidate.holds[group] ?? "incomplete";
  }
  return candidate.holds[group] ?? null;
}

function decide(review: Review, accepts: (evidence: Evidence) => boolean) {
  const { from, until, asOf, candidate } = review;
  const metrics = {} as Summary["metrics"];
  const times = new Map<Source, number>();
  let failure: Reason | null = null;
  if (!validRun(review)) throw new RangeError("invalid billing scope");
  if (candidate) {
    failure = candidate.failure ?? (candidate.memberStatus === "verified" ? null : candidate.memberStatus);
    if (!sameRun(review, candidate) || candidate.authority !== "valid"
      || candidate.sources.some(source => !sameRun(review, source))
      || new Set(candidate.sources.map(source => source.source)).size !== candidate.sources.length) {
      failure = "incomplete";
    }
    for (const source of candidate.sources) {
      if (accepts(source) && complete(source)) times.set(source.source, source.verifiedAt);
    }
  }
  const oldest = Math.min(...commonSources.map(source => times.get(source) ?? Infinity));
  if (candidate && !failure) {
    failure = commonSources.some(source => !times.has(source)) ? "incomplete"
      : groupFailure(review, candidate, "receipts", oldest);
  }
  for (const group of Object.keys(groups) as Group[]) {
    let reason = failure;
    if (candidate && !reason && group !== "receipts") {
      const refundTime = times.get("refund");
      const verifiedAt = group === "refunds" ? Math.min(oldest, refundTime ?? -Infinity) : oldest;
      reason = groupFailure(review, candidate, group, verifiedAt);
    }
    const points = !reason && candidate ? candidate.points : previous(review, group)?.points;
    for (const key of groups[group]) {
      metrics[key] = { point: points?.[key] ?? null, reason };
    }
  }
  return { from, until, asOf, metrics, invalidatedDays: [] };
}

export function assessBillingPublication(review: Review) {
  return decide(review, source => approvedProviders.includes(source.provider)
    && (source.basis === "snapshot" || source.basis === "independent"));
}

export function compareSyntheticBillingPublication(review: Review) {
  return decide(review, source => source.environment === "sandbox" && source.basis === "synthetic");
}

export function verifiedSyntheticHistory(run: Run, points: Points, sources: readonly Evidence[]): ServerVerifiedHistory {
  const reusable: Group[] = [];
  for (const group of Object.keys(groups) as Group[]) {
    const point = coherent(points, group, run.asOf);
    if (!point || point.generation >= run.generation) continue;
    const prior = { ...run, asOf: point.asOf, generation: point.generation };
    const evidence = sources.filter(source => source.generation === point.generation);
    if (evidence.some(source => !sameRun(prior, source) || source.basis !== "synthetic"
      || source.environment !== "sandbox" || !complete(source))) continue;
    const required: readonly Source[] = group === "refunds" ? [...commonSources, "refund"] : commonSources;
    const verified = required.map(name => evidence.find(source => source.source === name)?.verifiedAt ?? -Infinity);
    if (Math.min(...verified) === point.verifiedAt) reusable.push(group);
  }
  return { ...run, points, reusable };
}

type Legacy = Scope & {
  memberCount: number;
  evidence: "verified" | "incomplete" | "ineligible";
  verifiedAt: number;
  totals: Partial<Record<Metric, bigint>>;
};

export function canResumeLegacyBilling(review: Review, legacy: Legacy) {
  if (!validRun(review) || !sameScope(review, legacy) || legacy.evidence !== "verified"
    || !Number.isInteger(legacy.memberCount) || legacy.memberCount < 0 || legacy.memberCount > 10
    || !Number.isSafeInteger(legacy.verifiedAt) || legacy.verifiedAt > review.asOf
    || review.asOf - legacy.verifiedAt > 36 * hour) return false;
  return (Object.keys(groups) as Group[]).every(group => {
    const prior = previous(review, group);
    return prior && groups[group].every(key => prior.points[key]?.value === legacy.totals[key]);
  });
}
