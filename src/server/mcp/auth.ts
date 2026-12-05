import type { AuthInfo } from "@modelcontextprotocol/server";
import { activeUserCredential, hashToken } from "@/server/tokens/api";
import { parseBearer } from "@harness/shared/tokens/format.mjs";
import { tryRecordTokenUsage } from "@/server/tokens/api";
import type { TokenUsageRecorder, UserTokenRecord } from "@/server/tokens/contracts";

type TokenVerifier = (request: Request, bearer?: string) => Promise<AuthInfo | undefined>;

async function findCredential(lookup: (hash: string) => Promise<UserTokenRecord | null>, hash: string): Promise<UserTokenRecord | null> {
  try {
    return await lookup(hash);
  } catch {
    throw new Error("Token credential lookup failed");
  }
}

export function makeVerifyToken(
  findByHash: (hash: string) => Promise<UserTokenRecord | null>,
  recordUsage?: TokenUsageRecorder,
): TokenVerifier {
  return async (_req: Request, bearer?: string): Promise<AuthInfo | undefined> => {
    const plain = parseBearer(bearer ? `Bearer ${bearer}` : null);
    if (!plain) return undefined;
    const row = await findCredential(findByHash, hashToken(plain));
    const at = new Date();
    const credential = activeUserCredential(row, at);
    if (!credential) return undefined;
    await tryRecordTokenUsage(recordUsage, credential.tokenId, at);
    const { userId, tokenId, credentialId, delegated, sessionApprovals } = credential;
    return { token: plain, scopes: ["agent"], clientId: credentialId, extra: { userId, tokenId, credentialId, delegated, sessionApprovals } };
  };
}
