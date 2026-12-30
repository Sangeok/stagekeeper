import type { Prisma } from "@/generated/prisma/client";
import { localBillingTarget } from "./evidence-store";
import type { Member } from "./reconciliation-facts";
import { createReconciliationLedger } from "./reconciliation-publish";
import { observeReconciliation, runReconciliation } from "./reconciliation-run";
import { sources } from "./reconciliation-scope";

const target = { organizationId: "stagekeeper-synthetic", environment: "sandbox" } as const;
type Input = Omit<Parameters<typeof runReconciliation>[0], "ledger" | "authority"> & {
  from: number;
  until: number;
  asOf: number;
  members: readonly (Member & { joinedAt: number })[];
};

function rosterForPublication(accounts: Input["members"]) {
  const members = accounts.map(({ id, joinedAt }) => ({ id, joinedAt }));
  return { members };
}

export function compareSyntheticBilling(input: Input) {
  const { from, until, asOf, members, products, clock } = input;
  if (process.env.STAGEKEEPER_BILLING_SHADOW !== "compare" || !localBillingTarget(process.env)) {
    throw new Error("billing comparison closed");
  }
  if (!Number.isSafeInteger(asOf) || asOf !== clock() || from >= until
    || new Set(members.map(member => member.id)).size !== members.length
    || new Set(members.map(member => member.customerId)).size !== members.length
    || members.some(member => !member.id || !member.customerId || !Number.isSafeInteger(member.joinedAt)
      || member.joinedAt > asOf)) throw new RangeError("invalid billing comparison");
  const historyFrom = members.reduce((earliest, member) => Math.min(earliest, member.joinedAt), from);
  const ledger = createReconciliationLedger({
    target, period: { from, until }, historyFrom, evidenceUntil: Math.max(until, asOf + 1),
    leaseMs: 70_000, clock, members, products: new Map(products.map(product => [product.id, product.interval])),
  });
  const report = runReconciliation({ ...input, ledger });
  const sourceTimes = Object.fromEntries(sources.map(source => {
    const proof = report.evidence.find(item => item.scope.source === source);
    return [source, proof?.verifiedAt ?? null];
  })) as Record<typeof sources[number], number | null>;
  const capture = {
    from, until, asOf, ...rosterForPublication(members),
    ledger: ledger.read(), sourceTimes, evidence: report.evidence,
  };
  return { report, capture };
}

export async function observeBillingShadowIn(tx: Prisma.TransactionClient, now: number) {
  const database = localBillingTarget(process.env);
  if (process.env.STAGEKEEPER_BILLING_SHADOW !== "compare" || !database) return null;
  const [actual] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
  if (actual?.name !== database.database) return null;
  const scope = await tx.billingShadowScope.findFirst({
    where: target, orderBy: { asOf: "desc" },
    include: {
      sources: { select: { generation: true, asOf: true, verifiedAt: true } },
      publications: { select: { generation: true, reason: true, verifiedAt: true } },
    },
  });
  if (!scope) return observeReconciliation(now, null);
  const current = scope.sources.filter(row => row.generation === scope.generation && row.asOf === scope.asOf);
  const verified = current.length === sources.length && scope.publications.length === 14
    && scope.publications.every(row => !row.reason && row.generation === scope.generation && row.verifiedAt !== null);
  const lastVerifiedAt = verified ? Math.min(...current.map(row => Number(row.verifiedAt))) : null;
  return observeReconciliation(now, lastVerifiedAt, {
    startedAt: Number(scope.asOf), httpStatus: 200, status: verified ? "verified" : "withheld",
  });
}
