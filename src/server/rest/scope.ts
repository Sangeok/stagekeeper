import { activeUserCredential, hashToken } from "@/server/tokens/api";
import { parseBearer } from "@harness/shared/tokens/format.mjs";
import { tryRecordTokenUsage } from "@/server/tokens/api";
import type { TokenUsageRecorder, UserCredential, UserTokenRecord } from "@/server/tokens/contracts";
import { NOT_YOURS, PROJECT_REQUIRED } from "@/server/projects/api";

type FindUserToken = (hash: string) => Promise<UserTokenRecord | null>;

export type RestTokenDeps = {
  findUserTokenByHash: FindUserToken;
  projectFor(slug: string, userId: string): Promise<string | null>;
  recordTokenUsage?: TokenUsageRecorder;
};

export type RestScope = { ok: true; projectId: string; tokenId: string } | { ok: false; status: 401 | 403; reason: string };

async function activeCredential(find: FindUserToken, plain: string, recordUsage?: TokenUsageRecorder): Promise<UserCredential | null> {
  const row = await find(hashToken(plain));
  const at = new Date();
  const credential = activeUserCredential(row, at);
  if (credential) await tryRecordTokenUsage(recordUsage, credential.tokenId, at);
  return credential;
}

export async function resolveRestScope(
  deps: RestTokenDeps,
  authorizationHeader: string | null,
  slug: string | null,
): Promise<RestScope> {
  const plain = parseBearer(authorizationHeader);
  if (!plain) return { ok: false, status: 401, reason: "bearer token required" };
  const credential = await activeCredential(deps.findUserTokenByHash, plain, deps.recordTokenUsage);
  if (!credential) return { ok: false, status: 401, reason: "invalid or revoked token" };
  if (slug === null) return { ok: false, status: 401, reason: PROJECT_REQUIRED };

  const projectId = await deps.projectFor(slug, credential.userId);
  if (projectId === null) return { ok: false, status: 403, reason: NOT_YOURS };
  return { ok: true, projectId, tokenId: credential.tokenId };
}

export type UserScope = ({ ok: true } & UserCredential) | { ok: false; status: 401; reason: string };

export async function resolveUserScope(
  findUserTokenByHash: FindUserToken,
  authorizationHeader: string | null,
  recordUsage?: TokenUsageRecorder,
): Promise<UserScope> {
  const plain = parseBearer(authorizationHeader);
  if (!plain) return { ok: false, status: 401, reason: "user token required" };
  const credential = await activeCredential(findUserTokenByHash, plain, recordUsage);
  if (!credential) return { ok: false, status: 401, reason: "invalid or revoked token" };
  return { ok: true, ...credential };
}
