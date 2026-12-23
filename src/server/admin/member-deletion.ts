import { timingSafeEqual } from "node:crypto";
import type { Prisma, User } from "@/generated/prisma/client";
import { deleteAccountIn, deletionSecret } from "@/server/account/api";
import type { ChangeContext } from "./change-context";
import { readMemberSessionScopeIn, waitingReceipts } from "./member-devices";
import { readMemberPlanEvidenceIn } from "./member-plan";
import { digest } from "./proof";
import { accountStatus, type ChangePlan, type MemberIntent } from "./settings-policy";

const grantWindow = 15 * 60 * 1000;
const repositoryMetadata = new Set(["GITHUB_REPOSITORY_ID", "GITHUB_REPOSITORY_OWNER", "GITHUB_REPOSITORY_OWNER_ID"]);
type DB = Prisma.TransactionClient;
type DeletionMember = Pick<User, "id" | "githubId" | "createdAt" | "memberActionVersion" | "webSessionVersion" | "restrictedAt">;

function supportSecret(owner: boolean) {
  if (!owner && Object.keys(process.env).some(name =>
    name.startsWith("POLAR_") || name.startsWith("GITHUB_REPOSITORY_") && !repositoryMetadata.has(name),
  )) return null;
  try {
    return deletionSecret(process.env.AUTH_SECRET);
  } catch {
    return null;
  }
}

export function locallyEnabledMemberDeletion(context: ChangeContext, memberRef: string) {
  return (context.owner || context.deletionRefs.has(memberRef)) && supportSecret(context.owner) !== null;
}

export async function lockMemberDeletionIn(tx: DB, memberRef: string) {
  await tx.$queryRaw`SELECT "userId" FROM "GitHubConnection" WHERE "userId" = ${memberRef} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "GitHubConnectAttempt" WHERE "userId" = ${memberRef} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT "userId" FROM "AccountDeletionGrant" WHERE "userId" = ${memberRef} FOR UPDATE`;
}

export async function memberDeletionBasisIn(tx: DB, user: Pick<DeletionMember, "id" | "createdAt">, now: Date) {
  const evidence = await readMemberPlanEvidenceIn(tx, user, now);
  if (!evidence || evidence.plan !== "free") return null;
  const { id: userId } = user;
  const project = { ownerUserId: userId };
  const [connected, connecting, waiting, board, agent, pipeline, work] = await Promise.all([
    tx.gitHubConnection.findUnique({ where: { userId }, select: { userId: true } }),
    tx.gitHubConnectAttempt.findFirst({
      where: { userId, OR: [{ status: "exchanging" }, { status: "pending", expiresAt: { gt: now } }] }, select: { id: true },
    }),
    tx.deviceConnectRequest.findFirst({ where: waitingReceipts(userId, now), select: { id: true } }),
    tx.boardItem.findFirst({
      where: { project, discardedAt: null, status: { in: ["planning", "in_review", "implementing"] } }, select: { id: true },
    }),
    tx.agentRun.findFirst({ where: { project, closedAt: null }, select: { id: true } }),
    tx.pipelineRun.findFirst({ where: { boardItem: { project }, closedAt: null }, select: { id: true } }),
    tx.pipelineWorkRun.findFirst({ where: { project, closedAt: null }, select: { id: true } }),
  ]);
  if (connected || connecting || waiting || board || agent || pipeline || work) return null;
  return evidence;
}

async function usableGrantIn(
  tx: DB, user: DeletionMember, verification: string, context: ChangeContext,
) {
  const grant = await tx.accountDeletionGrant.findUnique({ where: { userId: user.id } });
  if (!grant || grant.memberActionVersion !== user.memberActionVersion || grant.issuedAt < user.createdAt
    || grant.issuedAt > context.now || grant.expiresAt <= context.now
    || grant.expiresAt.getTime() - grant.issuedAt.getTime() > grantWindow || !/^[a-f0-9]{64}$/.test(grant.digest)) return null;
  const expected = digest(JSON.stringify(["stagekeeper-support-deletion-v1", user.id, user.githubId, user.memberActionVersion, verification]));
  if (!timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(grant.digest, "hex"))) return null;
  return grant;
}

export async function planMemberDeletionIn(
  tx: DB,
  intent: Extract<MemberIntent, { action: "member_delete" }>,
  user: DeletionMember,
  context: ChangeContext,
): Promise<ChangePlan> {
  const secret = supportSecret(context.owner);
  if (!secret) return { status: 403 };
  if (intent.confirmGithubId !== user.githubId) return { status: 409 };
  const grant = await usableGrantIn(tx, user, intent.verification, context);
  if (!grant) return { status: 409 };
  const basis = await memberDeletionBasisIn(tx, user, context.now);
  if (!basis) return { status: 409 };
  const sessions = await readMemberSessionScopeIn(tx, user.id, context);
  if (sessions.status !== 200) return sessions;
  const projects = await tx.project.findMany({
    where: { ownerUserId: user.id }, orderBy: { id: "asc" }, select: { id: true },
  });
  const validUntil = new Date(Math.min(sessions.validUntil?.getTime() ?? Infinity, basis.validUntil.getTime(), grant.expiresAt.getTime()));
  return {
    status: 200,
    impact: {
      kind: "member", memberRef: user.id, before: accountStatus(user.restrictedAt), after: "deleted", ...sessions.impact,
      web: true, openRuns: 0, projects: projects.length,
    },
    state: [
      user.githubId, user.memberActionVersion, user.webSessionVersion, user.restrictedAt, projects.map(row => row.id),
      grant.digest, grant.issuedAt, grant.expiresAt, sessions.state, basis.observedAt, basis.evidenceDigest,
      basis.subscription?.id, basis.subscription?.updatedAt,
    ],
    validUntil,
    confirmationExpiresAt: grant.expiresAt,
    async applyIn(db, now) {
      const result = await deleteAccountIn(db, { userId: user.id, secret, now });
      if (!result.deleted) throw new Error("Member deletion target changed");
    },
  };
}
