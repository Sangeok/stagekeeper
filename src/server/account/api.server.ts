import "server-only";
import { prisma } from "@/server/db";
import { endRepositoryConnection } from "@/server/github/api.server";
import { deleteAccount, deletionSecret, purgeDeletionRecords } from "./deletion";

export async function deleteUserAccount(userId: string): Promise<{ deleted: boolean; githubAccessRevoked: boolean }> {
  const secret = deletionSecret(process.env.AUTH_SECRET);
  let githubAccessRevoked = false;
  try {
    githubAccessRevoked = (await endRepositoryConnection(userId)).providerRevoked;
  } catch {
    githubAccessRevoked = false;
  }
  const { deleted } = await deleteAccount(prisma, { userId, secret, now: new Date() });
  console.info("account deletion", { userId, deleted, githubAccessRevoked });
  return { deleted, githubAccessRevoked };
}

export function purgeAccountDeletionRecords(): Promise<number> {
  return purgeDeletionRecords(prisma, new Date());
}
