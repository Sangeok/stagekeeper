import { isDeepStrictEqual } from "node:util";
import { MemberDeadlines } from "./billing-publication-index";

const hour = 3_600_000;
const observationWindow = 168 * hour;
const day = 24 * hour;
const kst = 9 * hour;
export const billingKeys = [
  "paidCents", "refundedCents", "paidTaxCents", "refundedTaxCents", "payments", "refunds", "payers",
  "mrrCents", "arrCents", "eligible", "converted", "observing", "startingAccounts", "retainedAccounts",
] as const;
const dashboardKeys = ["eligible", "converted", "observing"] as const;
const movementKeys = ["paidCents", "paidTaxCents", "payments", "payers", "refundedCents", "refundedTaxCents", "refunds"] as const;
export const reasons = ["dispute", "ownership", "price", "incomplete", "budget"] as const;
type Reason = typeof reasons[number];
type Metric = typeof billingKeys[number];
type Movement = typeof movementKeys[number];
type Screen = "billing" | "dashboard";
type Point = Readonly<{ value: bigint; asOf: number; verifiedAt: number; generation: number }>;
type MetricValue = { point: Point | null; reason: Reason | null };
type Fact = Readonly<{
  id: string;
  kind: "payment" | "refund" | "subscription";
  memberId: string;
  occurredAt: number;
  amountCents: bigint;
  taxCents: bigint;
  subscriptionId?: string;
  effectiveFrom?: number;
  effectiveUntil?: number;
  interval?: "month" | "year";
  status: string;
}>;
type Member = Readonly<{ id: string; joinedAt: number; excluded?: boolean }>;
type Period = { from: number; until: number; asOf: number };
type LedgerInput = Period & {
  ledger: {
    facts: readonly Fact[];
    publication: Partial<Record<Movement, Point>>;
    holds: Partial<Record<Metric, Reason>>;
    unknownImpact: boolean;
    failure?: "incomplete" | "budget";
  };
  sourceTimes?: Record<"subscription" | "order" | "payment" | "refund" | "dispute", number | null>;
};
export type BillingPublicationInput = LedgerInput & { members: readonly Member[] };
type Input = BillingPublicationInput;

function localDay(time: number) {
  return new Date(time + kst).toISOString().slice(0, 10);
}

function contribution(member: Member, facts: readonly Fact[], period: Period) {
  const { from, until, asOf } = period;
  const payments = facts.filter(f => f.kind === "payment" && f.status === "succeeded"
    && f.amountCents > 0 && f.occurredAt <= asOf && f.occurredAt >= member.joinedAt);
  const firstPaid = Math.min(...payments.map(f => f.occurredAt));
  const joined = member.joinedAt >= from && member.joinedAt < until;
  const maturity = member.joinedAt + observationWindow;
  const eligible = joined && maturity <= asOf;
  let starting = false;
  let ending = false;
  let arrCents = BigInt(0);
  for (const contract of facts) {
    if (contract.kind !== "subscription" || contract.effectiveFrom === undefined) continue;
    const paid = payments.filter(f => f.subscriptionId === contract.id);
    const paidAt = Math.min(...paid.map(f => f.occurredAt));
    const start = contract.effectiveFrom;
    const end = contract.effectiveUntil ?? Infinity;
    if (start < from && end >= from && paidAt < from) starting = true;
    if (until <= asOf && start < until && end >= until && paidAt < until) ending = true;
    if (start <= asOf && end > asOf && paidAt <= asOf && ["active", "past_due", "paused"].includes(contract.status)) {
      arrCents += contract.amountCents * BigInt(contract.interval === "month" ? 12 : 1);
      if (until > asOf) ending = true;
    }
  }
  return {
    member, facts, eligible, observing: joined && !eligible, converted: eligible && firstPaid < maturity,
    starting, retained: starting && ending, arrCents,
  };
}

type Contribution = ReturnType<typeof contribution>;
type Summary = Period & {
  metrics: Record<Metric, MetricValue>;
  invalidatedDays: readonly string[];
};
type Publication = Summary & {
  contributions: ReadonlyMap<string, Contribution>;
  removedGenerations?: Partial<Record<Movement, number>>;
};

