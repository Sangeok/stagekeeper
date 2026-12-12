import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { prisma } from "@/server/db";
import { projectAccess } from "@/server/projects/api.server";
import { auth } from "./index";

const SESSION_ENDED_PATH = "/api/auth/session-ended";
const accountExists = cache(async (userId: string): Promise<boolean> =>
  (await prisma.user.findUnique({ where: { id: userId }, select: { id: true } })) !== null);

export async function requireUser(): Promise<{ userId: string }> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  if (!(await accountExists(session.user.id))) redirect(SESSION_ENDED_PATH);
  return { userId: session.user.id };
}

export async function requireProjectOwner(slug: string): Promise<{ userId: string; projectId: string }> {
  const { userId } = await requireUser();
  if (typeof slug !== "string" || slug.trim().length === 0) notFound();
  const project = await prisma.project.findFirst({ where: { ownerUserId: userId, slug }, select: { id: true } });
  if (!project) notFound();
  return { userId, projectId: project.id };
}

export type ProjectWrite = { ok: true; userId: string; projectId: string } | { ok: false; reason: string };
export async function requireProjectWrite(slug: string): Promise<ProjectWrite> {
  const { userId, projectId } = await requireProjectOwner(slug);
  const access = await projectAccess(projectId);
  return access.available ? { ok: true, userId, projectId } : { ok: false, reason: access.reason };
}
