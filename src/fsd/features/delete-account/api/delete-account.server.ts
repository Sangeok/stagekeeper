"use server";
import { redirect } from "next/navigation";
import { type ActionResult, failure } from "@/fsd/shared/api/result";
import { accountDeletedPath } from "@/fsd/shared/routes/account";
import { deleteUserAccount } from "@/server/account/api.server";
import { requireAccount } from "@/server/auth/guard";
import { signOut } from "@/server/auth/index";
import { prisma } from "@/server/db";
import { DELETE_FAILED, SUBSCRIPTION_NOT_ENDED, USERNAME_MISMATCH } from "../model/messages";

export async function deleteAccount(confirmation: string): Promise<ActionResult<never>> {
  const { userId } = await requireAccount();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { login: true } });
  if (!user || typeof confirmation !== "string" || confirmation.trim() !== user.login) return failure(USERNAME_MISMATCH);
  let result: Awaited<ReturnType<typeof deleteUserAccount>>;
  try {
    result = await deleteUserAccount(userId);
  } catch {
    return failure(DELETE_FAILED);
  }
  if (!result.subscriptionEnded) return failure(SUBSCRIPTION_NOT_ENDED);
  if (!result.deleted) return failure(DELETE_FAILED);
  await signOut({ redirect: false });
  redirect(accountDeletedPath(result.githubAccessRevoked));
}
