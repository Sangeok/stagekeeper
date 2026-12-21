import { isTokenActive } from "@harness/app-core/tokens/validity.mjs";
import type { PrismaClient } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "@/server/database-clock";
import { lockProjectOwnerIn } from "@/server/projects/api";
import type { ServerResult } from "@/server/result";
import { newToken } from "./token-crypto";
import type { UserCredential } from "./user-credential";

export const RUNNER_CREDENTIAL_TTL_MS = 24 * 60 * 60_000;

type RunnerCredentialDb = Pick<PrismaClient, "$transaction">;

export async function issueRunnerCredential(
  db: RunnerCredentialDb,
  credential: UserCredential,
  at: Date,
): Promise<ServerResult<{ token: string; expiresAt: string }>> {
  if (credential.delegated) return { ok: false, reason: "A runner credential cannot issue another credential." };
  return db.$transaction(async (tx) => {
    await lockProjectOwnerIn(tx, credential.userId);
    const parent = await tx.userToken.findFirst({
      where: { id: credential.tokenId, userId: credential.userId, parentTokenId: null, user: { restrictedAt: null } },
      select: { revokedAt: true, expiresAt: true },
    });
    const now = await readDatabaseClockIn(tx);
    if (!parent || !isTokenActive(parent, now > at ? now : at)) return { ok: false, reason: "Invalid or revoked token." };
    await tx.userToken.deleteMany({ where: { userId: credential.userId, parentTokenId: credential.tokenId, expiresAt: { lte: at } } });
    const { plain, hash } = newToken();
    const expiresAt = new Date(at.getTime() + RUNNER_CREDENTIAL_TTL_MS);
    await tx.userToken.create({ data: {
      userId: credential.userId, parentTokenId: credential.tokenId, hash, label: "background runner",
      sessionApprovals: false, expiresAt, usageTrackingStartedAt: at,
    } });
    return { ok: true, item: { token: plain, expiresAt: expiresAt.toISOString() } };
  }, { isolationLevel: "ReadCommitted" });
}
