import "server-only";

import type { Plan } from "@harness/shared/plans/limits.mjs";
import { prisma } from "@/server/db";
import { planForUser } from "@/server/projects/api.server";
import { readProjectDirectory, type ProjectReader } from "@/server/projects/api";
import type { HeaderProject } from "../ui/app-header";

export async function loadHeaderUser(userId: string): Promise<{ login: string; plan: Plan }> {
  const [user, plan] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { login: true } }),
    planForUser(userId),
  ]);
  return { login: user.login, plan };
}

export async function loadHeaderProjects(session: ProjectReader): Promise<HeaderProject[]> {
  const { items } = await readProjectDirectory(prisma, session, undefined, { disconnectedAt: null });
  return items.map(({ id, slug, name }) => ({ id, slug, name }));
}
