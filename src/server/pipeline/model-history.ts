import type { PrismaClient } from "@/generated/prisma/client";

export async function modelHistory(db: PrismaClient, projectId: string, since: Date | null, before?: string) {
  const cursor = before ? /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\.([0-9a-f-]{36})$/.exec(before) : null;
  const at = cursor && new Date(cursor[1]);
  const rows = await db.modelAttempt.findMany({ where: { projectId, ...(since ? { createdAt: { gte: since } } : {}),
    ...(at && cursor && Number.isFinite(at.getTime()) ? { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor[2] } }] } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 26,
    select: { id: true, runId: true, itemKey: true, runKind: true, slot: true, actor: true, host: true, client: true, requestedModel: true, observedModel: true,
      state: true, revision: true, createdAt: true, reason: true } });
  const visible = rows.slice(0,25), last = visible.at(-1);
  const preAssignment = visible.filter(row => row.runKind === "work").map(row => row.runId);
  const assigned = preAssignment.length ? await db.pipelineRun.findMany({ where: { modelWorkRunId: { in: preAssignment }, boardItem: { projectId } },
    select: { modelWorkRunId: true, boardItem: { select: { backlogItem: { select: { key: true } } } } } }) : [];
  const keys = new Map(assigned.map(row => [row.modelWorkRunId, row.boardItem.backlogItem.key]));
  return { rows: visible.map(row => ({ ...row, itemKey: row.itemKey ?? keys.get(row.runId) ?? null, createdAt: row.createdAt.toISOString() })),
    next: rows.length > visible.length && last ? last.createdAt.toISOString() + "." + last.id : null };
}
