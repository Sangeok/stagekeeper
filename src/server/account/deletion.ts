import { createHmac } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { lockProjectOwnerIn } from "@/server/projects/api";

export const DELETION_RECORD_RETENTION_MS = 365 * 24 * 60 * 60_000;
const HASH_PURPOSE = "stagekeeper:account-deletion:v1";
const MIN_SECRET_LENGTH = 32;
const MEMBER_SUBJECT_ACTIONS = ["members/detail", "members/projects", "members/milestones", "members/billing"];
const PROJECT_SUBJECT_ACTIONS = ["members/project", "members/runs"];

export function deletionSecret(value: string | undefined): string {
  if (!value || value.length < MIN_SECRET_LENGTH) throw new Error("Account deletion needs AUTH_SECRET.");
  return value;
}

export function githubIdHash(secret: string, githubId: number): string {
  const key = createHmac("sha256", secret).update(HASH_PURPOSE).digest();
  return createHmac("sha256", key).update(String(githubId)).digest("hex");
}

type DeletionInput = { userId: string; secret: string; now: Date };

export async function deleteAccountIn(tx: Prisma.TransactionClient, input: DeletionInput): Promise<{ deleted: boolean }> {
  const { userId, now } = input;
  const secret = deletionSecret(input.secret);
  await lockProjectOwnerIn(tx, userId);
  const user = await tx.user.findUnique({ where: { id: userId }, select: { githubId: true } });
  if (!user) return { deleted: false };
  const projects = await tx.project.findMany({ where: { ownerUserId: userId }, select: { id: true } });
  const removed = await tx.user.deleteMany({ where: { id: userId, githubId: user.githubId } });
  if (removed.count !== 1) return { deleted: false };
  await tx.adminAccessLog.updateMany({
    where: { OR: [
      { action: { in: MEMBER_SUBJECT_ACTIONS }, subject: userId },
      { action: { in: PROJECT_SUBJECT_ACTIONS }, subject: { in: projects.map(({ id }) => id) } },
      { action: { in: ["changes/preview", "changes/apply"] }, targetKind: "project", subject: { in: projects.map(({ id }) => id) } },
    ] },
    data: { subject: null },
  });
  await tx.accountDeletion.create({ data: { githubIdHash: githubIdHash(secret, user.githubId), deletedAt: now } });
  return { deleted: true };
}

export function deleteAccount(db: Pick<PrismaClient, "$transaction">, input: DeletionInput): Promise<{ deleted: boolean }> {
  return db.$transaction((tx) => deleteAccountIn(tx, input), { isolationLevel: "ReadCommitted" });
}

export async function purgeDeletionRecords(db: Pick<Prisma.TransactionClient, "accountDeletion">, now: Date): Promise<number> {
  const removed = await db.accountDeletion.deleteMany({ where: { deletedAt: { lt: new Date(now.getTime() - DELETION_RECORD_RETENTION_MS) } } });
  return removed.count;
}
