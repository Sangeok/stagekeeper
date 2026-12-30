export const sources = ["subscription", "order", "payment", "refund", "dispute"] as const;

export type ReconcileScope = Readonly<{
  organizationId: string;
  environment: "sandbox" | "production";
  source: typeof sources[number];
  from: number;
  until: number;
}>;

export type ReconcileTarget = Pick<ReconcileScope, "organizationId" | "environment">;
export type ReconcileLease = Readonly<{
  scope: ReconcileScope;
  generation: number;
  leaseUntil: number;
}>;

export function scopeKey({ organizationId, environment, source, from, until }: ReconcileScope) {
  return JSON.stringify([organizationId, environment, source, from, until]);
}

export function allowedScope(target: ReconcileTarget, scope: ReconcileScope) {
  return !!scope.organizationId && scope.organizationId === target.organizationId
    && scope.environment === target.environment
    && (scope.environment === "sandbox" || scope.environment === "production")
    && sources.includes(scope.source)
    && Number.isSafeInteger(scope.from) && Number.isSafeInteger(scope.until)
    && scope.from < scope.until;
}

type Pending = { scope: ReconcileScope; attemptedAt: number | null };
export type Turn = "recent" | "oldest";

export function selectScope(pending: readonly Pending[], turn: Turn) {
  const byRecent = (a: Pending, b: Pending) => b.scope.until - a.scope.until;
  const byWait = (a: Pending, b: Pending) =>
    (a.attemptedAt ?? -Infinity) - (b.attemptedAt ?? -Infinity) || a.scope.from - b.scope.from;
  return [...pending].sort(turn === "recent" ? byRecent : byWait)[0]?.scope;
}
