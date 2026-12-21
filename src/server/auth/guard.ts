import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { prisma } from "@/server/db";
import { projectAccess } from "@/server/projects/api.server";
import { ACCOUNT_SETTINGS_PATH } from "./config.base";
import { auth } from "./index";

const SESSION_ENDED_PATH = "/api/auth/session-ended";
const accountForSession = cache(async (userId: string) =>
  prisma.user.findUnique({ where: { id: userId }, select: { webSessionVersion: true, restrictedAt: true } }));

export async function requireAccount(): Promise<{ userId: string; webSessionVersion: number; restricted: boolean }> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { id: userId, webSessionVersion } = session.user;
  const account = await accountForSession(userId);
  if (!account || account.webSessionVersion !== webSessionVersion) redirect(SESSION_ENDED_PATH);
  return { userId, webSessionVersion, restricted: account.restrictedAt != null };
}

export async function requireUser(): Promise<{ userId: string; webSessionVersion: number }> {
  const { userId, webSessionVersion, restricted } = await requireAccount();
  if (restricted) redirect(ACCOUNT_SETTINGS_PATH);
  return { userId, webSessionVersion };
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
