import { Prisma, type BillingShadowPublication, type BillingShadowSource } from "@/generated/prisma/client";
import {
  billingKeys, calculateBillingPublication, reasons, type BillingPublicationInput,
} from "./billing-publication";
import {
  compareSyntheticBillingPublication, groups, verifiedSyntheticHistory, type Candidate, type Review,
} from "./billing-publication-policy";
import { allowFixedSyntheticMetricsIn, excludedMetricsGitHubIds, metricsContext } from "./metrics-access";

const target = { organizationId: "stagekeeper-synthetic", environment: "sandbox" } as const;
const sourceNames = ["subscription", "order", "payment", "refund", "dispute"] as const;
type Source = typeof sourceNames[number];
type Evidence = Candidate["sources"][number];
type Metric = keyof Candidate["points"];
type Group = keyof typeof groups;
type Reason = NonNullable<BillingPublicationInput["ledger"]["holds"][Metric]>;
type Period = Pick<Review, "from" | "until" | "asOf">;
type Member = { id: string; joinedAt: number };
type DB = Prisma.TransactionClient;
type Snapshot = Prisma.BillingShadowScopeGetPayload<{
  include: { sources: true; publications: true };
}>;

function scopeKey({ from, until }: Period) {
  return { ...target, periodFrom: BigInt(from), periodUntil: BigInt(until) };
}

function readScope(tx: DB, period: Period) {
  return tx.billingShadowScope.findUnique({
    where: { organizationId_environment_periodFrom_periodUntil: scopeKey(period) },
    include: { sources: true, publications: true },
  });
}

async function membersMatch(tx: DB, period: Period, roster: readonly Member[] | bigint) {
  const exclusions = excludedMetricsGitHubIds(process.env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS);
  const range = {
    from: new Date(period.from + 32_400_000).toISOString().slice(0, 10),
    until: new Date(period.until + 32_400_000).toISOString().slice(0, 10),
    asOf: new Date(period.asOf),
  };
  const expected = typeof roster === "bigint"
    ? Prisma.sql`SELECT member_id AS id, joined_at FROM billing_shadow_member WHERE scope_id = ${roster}`
    : Prisma.sql`SELECT id, "joinedAt" AS joined_at FROM jsonb_to_recordset(${JSON.stringify(roster)}::jsonb)
                 AS member(id text, "joinedAt" bigint)`;
  const [check] = await tx.$queryRaw<{ matches: boolean }[]>`
    WITH ${metricsContext(range, exclusions)}, expected AS (${expected}), actual AS (
      SELECT id, (EXTRACT(EPOCH FROM "createdAt") * 1000)::bigint AS joined_at
      FROM eligible_accounts WHERE "createdAt" <= ${range.asOf}
    )
    SELECT NOT EXISTS (
      (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
      UNION ALL
      (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected)
    ) AS matches
  `;
  return check?.matches === true;
}

function evidence(run: Review, source: BillingShadowSource): Evidence {
  return {
    ...run, source: source.source as Source, provider: source.provider,
    basis: source.basis as Evidence["basis"], generation: Number(source.generation),
    asOf: Number(source.asOf), verifiedAt: Number(source.verifiedAt),
    ranges: [{ from: run.from, until: run.until }], historyChecked: source.historyChecked,
    missing: Number(source.missing), unexpected: Number(source.unexpected), duplicates: Number(source.duplicates),
    unresolvedLinks: Number(source.unresolvedLinks), unexplainedStates: Number(source.unexplainedStates),
    unresolvedCurrencyOrReversal: Number(source.unresolvedCurrencyOrReversal), centsByCurrency: [Number(source.usdDelta)],
  };
}

function point(row: BillingShadowPublication) {
  if (row.value === null || row.verifiedAt === null || row.generation === null || row.asOf === null) return undefined;
  return { value: row.value, verifiedAt: Number(row.verifiedAt), generation: Number(row.generation), asOf: Number(row.asOf) };
}

