import type { Prisma } from "@/generated/prisma/client";
import { prepareUserPlanChangeIn } from "@/server/projects/api";
import { digest } from "./proof";
import { planSchema, type ChangePlan, type MemberIntent } from "./settings-policy";

const reconciliationWindow = 36 * 60 * 60 * 1000;
const emptyEvidenceDigest = digest(JSON.stringify({ subscriptions: [], orders: [], payments: [], refunds: [] }));
type DB = Prisma.TransactionClient;

export async function readMemberPlanEvidenceIn(tx: DB, user: { id: string; createdAt: Date }, now: Date) {
  const [subscription, snapshot] = await Promise.all([
    tx.subscription.findUnique({
      where: { userId: user.id },
      select: {
        id: true, plan: true, note: true, source: true, updatedAt: true,
        polarSubscriptionId: true, polarStatus: true, billingInterval: true, currentPeriodEnd: true,
        cancelAtPeriodEnd: true, syncedAt: true,
      },
    }),
    tx.billingSnapshot.findUnique({
      where: { userId: user.id },
      select: { observedAt: true, digest: true, _count: { select: { agreements: true } } },
    }),
  ]);
  const plan = planSchema.safeParse(subscription ? subscription.plan : "free");
  if (!plan.success || subscription && (
    subscription.source !== "manual" || subscription.polarSubscriptionId !== null || subscription.polarStatus !== null
    || subscription.billingInterval !== null || subscription.currentPeriodEnd !== null
    || subscription.cancelAtPeriodEnd !== null || subscription.syncedAt !== null
  )) return null;
  if (!snapshot || snapshot.digest !== emptyEvidenceDigest || snapshot._count.agreements !== 0
    || snapshot.observedAt < user.createdAt || snapshot.observedAt > now
    || now.getTime() - snapshot.observedAt.getTime() > reconciliationWindow) return null;
  return {
    plan: plan.data, subscription, observedAt: snapshot.observedAt, evidenceDigest: snapshot.digest,
    validUntil: new Date(snapshot.observedAt.getTime() + reconciliationWindow + 1),
  };
}

export async function planMemberPlanChangeIn(
  tx: DB,
  intent: Extract<MemberIntent, { action: "member_plan_change" }>,
  user: { id: string; createdAt: Date; memberActionVersion: number },
  openRuns: string[],
  now: Date,
): Promise<ChangePlan> {
  const basis = await readMemberPlanEvidenceIn(tx, user, now);
  if (!basis || basis.plan === intent.plan) return { status: 409 };
  const plan = await prepareUserPlanChangeIn(tx, {
    userId: user.id, plan: intent.plan, note: basis.subscription?.note ?? null,
  });
  const current = [...plan.currentProjectIds].sort();
  const available = [...plan.availableProjectIds].sort();
  const removed = [...plan.removedProjectIds].sort();
  const affected = current.length - available.length;
  if (plan.fromPlan !== basis.plan || affected !== removed.length || affected < 0) return { status: 409 };
  return {
    status: 200,
    impact: {
      kind: "member", memberRef: user.id, before: basis.plan, after: intent.plan, affected,
      availableBefore: current.length, availableAfter: available.length, openRuns: openRuns.length,
    },
    state: [
      user.memberActionVersion, plan.version, current, available, removed, openRuns,
      basis.subscription?.id, basis.subscription?.updatedAt, basis.observedAt, basis.evidenceDigest,
    ],
    validUntil: basis.validUntil,
    async applyIn(db) {
      await plan.applyIn();
      await db.user.update({
        where: { id: user.id, memberActionVersion: user.memberActionVersion },
        data: { memberActionVersion: { increment: 1 } },
      });
    },
  };
}