function crossed(entry: Contribution, previous: number, asOf: number) {
  const crossedAt = (time: number) => time > previous && time <= asOf;
  return crossedAt(entry.member.joinedAt + observationWindow) || entry.facts.some(fact =>
    crossedAt(fact.occurredAt) || crossedAt(fact.effectiveFrom ?? Infinity) || crossedAt(fact.effectiveUntil ?? Infinity));
}

function affectedDays(before: readonly Fact[], after: readonly Fact[], days: Set<string>) {
  const events = (facts: readonly Fact[]) => new Map(facts.filter(f => f.kind !== "subscription")
    .map(f => [JSON.stringify([f.kind, f.id]), f]));
  const old = events(before);
  const current = events(after);
  for (const key of new Set([...old.keys(), ...current.keys()])) {
    const prior = old.get(key);
    const next = current.get(key);
    if (isDeepStrictEqual(prior, next)) continue;
    if (prior) days.add(localDay(prior.occurredAt));
    if (next) days.add(localDay(next.occurredAt));
  }
}

function coverage(input: LedgerInput, metric: Movement, point: Point | undefined): Point | null {
  if (!point || point.verifiedAt > input.asOf || point.asOf > input.asOf || point.value < 0
    || point.value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  if (!input.sourceTimes) return point;
  const { subscription, order, payment, dispute, refund } = input.sourceTimes;
  const times = [subscription, order, payment, dispute];
  if (metric === "refunds" || metric === "refundedCents" || metric === "refundedTaxCents") times.push(refund);
  if (times.some(time => time === null || !Number.isSafeInteger(time) || time > input.asOf)) return null;
  return { ...point, verifiedAt: Math.min(point.verifiedAt, ...(times as number[])) };
}

function memberContribution(
  member: Member, facts: readonly Fact[], input: Period, previous: Publication | undefined, days: Set<string>,
) {
  const old = previous?.contributions.get(member.id);
  if (old && isDeepStrictEqual(old.member, member) && isDeepStrictEqual(old.facts, facts)
    && !crossed(old, previous!.asOf, input.asOf)) return old;
  affectedDays(old?.facts ?? [], facts, days);
  return contribution({ ...member }, facts, input);
}

function emptyTotals() {
  return {
    eligible: BigInt(0), converted: BigInt(0), observing: BigInt(0),
    startingAccounts: BigInt(0), retainedAccounts: BigInt(0), arrCents: BigInt(0),
  };
}

type Totals = ReturnType<typeof emptyTotals>;

function adjust(totals: Totals, entry: Contribution, direction: bigint) {
  if (entry.eligible) totals.eligible += direction;
  if (entry.converted) totals.converted += direction;
  if (entry.observing) totals.observing += direction;
  if (entry.starting) totals.startingAccounts += direction;
  if (entry.retained) totals.retainedAccounts += direction;
  totals.arrCents += entry.arrCents * direction;
}

function summarize(
  input: LedgerInput, prior: Publication | undefined, current: ReadonlyMap<string, Contribution>,
  totals: Totals, removed: readonly Contribution[], days: Set<string>,
) {
  const { from, until, asOf, ledger } = input;
  const removedMovements = removed.some(entry => entry.facts.some(fact => fact.kind !== "subscription"));
  const missingOwner = ledger.facts.some(fact => fact.kind !== "subscription" && !current.has(fact.memberId));
  const retainedTotal = ledger.unknownImpact && !!ledger.publication.paidCents && Object.keys(ledger.publication).length === 1;
  const metrics = {} as Record<Metric, MetricValue>;
  const removedGenerations = { ...prior?.removedGenerations };
  const previousPoint = (metric: Metric) => prior && !removed.length && !missingOwner ? prior.metrics[metric].point : null;
  for (const metric of movementKeys) {
    const candidate = coverage(input, metric, ledger.publication[metric]);
    const old = prior?.metrics[metric].point;
    if (removedMovements) {
      const generation = old?.generation ?? ledger.publication[metric]?.generation ?? 0;
      removedGenerations[metric] = Math.max(removedGenerations[metric] ?? 0, generation);
    }
    const removedAt = removedGenerations[metric];
    const unverifiedRemoval = !retainedTotal && removedAt !== undefined
      && (candidate?.generation ?? old?.generation ?? 0) <= removedAt;
    const point = missingOwner || unverifiedRemoval ? null : candidate;
    const reason = ledger.unknownImpact || missingOwner || unverifiedRemoval ? "ownership"
      : ledger.failure ?? ledger.holds[metric] ?? (point ? null : "incomplete");
    metrics[metric] = { point: point ?? (ledger.unknownImpact || unverifiedRemoval ? null : previousPoint(metric)), reason };
  }
  const payments = metrics.payments;
  const incomplete = ledger.unknownImpact || !payments.point || !!payments.reason
    || ["paidCents", "payers", "paidTaxCents"].some(key => {
      const point = metrics[key as Movement].point;
      return !point || point.generation !== payments.point?.generation || point.asOf !== payments.point.asOf;
    });
  const safeHistory = !ledger.unknownImpact || movementKeys.every(metric => ledger.publication[metric]);
  function derive(values: Partial<Record<Metric, bigint>>) {
    const keys = Object.keys(values) as Metric[];
    const reason = ledger.unknownImpact || missingOwner ? "ownership" : ledger.failure ?? keys.map(key => ledger.holds[key]).find(Boolean)
      ?? payments.reason ?? (incomplete || keys.some(key => values[key]! > BigInt(Number.MAX_SAFE_INTEGER)) ? "incomplete" : null);
    for (const key of keys) {
      const point = reason || !payments.point ? (safeHistory ? previousPoint(key) : null)
        : { ...payments.point, value: values[key]!, asOf };
      metrics[key] = { point, reason };
    }
  }
  const { eligible, converted, observing, startingAccounts, retainedAccounts, arrCents } = totals;
  derive({ eligible, converted, observing });
  derive({ startingAccounts, retainedAccounts });
  derive({ arrCents, mrrCents: (arrCents + BigInt(6)) / BigInt(12) });
  const summary: Summary = { from, until, asOf, metrics, invalidatedDays: [...days].sort() };
  return { summary, removedGenerations };
}

function calculateSnapshot(input: Input, prior?: Publication) {
  const current = new Map<string, Contribution>();
  const days = new Set<string>();
  const byMember = Map.groupBy(input.ledger.facts, fact => fact.memberId);
  for (const member of input.members) {
    if (member.excluded || member.joinedAt > input.asOf) continue;
    current.set(member.id, memberContribution(member, byMember.get(member.id) ?? [], input, prior, days));
  }
  const removed = prior ? [...prior.contributions.values()].filter(entry => !current.has(entry.member.id)) : [];
  const totals = emptyTotals();
  for (const entry of current.values()) adjust(totals, entry, BigInt(1));
  const result = summarize(input, prior, current, totals, removed, days);
  return { ...result, contributions: current, totals };
}

export function calculateBillingPublication(input: Input, previous?: Publication): Publication {
  const prior = previous && previous.from === input.from && previous.until === input.until
    && previous.asOf <= input.asOf ? previous : undefined;
  const { summary, contributions, removedGenerations } = calculateSnapshot(input, prior);
  return { ...summary, contributions, removedGenerations };
}

type IndexedInput = LedgerInput & {
  organizationId: string;
  environment: "sandbox" | "production";
  revision: number;
};
type Snapshot = IndexedInput & { members: readonly Member[] };
type MemberChange = Member | { id: string; deleted: true };
type Update = IndexedInput & { changes: readonly MemberChange[] };

function deadline(member: Member, { from, until, asOf }: Period) {
  if (member.joinedAt > asOf) return member.joinedAt;
  const maturity = member.joinedAt + observationWindow;
  if (member.joinedAt >= from && member.joinedAt < until && maturity > asOf) return maturity;
}

function validMember(member: Member) {
  return typeof member.id === "string" && !!member.id && Number.isSafeInteger(member.joinedAt)
    && (member.excluded === undefined || typeof member.excluded === "boolean");
}

function copyLedger(input: LedgerInput): LedgerInput {
  const { from, until, asOf, ledger, sourceTimes } = input;
  return { from, until, asOf, sourceTimes, ledger: { ...ledger, facts: ledger.facts.map(fact => ({ ...fact })) } };
}

function initialize(input: Snapshot, previous?: Publication) {
  const deadlines = new MemberDeadlines();
  const future = new Map<string, Member>();
  const ids = new Set<string>();
  for (const member of input.members) {
    if (!validMember(member) || ids.has(member.id)) throw new RangeError("invalid member snapshot");
    ids.add(member.id);
    if (member.excluded) continue;
    if (member.joinedAt > input.asOf) future.set(member.id, { ...member });
    deadlines.set(member.id, deadline(member, input));
  }
  const { members } = input;
  const { summary, contributions, totals, removedGenerations } =
    calculateSnapshot({ ...copyLedger(input), members }, previous);
  const owners = new Set<string>();
  for (const [id, entry] of contributions) if (entry.facts.length) owners.add(id);
  return {
    revision: input.revision, deadlines, future, totals, owners,
    previous: { ...structuredClone(summary), contributions, removedGenerations },
  };
}

function readChanges(changes: readonly MemberChange[]) {
  const members = new Map<string, Member | undefined>();
  for (const change of changes) {
    if (!change || typeof change.id !== "string" || !change.id || members.has(change.id)) return null;
    if ("deleted" in change) {
      if (change.deleted !== true) return null;
      members.set(change.id, undefined);
    } else {
      if (!validMember(change)) return null;
      members.set(change.id, change.excluded ? undefined : { ...change });
    }
  }
  return members;
}

type Index = ReturnType<typeof initialize>;

function refresh(index: Index, input: Update, changes: ReadonlyMap<string, Member | undefined>) {
  const { previous, future, deadlines } = index;
  const snapshot = copyLedger(input);
  const byMember = Map.groupBy(snapshot.ledger.facts, fact => fact.memberId);
  const due = deadlines.due(input.asOf);
  const ids = new Set(index.owners);
  for (const id of byMember.keys()) ids.add(id);
  for (const id of changes.keys()) ids.add(id);
  for (const id of due.ids) ids.add(id);

  const current = new Map<string, Contribution>();
  const owners = new Set<string>();
  const pending = new Map<string, Member>();
  const removed: Contribution[] = [];
  const totals = { ...index.totals };
  const days = new Set<string>();
  let visitedMembers = 0;
  let visitedFreeMembers = 0;
  for (const id of ids) {
    const old = previous.contributions.get(id);
    const member = changes.has(id) ? changes.get(id) : old?.member ?? future.get(id);
    const facts = byMember.get(id) ?? [];
    visitedMembers++;
    if (!facts.length && !old?.facts.length) visitedFreeMembers++;
    const next = member && member.joinedAt <= input.asOf
      ? memberContribution(member, facts, input, previous, days) : undefined;
    if (next) {
      current.set(id, next);
      if (facts.length) owners.add(id);
    }
    else if (member) pending.set(id, member);
    if (old === next) continue;
    if (old) adjust(totals, old, BigInt(-1));
    if (next) adjust(totals, next, BigInt(1));
    else if (old) removed.push(old);
  }

  const { summary: publication, removedGenerations } = summarize(snapshot, previous, current, totals, removed, days);
  const contributions = previous.contributions;
  const nextPrevious = { ...structuredClone(publication), contributions, removedGenerations };
  for (const id of ids) {
    const next = current.get(id);
    const waiting = pending.get(id);
    const member = next?.member ?? waiting;
    if (next) contributions.set(id, next);
    else contributions.delete(id);
    if (waiting) future.set(id, waiting);
    else future.delete(id);
    deadlines.set(id, member && deadline(member, input));
  }
  index.previous = nextPrevious;
  index.totals = totals;
  index.owners = owners;
  index.revision = input.revision;
  return { state: "published" as const, publication, visitedMembers, visitedFreeMembers, checkedDeadlines: due.checked };
}

function validRevision(revision: number) {
  return Number.isSafeInteger(revision) && revision >= 0;
}

export function createBillingPublicationIndex(snapshot: Snapshot) {
  const { organizationId, environment, from, until } = snapshot;
  if (!organizationId || !["sandbox", "production"].includes(environment)
    || !Number.isSafeInteger(from) || !Number.isSafeInteger(until) || from >= until
    || !Number.isSafeInteger(snapshot.asOf) || !validRevision(snapshot.revision)) {
    throw new RangeError("invalid billing snapshot");
  }
  let index = initialize(snapshot);
  let rebuildAt: number | undefined;

  function checkScope(input: IndexedInput) {
    if (input.organizationId !== organizationId || input.environment !== environment
      || input.from !== from || input.until !== until) throw new RangeError("billing scope changed");
    if (!Number.isSafeInteger(input.asOf) || input.asOf < index.previous.asOf) throw new RangeError("invalid billing time");
  }

  function update(input: Update) {
    checkScope(input);
    const changes = Array.isArray(input.changes) ? readChanges(input.changes) : null;
    if (rebuildAt !== undefined || !validRevision(input.revision) || !changes
      || input.revision !== index.revision + Number(changes.size > 0)) {
      rebuildAt = Math.max(rebuildAt ?? index.revision, validRevision(input.revision) ? input.revision : index.revision);
      return { state: "rebuild-required" as const };
    }
    return refresh(index, input, changes);
  }

  function rebuild(input: Snapshot) {
    checkScope(input);
    if (!validRevision(input.revision) || input.revision < (rebuildAt ?? index.revision)) {
      throw new RangeError("stale billing snapshot");
    }
    index = initialize(input, index.previous);
    rebuildAt = undefined;
    return currentSummary();
  }

  function currentSummary() {
    const { from, until, asOf, metrics, invalidatedDays } = index.previous;
    return structuredClone({ from, until, asOf, metrics, invalidatedDays });
  }

  return { initial: currentSummary(), update, rebuild };
}

export function billingRatio(publication: Summary, numerator: "converted" | "retainedAccounts") {
  const denominator = numerator === "converted" ? "eligible" : "startingAccounts";
  const a = publication.metrics[numerator];
  const b = publication.metrics[denominator];
  if (a.reason || b.reason || !a.point || !b.point || b.point.value === BigInt(0)
    || publication.asOf - a.point.verifiedAt > 36 * hour
    || a.point.generation !== b.point.generation || a.point.verifiedAt !== b.point.verifiedAt) return null;
  return Number(a.point.value) / Number(b.point.value);
}

function renderMetric({ point, reason }: MetricValue, asOf: number) {
  if (!point) return { state: "unknown", value: null, verifiedAt: null, reason: reason ?? "incomplete" };
  const value = Number(point.value);
  const verifiedAt = new Date(point.verifiedAt).toISOString();
  if (reason) return { state: "withheld", value, verifiedAt, reason };
  if (asOf - point.verifiedAt > 36 * hour) return { state: "stale", value, verifiedAt, reason: "expired" };
  return { state: "ready", value, verifiedAt, reason: null };
}

export function renderBillingPublication(publication: Summary, screen: Screen) {
  const keys = screen === "dashboard" ? dashboardKeys : billingKeys;
  return {
    version: 2, timezone: "Asia/Seoul", from: localDay(publication.from), until: localDay(publication.until),
    asOf: new Date(publication.asOf).toISOString(),
    metrics: Object.fromEntries(keys.map(key => [key, renderMetric(publication.metrics[key], publication.asOf)])),
  };
}

function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || value.startsWith("0000")) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function validBillingPublicationRequest(body: unknown, scope: Screen, asOf: number) {
  const keys = scope === "dashboard" ? ["from", "until", "compare"] : ["from", "until"];
  if (body && typeof body === "object" && Object.hasOwn(body, "billingVersion")) keys.push("billingVersion");
  if (!exactKeys(body, keys) || !validDay(body.from) || !validDay(body.until)
    || (keys.includes("billingVersion") && body.billingVersion !== 2)
    || (scope === "dashboard" && (typeof body.compare !== "string" || !["previous", "month", "none"].includes(body.compare)))) return null;
  const start = Date.parse(body.from);
  const end = Date.parse(body.until);
  if (end <= start || end - start > 90 * day || end > Date.parse(localDay(asOf)) + day) return null;
  return { from: body.from, until: body.until, version: body.billingVersion };
}

