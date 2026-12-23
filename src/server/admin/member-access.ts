import type { Prisma } from "@/generated/prisma/client";
import { lockProjectOwnerIn } from "@/server/projects/api";
import { canChange, type ChangeContext } from "./change-context";
import { locallyEnabledMemberDeletion, lockMemberDeletionIn, memberDeletionBasisIn, planMemberDeletionIn } from "./member-deletion";
import { lockMemberCredentialsIn, planMemberDeviceChangeIn, readControlDevicesIn } from "./member-devices";
import { planMemberPlanChangeIn, readMemberPlanEvidenceIn } from "./member-plan";
import {
  accountStatus, allowsChange, memberAccessActions, memberAccountActions, memberControlsSchema,
  type ChangePlan, type MemberIntent,
} from "./settings-policy";

type DB = Prisma.TransactionClient;
const controlMember = { id: true, githubId: true, createdAt: true, restrictedAt: true } as const;

export async function readMemberControlsIn(tx: DB, body: unknown, context: ChangeContext) {
  const input = memberControlsSchema.safeParse(body);
  if (!input.success) return { status: 400 };
  const { memberRef, page, includeAccount } = input.data;
  const permitted = (includeAccount ? [...memberAccessActions, ...memberAccountActions] : memberAccessActions)
    .filter(action => allowsChange(context.actor.permissions, action));
  if (!permitted.length) return { status: 403 };
  const member = await tx.user.findUnique({ where: { id: memberRef }, select: controlMember });
  if (!member) return { status: 404 };
  const status = accountStatus(member.restrictedAt);
  const scoped = canChange(context) && (context.owner || context.memberRefs.has(memberRef))
    ? permitted.filter(action => context.actions.includes(action)) : [];
  const own = member.githubId === context.actor.githubId;
  const allowDelete = scoped.includes("member_delete") && !own && locallyEnabledMemberDeletion(context, memberRef);
  const availableActions = scoped.filter(action => {
    if (action === "member_plan_change") return status === "active";
    if (action === "member_restrict") return !own && status === "active";
    if (action === "member_restore") return !own && status === "restricted";
    return action !== "member_delete" || allowDelete;
  });
  const devices = availableActions.includes("member_device_revoke")
    ? await readControlDevicesIn(tx, memberRef, page, context) : null;
  const planEligibility = availableActions.includes("member_plan_change")
    ? await readMemberPlanEvidenceIn(tx, member, context.now) ? "eligible" : "blocked" : null;
  const deletionEligibility = allowDelete
    ? await memberDeletionBasisIn(tx, member, context.now) ? "eligible" : "blocked" : null;
  return { status: 200, data: {
    version: 1, asOf: context.now, memberRef, availableActions, devices, planEligibility,
    ...(includeAccount ? { accountStatus: status, deletionEligibility } : {}),
  } };
}

export async function lockMemberChangeIn(tx: DB, intent: MemberIntent, now: Date) {
  await lockProjectOwnerIn(tx, intent.memberRef);
  if (intent.action === "member_plan_change" || intent.action === "member_delete") {
    await tx.$queryRaw`SELECT id FROM "Project" WHERE "ownerUserId" = ${intent.memberRef} ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "userId" = ${intent.memberRef} FOR UPDATE`;
    await tx.$queryRaw`SELECT "userId" FROM "BillingSnapshot" WHERE "userId" = ${intent.memberRef} FOR UPDATE`;
  }
  if (intent.action !== "member_plan_change") {
    await lockMemberCredentialsIn(tx, intent.memberRef, now, intent.action !== "member_device_revoke");
  }
  if (intent.action === "member_delete") await lockMemberDeletionIn(tx, intent.memberRef);
}

export async function planMemberChangeIn(tx: DB, intent: MemberIntent, context: ChangeContext): Promise<ChangePlan> {
  const user = await tx.user.findUnique({
    where: { id: intent.memberRef }, select: { ...controlMember, webSessionVersion: true, memberActionVersion: true },
  });
  if (!user) return { status: 404 };
  if (user.githubId === context.actor.githubId && memberAccountActions.some(action => action === intent.action))
    return { status: 403 };
  if (intent.action === "member_plan_change" && user.restrictedAt !== null) return { status: 409 };
  if (intent.action === "member_delete") return planMemberDeletionIn(tx, intent, user, context);
  const runs = await tx.agentRun.findMany({
    where: { project: { ownerUserId: user.id }, closedAt: null }, orderBy: { id: "asc" }, select: { id: true },
  });
  const openRuns = runs.map(run => run.id);
  return intent.action === "member_plan_change"
    ? planMemberPlanChangeIn(tx, intent, user, openRuns, context.now)
    : planMemberDeviceChangeIn(tx, intent, user, openRuns, context);
}
