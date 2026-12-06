"use server";
import { revalidatePath } from "next/cache";
import { type ActionResult, failure, success } from "@/fsd/shared/api/result";
import { devicesPath } from "@/fsd/shared/routes/devices";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { renameUserToken, setUserTokenSessionApprovals } from "@/server/tokens/api";

export async function disconnectDevice(tokenId: string): Promise<void> {
  const { userId } = await requireUser();
  if (typeof tokenId !== "string" || !tokenId.trim()) throw new Error("Invalid device ID.");
  await prisma.userToken.updateMany({ where: { id: tokenId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  revalidatePath(devicesPath());
}

export async function renameDevice(tokenId: string, label: string): Promise<ActionResult<null>> {
  const { userId } = await requireUser();
  if (typeof tokenId !== "string" || !tokenId.trim()) return failure("Device not found.");
  const result = await renameUserToken(prisma, { userId, tokenId, label });
  if (!result.ok) return failure(result.reason);
  revalidatePath(devicesPath());
  return success(null);
}

export async function setSessionApprovals(formData: FormData): Promise<void> {
  const { userId } = await requireUser();
  const tokenId = formData.get("tokenId");
  const enabled = formData.get("enabled");
  if (typeof tokenId !== "string" || !tokenId.trim()) throw new Error("Invalid device ID.");
  if (enabled !== "true" && enabled !== "false") throw new Error("Invalid session approvals value.");
  await setUserTokenSessionApprovals(prisma, { userId, tokenId, enabled: enabled === "true" });
  revalidatePath(devicesPath());
}