function reviewSnapshot(period: Period, snapshot: Snapshot) {
  const run = { ...target, ...period, generation: Number(snapshot.generation), asOf: Number(snapshot.asOf) };
  if (run.asOf > period.asOf || snapshot.publications.length !== billingKeys.length
    || snapshot.sources.some(row => row.provider !== "fixture" || row.basis !== "synthetic"
      || !sourceNames.includes(row.source as Source) || row.generation > snapshot.generation)) return null;
  const sources = snapshot.sources.map(source => evidence(run, source));
  const points: Candidate["points"] = {};
  const holds: Candidate["holds"] = {};
  const rows = new Map(snapshot.publications.map(row => [row.metric, row]));
  for (const group of Object.keys(groups) as Group[]) {
    for (const metric of groups[group]) {
      const row = rows.get(metric);
      if (!row || (row.reason !== null && !reasons.includes(row.reason as Reason))) return null;
      const value = point(row);
      if (value) points[metric] = value;
      if (row.reason) holds[group] = row.reason as Reason;
    }
  }
  const history = verifiedSyntheticHistory(run, points, sources);
  const candidate: Candidate = {
    ...run, points, holds, authority: "valid", members: "verified",
    sources: sources.filter(source => source.generation === run.generation),
  };
  return compareSyntheticBillingPublication({ ...run, candidate, history });
}

export async function readSyntheticBillingShadowIn(tx: DB, period: Period) {
  const snapshot = await readScope(tx, period);
  if (!snapshot) return null;
  if (!await membersMatch(tx, period, snapshot.scopeId)) return null;
  const publication = reviewSnapshot(period, snapshot);
  return publication && { ...publication, asOf: period.asOf };
}

type Capture = BillingPublicationInput & {
  sourceTimes: NonNullable<BillingPublicationInput["sourceTimes"]>;
  evidence: readonly {
    scope: { source: Source; organizationId: string; environment: string; from: number; until: number };
    generation: number;
    asOf: number;
    verifiedAt: number;
    missing: number;
    unexpected: number;
    duplicates: number;
    unresolvedLinks: number;
    unexplainedStates: number;
    unresolvedCurrencyOrReversal: number;
    usdDelta: bigint;
  }[];
};

function verifiedSources(run: Review, capture: Capture): Evidence[] {
  const historyFrom = capture.members.reduce((start, member) => Math.min(start, member.joinedAt), run.from);
  if (capture.evidence.length !== sourceNames.length
    || new Set(capture.evidence.map(item => item.scope.source)).size !== sourceNames.length) return [];
  return capture.evidence.flatMap(item => {
    const { scope, asOf, verifiedAt, generation, usdDelta, ...differences } = item;
    if (scope.organizationId !== target.organizationId || scope.environment !== target.environment
      || scope.from !== historyFrom || scope.until !== Math.max(run.until, run.asOf + 1)
      || !sourceNames.includes(scope.source) || asOf !== run.asOf || generation !== 1
      || verifiedAt !== capture.sourceTimes[scope.source] || verifiedAt > asOf
      || Object.values(differences).some(value => value !== 0) || usdDelta !== BigInt(0)) return [];
    return [{
      ...run, source: scope.source, verifiedAt, basis: "synthetic", provider: "fixture",
      ranges: [{ from: run.from, until: run.until }], historyChecked: true,
      ...differences, centsByCurrency: [Number(usdDelta)],
    }];
  });
}

function sourceRow(scopeId: bigint, source: Evidence) {
  return {
    scopeId, generation: BigInt(source.generation), source: source.source, asOf: BigInt(source.asOf),
    verifiedAt: BigInt(source.verifiedAt), provider: source.provider, basis: source.basis, historyChecked: source.historyChecked,
    missing: source.missing, unexpected: source.unexpected, duplicates: source.duplicates,
    unresolvedLinks: source.unresolvedLinks, unexplainedStates: source.unexplainedStates,
    unresolvedCurrencyOrReversal: source.unresolvedCurrencyOrReversal, usdDelta: source.centsByCurrency[0],
  };
}

