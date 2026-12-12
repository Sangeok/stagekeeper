import "server-only";
import { endPolarCustomer } from "@/server/billing/api.server";
import { prisma } from "@/server/db";
import { endRepositoryConnection } from "@/server/github/api.server";
import { deleteAccount, deletionSecret, purgeDeletionRecords } from "./deletion";

export type AccountDeletionResult =
  | { deleted: boolean; githubAccessRevoked: boolean; subscriptionEnded: true }
  | { deleted: false; githubAccessRevoked: false; subscriptionEnded: false };

export async function deleteUserAccount(userId: string): Promise<AccountDeletionResult> {
  const secret = deletionSecret(process.env.AUTH_SECRET);
  try {
    await endPolarCustomer(userId);
  } catch {
    console.error("account deletion stopped: the subscription could not be ended", { userId });
    return { deleted: false, githubAccessRevoked: false, subscriptionEnded: false };
  }
  let githubAccessRevoked = false;
  try {
    githubAccessRevoked = (await endRepositoryConnection(userId)).providerRevoked;
  } catch {
    githubAccessRevoked = false;
  }
  const { deleted } = await deleteAccount(prisma, { userId, secret, now: new Date() });
  console.info("account deletion", { userId, deleted, githubAccessRevoked });
  return { deleted, githubAccessRevoked, subscriptionEnded: true };
}

export function purgeAccountDeletionRecords(): Promise<number> {
  return purgeDeletionRecords(prisma, new Date());
}
