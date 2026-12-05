import type { ServerResult } from "@/server/result";

type SessionApprovalsInput = { userId: string; tokenId: string; enabled: boolean };
type SessionApprovalsDb = { userToken: {
  updateMany(args: {
    where: { id: string; userId: string; parentTokenId: null; revokedAt: null };
    data: { sessionApprovals: boolean };
  }): Promise<{ count: number }>;
} };

export async function setUserTokenSessionApprovals(db: SessionApprovalsDb, input: SessionApprovalsInput): Promise<ServerResult<null>> {
  if (typeof input.tokenId !== "string" || !input.tokenId.trim()) return { ok: false, reason: "Token not found." };
  if (typeof input.enabled !== "boolean") return { ok: false, reason: "Choose whether session approvals are on or off." };
  const result = await db.userToken.updateMany({
    where: { id: input.tokenId, userId: input.userId, parentTokenId: null, revokedAt: null },
    data: { sessionApprovals: input.enabled },
  });
  return result.count === 1 ? { ok: true, item: null } : { ok: false, reason: "Token not found." };
}