export async function storeSyntheticBillingShadowIn(tx: DB, capture: Capture) {
  if (process.env.STAGEKEEPER_BILLING_SHADOW !== "compare" || process.env.STAGEKEEPER_LOCAL_BILLING_LEDGER !== "1"
    || !await allowFixedSyntheticMetricsIn(tx)) throw new Error("billing comparison closed");
  if (!await membersMatch(tx, capture, capture.members)) throw new Error("billing comparison membership changed");
  const previous = await readScope(tx, capture);
  if (previous && previous.asOf >= capture.asOf) throw new Error("billing comparison scope changed");
  const unchanged = previous && await membersMatch(tx, capture, previous.scopeId);
  const run = {
    ...target, from: capture.from, until: capture.until, asOf: capture.asOf,
    generation: Number(previous?.generation ?? 0) + 1,
  };
  const summary = calculateBillingPublication(capture);
  const checked = verifiedSources(run, capture);
  const sources = checked.length === sourceNames.length ? checked : [];
  const points: Candidate["points"] = {};
  const holds: Candidate["holds"] = {};
  for (const group of Object.keys(groups) as Group[]) {
    for (const metric of groups[group]) {
      const { point, reason } = summary.metrics[metric];
      if (point && point.generation === 1 && point.asOf === run.asOf) points[metric] = { ...point, generation: run.generation };
      if (reason) holds[group] = reason;
    }
  }
  const prior = previous && unchanged ? reviewSnapshot(capture, previous) : null;
  const history = previous && prior && verifiedSyntheticHistory(run, Object.fromEntries(
    billingKeys.map(metric => [metric, prior.metrics[metric].point ?? undefined]),
  ), previous.sources.map(source => evidence(run, source)));
  const publication = compareSyntheticBillingPublication({
    ...run, history: history ?? undefined,
    candidate: { ...run, points, holds, authority: "valid", members: "verified", sources, failure: capture.ledger.failure },
  });
  const stamp = { generation: BigInt(run.generation), asOf: BigInt(run.asOf) };
  const scope = previous
    ? await tx.billingShadowScope.update({ where: { scopeId: previous.scopeId, generation: previous.generation }, data: stamp })
    : await tx.billingShadowScope.create({
      data: {
        ...scopeKey(capture), ...stamp,
        members: { create: capture.members.map(member => ({ memberId: member.id, joinedAt: BigInt(member.joinedAt) })) },
      },
    });
  const { scopeId } = scope;
  if (previous && !unchanged) {
    await tx.billingShadowMember.deleteMany({ where: { scopeId } });
    await tx.billingShadowMember.createMany({ data: capture.members.map(member => ({
      scopeId, memberId: member.id, joinedAt: BigInt(member.joinedAt),
    })) });
  }
  const retained = new Set(billingKeys.map(metric => publication.metrics[metric].point?.generation));
  await tx.billingShadowSource.deleteMany({ where: { scopeId, generation: { notIn: [...retained].filter(n => n !== undefined).map(BigInt) } } });
  if (retained.has(run.generation)) await tx.billingShadowSource.createMany({ data: sources.map(source => sourceRow(scopeId, source)) });
  await tx.billingShadowPublication.deleteMany({ where: { scopeId } });
  await tx.billingShadowPublication.createMany({ data: billingKeys.map(metric => {
    const { point, reason } = publication.metrics[metric];
    return {
      scopeId, metric, reason, value: point?.value ?? null, generation: point ? BigInt(point.generation) : null,
      asOf: point ? BigInt(point.asOf) : null, verifiedAt: point ? BigInt(point.verifiedAt) : null,
    };
  }) });
  return publication;
}
