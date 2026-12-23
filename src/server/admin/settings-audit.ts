import type { AdminAccessLog, Prisma } from "@/generated/prisma/client";
import {
  auditListSchema, auditSummary, allowedChangeReason, changeActionSchema, memberChangeActions, projectChangeActions, memberHistoryReasons,
  memberHistorySchema, operatorIdSchema, pageSize, resolvedPage,
} from "./settings-policy";

const sensitive = {
  "members/milestones": { operation: "milestone", reasons: ["execution_support", "connection_support", "onboarding_support"] },
  "members/runs": { operation: "pipeline", reasons: ["execution_support", "onboarding_support"] },
  "members/billing": { operation: "billing", reasons: ["payment_support", "subscription_support", "refund_support"] },
  "members/history": { operation: "history", reasons: memberHistoryReasons },
} as const;
const sensitiveOperations = Object.keys(sensitive);
const changeOperations = ["changes/preview", "changes/apply", "changes/status"];
const authenticationOperations = ["session/begin", "session/verify", "session/end"];
const adminTargetKinds = new Set(["operator", "member", "notice", "setting", "project"]);

function auditEntry(row: AdminAccessLog) {
  const lookup = Object.hasOwn(sensitive, row.action) ? sensitive[row.action as keyof typeof sensitive] : null;
  const change = changeOperations.includes(row.action);
  const action = change ? changeActionSchema.safeParse(row.changeAction).data ?? null : null;
  const reasonKnown = row.reason && (action
    ? allowedChangeReason(action, row.reason)
    : lookup && (lookup.reasons as readonly string[]).includes(row.reason));
  const targetKind = change && row.targetKind && adminTargetKinds.has(row.targetKind) ? row.targetKind
    : lookup && (row.subject || row.targetKind === "member") ? "member" : "none";
  const operation = lookup?.operation ?? (change ? "change"
    : authenticationOperations.includes(row.action) ? "authentication" : row.action === "access" ? "access" : "other");
  return {
    at: row.at,
    operatorId: operatorIdSchema.safeParse(row.operatorId).data ?? null,
    operation,
    action,
    reasonCode: reasonKnown ? row.reason : null,
    status: row.status,
    targetKind,
    targetOperatorId: targetKind === "operator" ? operatorIdSchema.safeParse(row.targetOperatorId).data ?? null : null,
    before: auditSummary(action, row.before),
    after: auditSummary(action, row.after),
    affected: change && row.affected !== null && row.affected >= 0 ? row.affected : null,
    replayed: change && row.replayed,
  };
}

function auditWindow(now: Date) {
  return { at: { gte: new Date(now.getTime() - 90 * 86400000), lte: now } };
}

async function auditPageIn(tx: Prisma.TransactionClient, where: Prisma.AdminAccessLogWhereInput, requestedPage: number) {
  const total = await tx.adminAccessLog.count({ where });
  const page = resolvedPage(requestedPage, total);
  const rows = await tx.adminAccessLog.findMany({
    where, orderBy: [{ at: "desc" }, { requestId: "desc" }], skip: (page - 1) * pageSize, take: pageSize,
  });
  return { page, pageSize, total, entries: rows.map(auditEntry) };
}

export async function readSettingsAuditIn(tx: Prisma.TransactionClient, body: unknown, now: Date) {
  const input = auditListSchema.safeParse(body);
  if (!input.success) return { status: 400 };
  const { filter } = input.data;
  const where = {
    ...auditWindow(now),
    status: { gte: filter === "denied" ? 400 : 100, lte: 599 },
    ...(filter === "denied" ? {} : { action: filter === "changes" ? "changes/apply" : { in: sensitiveOperations } }),
  };
  const page = await auditPageIn(tx, where, input.data.page);
  return { status: 200, data: { version: 1, asOf: now, filter, ...page } };
}

export async function readMemberHistoryIn(tx: Prisma.TransactionClient, body: unknown, now: Date) {
  const input = memberHistorySchema.safeParse(body);
  if (!input.success) return { status: 400 };
  const { memberRef, page, reasonCode } = input.data;
  const member = await tx.user.findUnique({ where: { id: memberRef }, select: { id: true } });
  if (!member) return { status: 404, reason: reasonCode };
  const result = await auditPageIn(tx, {
    ...auditWindow(now),
    action: "changes/apply",
    status: { gte: 100, lte: 599 },
    changeAction: { in: [...memberChangeActions, ...projectChangeActions] },
    changeTicket: { is: { targetMemberId: memberRef, targetKind: { in: ["member", "project"] }, action: { in: [...memberChangeActions, ...projectChangeActions] } } },
  }, page);
  return {
    status: 200, reason: reasonCode, audit: { targetKind: "member" },
    data: { version: 1, asOf: now, memberRef, ...result },
  };
}
