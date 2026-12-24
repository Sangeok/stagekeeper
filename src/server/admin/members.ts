import type { Prisma } from "@/generated/prisma/client";
import { limitsFor } from "@harness/shared/plans/limits.mjs";
import { usageSnapshot } from "@/server/usage/api";
import { normalizePlan } from "@/server/projects/api";
import type { z } from "zod";
import { memberPage } from "./member-page";
import { eligibleDevices, memberDeviceOs } from "./member-devices";
import { accountStatus } from "./settings-policy";
import type { querySchema, detailSchema } from "./inputs";

type DB = Prisma.TransactionClient;
type Query = z.infer<typeof querySchema>;

const projection = (now: Date) =>
  ({
    id: true,
    login: true,
    githubId: true,
    createdAt: true,
    restrictedAt: true,
    usageRunCount: true,
    usageWindowStartedAt: true,
    subscription: { select: { plan: true, source: true } },
    _count: { select: { ownedProjects: true, userTokens: { where: eligibleDevices(now) } } },
  }) satisfies Prisma.UserSelect;
type Row = Prisma.UserGetPayload<{ select: ReturnType<typeof projection> }>;
export function usageOf(
  user: Pick<Row, "subscription" | "usageWindowStartedAt" | "usageRunCount">,
  now: Date,
  details: boolean,
) {
  const plan = normalizePlan(user.subscription?.plan);
  if (
    user.usageRunCount < 0 ||
    (!user.usageWindowStartedAt && user.usageRunCount !== 0) ||
    (user.usageWindowStartedAt && user.usageWindowStartedAt > now)
  )
    return { kind: "unavailable" };
  const snap = usageSnapshot(plan, user.usageWindowStartedAt, user.usageRunCount, now);
  if (snap.percent === null) return { kind: "unlimited" };
  const base = { kind: "limited", percent: snap.percent, limitReached: snap.reached };
  return details
    ? { ...base, limit: snap.limit, used: snap.used, startedAt: snap.startedAt, resetAt: snap.resetAt }
    : base;
}
function summarize(user: Row, available: number, now: Date) {
  const origin = user.subscription?.source;
  return {
    memberRef: user.id,
    login: user.login,
    githubId: user.githubId,
    plan: normalizePlan(user.subscription?.plan),
    source: !user.subscription ? "default" : origin === "polar" || origin === "manual" ? origin : "unknown",
    accountStatus: accountStatus(user.restrictedAt),
    connectedCount: user._count.userTokens,
    projects: { available, registered: user._count.ownedProjects },
    usage: usageOf(user, now, false),
    joinedAt: user.createdAt,
  };
}
export async function searchMembers(tx: DB, input: Query, now: Date) {
  const { total, page, ids } = await memberPage(tx, input, now);
  const { pageSize } = input;
  const users = await tx.user.findMany({
    where: { id: { in: ids } },
    select: projection(now),
  });
  const positions = new Map(ids.map((id, index) => [id, index]));
  users.sort((a, b) => positions.get(a.id)! - positions.get(b.id)!);
  const counts = await tx.project.groupBy({
    by: ["ownerUserId"],
    where: { ownerUserId: { in: ids }, available: true, disconnectedAt: null },
    _count: { _all: true },
  });
  const byUser = new Map(counts.map((r) => [r.ownerUserId, r._count._all]));
  return {
    version: 1,
    asOf: now,
    total,
    page,
    pageSize,
    items: users.map((u) => summarize(u, byUser.get(u.id) ?? 0, now)),
  };
}
export async function memberDetail(tx: DB, { memberRef, tab }: z.infer<typeof detailSchema>, now: Date) {
  const row = await tx.user.findUnique({ where: { id: memberRef }, select: projection(now) });
  if (!row) return null;
  const base = { version: 1, asOf: now, memberRef, tab };
  if (tab === "usage") return { ...base, usage: usageOf(row, now, true) };
  if (tab === "devices") {
    const devices = await tx.userToken.findMany({
      where: { userId: memberRef, ...eligibleDevices(now) },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, lastUsedAt: true, deviceOs: true },
    });
    return {
      ...base,
      devices: devices.map((d) => ({
        os: memberDeviceOs(d.deviceOs),
        connectedAt: d.createdAt,
        lastUsedAt: d.lastUsedAt,
      })),
    };
  }
  const available = await tx.project.count({
    where: { ownerUserId: memberRef, available: true, disconnectedAt: null },
  });
  if (tab === "projects") {
    const connected = await tx.project.count({ where: { ownerUserId: memberRef, disconnectedAt: null } });
    const cap = limitsFor(normalizePlan(row.subscription?.plan)).projects;
    return {
      ...base,
      projects: {
        registered: row._count.ownedProjects,
        connected,
        available,
        limit: Number.isFinite(cap) ? cap : null,
      },
    };
  }
  return { ...base, member: summarize(row, available, now) };
}
export async function milestones(tx: DB, memberRef: string, now: Date) {
  const user = await tx.user.findUnique({ where: { id: memberRef }, select: { createdAt: true } });
  if (!user) return null;
  const device = await tx.userToken.findFirst({
    where: { userId: memberRef, parentTokenId: null, OR: [
      { connectRequest: { is: { state: "received" } } },
      { deviceOs: { not: null }, usageTrackingStartedAt: { not: null } },
    ] },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  const project = await tx.project.findFirst({
    where: { ownerUserId: memberRef },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  const boardItem = { project: { ownerUserId: memberRef } };
  const run = await tx.pipelineRun.findFirst({
    where: { boardItem },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  const [completed] = await tx.$queryRaw<{ at: Date }[]>`SELECT e."at" FROM "TransitionEvent" e
 JOIN "PipelineRun" r ON r."boardItemId" = e."boardItemId" AND e.note = 'pipeline-completed:' || r.id
 JOIN "BoardItem" b ON b.id = r."boardItemId" JOIN "Project" p ON p.id = b."projectId"
 WHERE p."ownerUserId" = ${memberRef} AND r."closedAt" IS NOT NULL AND e."at" >= r."enteredAt" ORDER BY e."at" LIMIT 1`;
  const acceptance = await tx.report.findFirst({
    where: { boardItem, isAcceptance: true },
    orderBy: { at: "asc" },
    select: { at: true },
  });
  const hasAcceptance =
    !run ||
    acceptance ||
    (await tx.pipelineRun.findFirst({
      where: { boardItem, version: { nodes: { has: "accept" } } },
      select: { id: true },
    }));
  const step = (stage: string, at?: Date) => ({ stage, result: at ? "confirmed" : "unknown", at: at ?? null });
  return {
    version: 1,
    memberRef,
    asOf: now,
    milestones: [
      step("signup", user.createdAt),
      step("device", device?.createdAt),
      step("project", project?.createdAt),
      step("firstRun", run?.createdAt),
      step("completion", completed?.at),
      hasAcceptance ? step("acceptance", acceptance?.at) : { stage: "acceptance", result: "not_applicable", at: null },
    ],
  };
}
