import { usageSnapshot } from "./usage-window";
import type { Prisma } from "@/generated/prisma/client";
import { normalizePlan, READ_OPTIONS } from "@/server/projects/api";
import { type Plan, type TransactionHost } from "@/server/projects/contracts";
import type { UsageLimitFailure } from "@/server/result";
import { readDatabaseClockIn } from "@/server/database-clock";

export type AccountUsage =
  | { kind: "limited"; percent: number; resetAt: string | null }
  | { kind: "unlimited" }
  | { kind: "unavailable" };
export type ResetPassGroup = { passId: string; expiresAt: string | null; count: number };
export type AccountUsageSnapshot = {
  plan: Plan;
  usage: AccountUsage;
  resetVersion: number;
  passes: ResetPassGroup[];
};

export async function readAccountUsageIn(tx: Prisma.TransactionClient, userId: string, at?: Date) {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: {
    usageWindowStartedAt: true, usageRunCount: true, subscription: { select: { plan: true } },
  } });
  const plan = normalizePlan(user.subscription?.plan);
  const now = at ?? await readDatabaseClockIn(tx);
  const snapshot = usageSnapshot(
    plan,
    user.usageWindowStartedAt,
    user.usageRunCount,
    now,
  );
  return { ...snapshot, plan, now };
}

export function usageLimitFailure(snapshot: ReturnType<typeof usageSnapshot>): UsageLimitFailure | null {
  if (!snapshot.reached) return null;
  if (snapshot.resetAt === null) throw new Error("Usage reset unavailable");
  const resetAt = snapshot.resetAt.toISOString();
  return { ok: false, code: "USAGE_LIMIT_REACHED", resetAt, reason: `Usage limit reached. New runs are available at ${resetAt}.` };
}

export async function readProjectUsageCapIn(tx: Prisma.TransactionClient, projectId: string): Promise<UsageLimitFailure | null> {
  const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { ownerUserId: true } });
  return usageLimitFailure(await readAccountUsageIn(tx, project.ownerUserId));
}

export function resetVersionIn(tx: Prisma.TransactionClient, userId: string): Promise<number> {
  return tx.usageResetPass.count({ where: { userId, usedAt: { not: null } } });
}

export async function readAccountUsage(client: TransactionHost, userId: string): Promise<AccountUsageSnapshot> {
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const snapshot = await readAccountUsageIn(tx, userId);
    const groups = await tx.usageResetPass.groupBy({
      by: ["expiresAt"],
      where: { userId, usedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: snapshot.now } }] },
      _count: { _all: true }, _min: { id: true },
      orderBy: { expiresAt: { sort: "asc", nulls: "last" } },
    });
    return {
      plan: snapshot.plan, resetVersion: await resetVersionIn(tx, userId),
      passes: groups.map(group => ({
        passId: group._min.id!, expiresAt: group.expiresAt?.toISOString() ?? null, count: group._count._all,
      })),
      usage: snapshot.percent === null
        ? { kind: "unlimited" }
        : { kind: "limited", percent: snapshot.percent, resetAt: snapshot.resetAt?.toISOString() ?? null },
    };
  }, READ_OPTIONS);
}