function validMetric(value: unknown, asOf: number) {
  if (!exactKeys(value, ["state", "value", "verifiedAt", "reason"])) return false;
  const reason = reasons.includes(value.reason as Reason);
  if (value.state === "unknown") return reason && value.value === null && value.verifiedAt === null;
  if (!Number.isSafeInteger(value.value) || Number(value.value) < 0 || typeof value.verifiedAt !== "string") return false;
  const time = Date.parse(value.verifiedAt);
  if (!Number.isFinite(time) || time > asOf || new Date(time).toISOString() !== value.verifiedAt) return false;
  if (value.state === "withheld") return reason;
  if (asOf - time > 36 * hour) return value.state === "stale" && value.reason === "expired";
  return value.state === "ready" && value.reason === null;
}

function validResponse(value: unknown, scope: Screen, from: string, until: string, asOf: number) {
  if (!exactKeys(value, ["version", "timezone", "from", "until", "asOf", "metrics"])
    || value.version !== 2 || value.timezone !== "Asia/Seoul" || value.from !== from || value.until !== until
    || value.asOf !== new Date(asOf).toISOString()) return false;
  const keys = scope === "dashboard" ? dashboardKeys : billingKeys;
  const metrics = value.metrics;
  if (!exactKeys(metrics, keys) || !keys.every(key => validMetric(metrics[key], asOf))) return false;
  const cells = metrics as Record<Metric, ReturnType<typeof renderMetric>>;
  const aligned = (left: Metric, right: Metric) => cells[left].verifiedAt === cells[right].verifiedAt
    && cells[left].state === cells[right].state && cells[left].reason === cells[right].reason;
  const bounded = (left: Metric, right: Metric) => !aligned(left, right) || Number(cells[left].value) <= Number(cells[right].value);
  const sameSign = (left: Metric, right: Metric) => !aligned(left, right)
    || (Number(cells[left].value) > 0) === (Number(cells[right].value) > 0);
  if (!aligned("eligible", "converted") || !aligned("eligible", "observing") || !bounded("converted", "eligible")) return false;
  if (scope === "dashboard") return true;
  return aligned("startingAccounts", "retainedAccounts") && bounded("retainedAccounts", "startingAccounts")
    && aligned("mrrCents", "arrCents") && Number(cells.mrrCents.value) === Math.round(Number(cells.arrCents.value) / 12)
    && bounded("payers", "payments") && bounded("payments", "paidCents") && bounded("refunds", "refundedCents")
    && bounded("paidTaxCents", "paidCents") && bounded("refundedTaxCents", "refundedCents")
    && sameSign("payments", "payers") && sameSign("payments", "paidCents") && sameSign("refunds", "refundedCents");
}

