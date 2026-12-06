import type { Prisma } from "@/generated/prisma/client";
import type { ServerResult } from "@/server/result";

export async function renameUserToken(db: Pick<Prisma.TransactionClient, "userToken">, input: { userId: string; tokenId: string; label: string }): Promise<ServerResult<null>> {
  if (typeof input.tokenId !== "string" || !input.tokenId.trim()) return { ok: false, reason: "Device not found." };
  if (typeof input.label !== "string" || !input.label.trim()) return { ok: false, reason: "Enter a device name." };
  const result = await db.userToken.updateMany({ where: { id: input.tokenId, userId: input.userId }, data: { label: input.label.trim() } });
  return result.count === 1 ? { ok: true, item: null } : { ok: false, reason: "Device not found." };
}
