import { createHmac } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";

export const DELETION_RECORD_RETENTION_MS = 365 * 24 * 60 * 60_000;
const HASH_PURPOSE = "stagekeeper:account-deletion:v1";
const MIN_SECRET_LENGTH = 32;

export function deletionSecret(value: string | undefined): string {
  if (!value || value.length < MIN_SECRET_LENGTH) throw new Error("Account deletion needs AUTH_SECRET.");
  return value;
}

export function githubIdHash(secret: string, githubId: number): string {
  const key = createHmac("sha256", secret).update(HASH_PURPOSE).digest();
  return createHmac("sha256", key).update(String(githubId)).digest("hex");
}

export async function deleteAccount(db: PrismaClient, input: { userId: string; secret: string; now: Date }): Promise<{ deleted: boolean }> {
  const user = await db.user.findUnique({ where: { id: input.userId }, select: { githubId: true } });
  if (!user) return { deleted: false };
  return db.$transaction(async (tx) => {
    const removed = await tx.user.deleteMany({ where: { id: input.userId, githubId: user.githubId } });
    if (removed.count === 0) return { deleted: false };
    await tx.accountDeletion.create({ data: { githubIdHash: githubIdHash(input.secret, user.githubId), deletedAt: input.now } });
    return { deleted: true };
  });
}

export async function purgeDeletionRecords(db: PrismaClient, now: Date): Promise<number> {
  const removed = await db.accountDeletion.deleteMany({ where: { deletedAt: { lt: new Date(now.getTime() - DELETION_RECORD_RETENTION_MS) } } });
  return removed.count;
}
