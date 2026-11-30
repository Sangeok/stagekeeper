import "server-only";
import { prisma } from "@/server/db";
import { planForProject } from "@/server/projects/api.server";
import { historyCutoff } from "@harness/app-core/plans/entitlement.mjs";
import { modelHistory } from "@/server/pipeline/api";

export async function loadModelHistory(projectId: string, before?: string) {
  return modelHistory(prisma, projectId, historyCutoff(await planForProject(projectId), new Date()), before);
}
