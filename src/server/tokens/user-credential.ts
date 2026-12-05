import { isTokenActive } from "@harness/app-core/tokens/validity.mjs";

type TokenValidity = { revokedAt: Date | null; expiresAt: Date | null };

export type UserTokenRecord = TokenValidity & {
  id: string;
  userId: string;
  sessionApprovals: boolean;
  parentTokenId: string | null;
  parent: TokenValidity | null;
};

export type UserCredential = { userId: string; tokenId: string; credentialId: string; delegated: boolean; sessionApprovals: boolean };

export function activeUserCredential(row: UserTokenRecord | null, at: Date): UserCredential | null {
  if (!row || !isTokenActive(row, at)) return null;
  const delegated = row.parentTokenId !== null;
  if (delegated && !(row.parent && isTokenActive(row.parent, at))) return null;
  return {
    userId: row.userId,
    tokenId: row.parentTokenId ?? row.id,
    credentialId: row.id,
    delegated,
    sessionApprovals: !delegated && row.sessionApprovals === true,
  };
}
