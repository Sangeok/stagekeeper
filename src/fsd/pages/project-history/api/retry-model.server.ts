"use server";
import { revalidatePath } from "next/cache";
import { requireProjectWrite } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { allowModelRetry } from "@/server/pipeline/api";
import { PROJECT_LAYOUT_REVALIDATE_PATH } from "@/fsd/shared/routes/project";
import { failure, success } from "@/fsd/shared/api/result";

export async function retryModel(slug: string, id: string, revision: number, model: string | null) {
  const access = await requireProjectWrite(slug);
  if (!access.ok) return failure(access.reason);
  const result = await allowModelRetry(prisma, access.projectId, access.userId, id, revision, model);
  if (!result.ok) return failure(result.reason);
  revalidatePath(PROJECT_LAYOUT_REVALIDATE_PATH, "layout");
  return success(null);
}
