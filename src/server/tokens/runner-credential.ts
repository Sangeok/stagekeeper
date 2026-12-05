import type { ServerResult } from "@/server/result";
import { newToken } from "./token-crypto";
import type { UserCredential } from "./user-credential";

export const RUNNER_CREDENTIAL_TTL_MS = 24 * 60 * 60_000;

type RunnerCredentialDb = { userToken: {
  deleteMany(args: { where: { userId: string; parentTokenId: string; expiresAt: { lte: Date } } }): Promise<unknown>;
  create(args: { data: {
    userId: string; parentTokenId: string; hash: string; label: string;
    sessionApprovals: false; expiresAt: Date; usageTrackingStartedAt: Date;
  } }): Promise<unknown>;
} };

export async function issueRunnerCredential(
  db: RunnerCredentialDb,
  credential: UserCredential,
  at: Date,
): Promise<ServerResult<{ token: string; expiresAt: string }>> {
  if (credential.delegated) return { ok: false, reason: "A runner credential cannot issue another credential." };
  await db.userToken.deleteMany({ where: { userId: credential.userId, parentTokenId: credential.tokenId, expiresAt: { lte: at } } });
  const { plain, hash } = newToken();
  const expiresAt = new Date(at.getTime() + RUNNER_CREDENTIAL_TTL_MS);
  await db.userToken.create({ data: {
    userId: credential.userId, parentTokenId: credential.tokenId, hash, label: "background runner",
    sessionApprovals: false, expiresAt, usageTrackingStartedAt: at,
  } });
  return { ok: true, item: { token: plain, expiresAt: expiresAt.toISOString() } };
}
