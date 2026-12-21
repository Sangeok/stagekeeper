import type { Prisma } from "@/generated/prisma/client";
import { limitsFor } from "@harness/shared/plans/limits.mjs";
import { normalizePlan } from "@/server/projects/api";
import type { z } from "zod";
import type { projectQuerySchema, projectDetailSchema } from "./inputs";
import { usageOf } from "./members";

type DB = Prisma.TransactionClient;
type Query = z.infer<typeof projectQuerySchema>;
type Target = z.infer<typeof projectDetailSchema>;
const pageSize = 20;
const fields = {
  id: true,
  createdAt: true,
  disconnectedAt: true,
  available: true,
  lastSyncedAt: true,
  _count: { select: { workspaces: true } },
} satisfies Prisma.ProjectSelect;
type Project = Prisma.ProjectGetPayload<{ select: typeof fields }>;

function present(project: Project) {
  const state = project.disconnectedAt ? "disconnected" : project.available ? "selected" : "unselected";
  return {
    supportId: project.id,
    state,
    registeredAt: project.createdAt,
    lastSyncedAt: project.lastSyncedAt,
    workspaceCount: project._count.workspaces,
  };
}

async function account(tx: DB, memberRef: string, now: Date) {
  const owner = await tx.user.findUnique({
    where: { id: memberRef },
    select: {
      subscription: { select: { plan: true, source: true } },
      usageWindowStartedAt: true,
      usageRunCount: true,
      _count: { select: { ownedProjects: true } },
    },
  });
  if (!owner) return null;
  const plan = normalizePlan(owner.subscription?.plan);
  const limit = limitsFor(plan).projects;
  const groups = await tx.project.groupBy({
    by: ["available"],
    where: { ownerUserId: memberRef, disconnectedAt: null },
    _count: { _all: true },
  });
  const connected = groups.reduce((sum, g) => sum + g._count._all, 0);
  const available = groups.find((g) => g.available)?._count._all ?? 0;
  if (available > limit) throw new Error("Inconsistent selection");
  return {
    version: 1,
    asOf: now,
    memberRef,
    summary: {
      plan,
      limit: Number.isFinite(limit) ? limit : null,
      registered: owner._count.ownedProjects,
      connected,
      available,
      usage: usageOf(owner, now, true),
    },
  };
}

function selection(state: Query["state"]): Prisma.ProjectWhereInput {
  if (!state) return {};
  if (state === "disconnected") return { disconnectedAt: { not: null } };
  return { disconnectedAt: null, available: state === "selected" };
}

export async function listProjects(tx: DB, query: Query, now: Date) {
  const base = await account(tx, query.memberRef, now);
  if (!base) return null;
  const where: Prisma.ProjectWhereInput = {
    ownerUserId: query.memberRef,
    ...selection(query.state),
    ...(query.supportId ? { id: query.supportId } : {}),
  };
  const total = query.state || query.supportId ? await tx.project.count({ where }) : base.summary.registered;
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)));
  const projects = await tx.project.findMany({
    where,
    select: fields,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  return { ...base, total, page, pageSize, items: projects.map(present) };
}

export async function projectDetail(tx: DB, { memberRef, supportId }: Target, now: Date) {
  const project = await tx.project.findFirst({ where: { id: supportId, ownerUserId: memberRef }, select: fields });
  if (!project) return null;
  const base = await account(tx, memberRef, now);
  if (!base) return null;
  const { limit, available, connected } = base.summary;
  const item = present(project);
  const action =
    item.state === "disconnected"
      ? limit !== null && connected >= limit
        ? "connection-full"
        : "reconnect"
      : item.state === "unselected"
        ? limit !== null && available >= limit
          ? "replace"
          : "select"
        : "selected";
  return { ...base, item, action };
}
