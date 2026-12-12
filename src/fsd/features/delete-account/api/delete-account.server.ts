"use server";
import { redirect } from "next/navigation";
import { type ActionResult, failure } from "@/fsd/shared/api/result";
import { accountDeletedPath } from "@/fsd/shared/routes/account";
import { deleteUserAccount } from "@/server/account/api.server";
import { requireUser } from "@/server/auth/guard";
import { signOut } from "@/server/auth/index";
import { prisma } from "@/server/db";
import { DELETE_FAILED, USERNAME_MISMATCH } from "../model/messages";

export async function deleteAccount(confirmation: string): Promise<ActionResult<never>> {
  const { userId } = await requireUser();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { login: true } });
  if (!user || typeof confirmation !== "string" || confirmation.trim() !== user.login) return failure(USERNAME_MISMATCH);
  let githubAccessRevoked: boolean;
  try {
    ({ githubAccessRevoked } = await deleteUserAccount(userId));
  } catch {
    return failure(DELETE_FAILED);
  }
  await signOut({ redirect: false });
  redirect(accountDeletedPath(githubAccessRevoked));
}