type Request = {
  scope: Screen;
  body: unknown;
  asOf: number;
  permissions: readonly string[];
  session: "active" | "expired";
  legacy: () => Uint8Array;
  version2: () => unknown | Promise<unknown>;
  signal?: AbortSignal;
};

export function createBillingReader() {
  let generation = 0;
  return async function read(request: Request) {
    const { scope, asOf, permissions, session, body, signal } = request;
    const current = ++generation;
    if (signal?.aborted) return null;
    if (session !== "active") return { status: 401 };
    if (scope === "dashboard" && !permissions.includes("analytics.read")) return { status: 403 };
    if (scope === "billing" && !permissions.includes("billing.metrics")) return { status: 403 };
    const period = validBillingPublicationRequest(body, scope, asOf);
    if (!period) return { status: 400 };
    if (!permissions.includes("billing.metrics")) return { status: 200, cache: "no-store", data: {} };
    if (period.version === undefined) return { status: 200, cache: "no-store", data: request.legacy() };
    let data: unknown;
    try {
      data = await request.version2();
    } catch {
      if (current !== generation || signal?.aborted) return null;
      return { status: 502 };
    }
    if (current !== generation || signal?.aborted) return null;
    if (!validResponse(data, scope, period.from, period.until, asOf)) return { status: 502 };
    return { status: 200, cache: "no-store", data };
  };
}
