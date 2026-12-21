"use server";

import { revalidatePath } from "next/cache";
import { failure, success, type ActionResult } from "@/fsd/shared/api/result";
import { usagePath } from "@/fsd/shared/routes/usage";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { redeemUsageReset } from "@/server/usage/api";
import type { ResetRequest } from "../model/pass";

export async function resetUsage(selection: ResetRequest): Promise<ActionResult> {
  const { userId, webSessionVersion } = await requireUser();
  const result = await redeemUsageReset(prisma, userId, webSessionVersion, selection);
  revalidatePath(usagePath());
  if (result === "redeemed") return success();
  if (result === "unavailable") return failure("That pass is no longer available. Choose another pass.");
  return failure("Your usage changed. Check your current usage before trying again.");
}
