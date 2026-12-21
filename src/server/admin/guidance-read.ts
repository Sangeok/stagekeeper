import type { Prisma } from "@/generated/prisma/client";
import { guidanceSwitch, isServiceDisplayValue, isServiceNoticeText, readServiceDisplaySettingIn, serviceNoticeStateAt } from "@/server/operations/api";
import { z } from "zod";
import type { ChangeContext } from "./change-context";
import { availableDisplayActions, availableNoticeActions, readMaintenanceLeadIn } from "./guidance-changes";
import { displaySettingKey, guidanceHistoryMs, noticeStates } from "./guidance-policy";
import { allowedChangeReason, operatorIdSchema, pageSize, resolvedPage } from "./settings-policy";

const page = z.number().int().min(1).max(1_000_000);
const noticeFilter = z.enum(["all", ...noticeStates]);
const noticeQuery = z.strictObject({ page, filter: noticeFilter });
const settingQuery = z.strictObject({ page });

function statusFilter(filter: z.infer<typeof noticeFilter>, now: Date): Prisma.ServiceNoticeWhereInput {
  switch (filter) {
    case "scheduled": return { closure: null, visibleFrom: { gt: now } };
    case "upcoming": return { closure: null, visibleFrom: { lte: now }, startsAt: { gt: now } };
    case "live": return { closure: null, startsAt: { lte: now }, endsAt: { gt: now } };
    case "expired": return { closure: null, endsAt: { lte: now } };
    case "ended": return { closure: "ended" };
    case "cancelled": return { closure: "cancelled" };
    case "all": return {};
  }
}

export async function readNoticesIn(tx: Prisma.TransactionClient, body: unknown, context: ChangeContext) {
  const parsed = noticeQuery.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const { now } = context;
  const { filter } = parsed.data;
  const where = { createdAt: { gte: new Date(now.getTime() - guidanceHistoryMs), lte: now }, ...statusFilter(filter, now) };
  const total = await tx.serviceNotice.count({ where });
  const currentPage = resolvedPage(parsed.data.page, total);
  const records = await tx.serviceNotice.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (currentPage - 1) * pageSize, take: pageSize,
  });
  const entries = records.map(row => {
    const state = serviceNoticeStateAt(row, now);
    if (filter !== "all" && state !== filter || !isServiceNoticeText(row.title, 72) || !isServiceNoticeText(row.message, 280))
      throw new Error("Invalid notice data");
    return {
      noticeRef: row.id, kind: row.kind, surface: row.surface, title: row.title, message: row.message,
      visibleFrom: row.visibleFrom, startsAt: row.startsAt, endsAt: row.endsAt, state,
      createdAt: row.createdAt, createdBy: row.createdBy, closedAt: row.closedAt, closedBy: row.closedBy,
    };
  });
  return { status: 200, data: {
    version: 1, asOf: now, enabled: guidanceSwitch(), availableActions: availableNoticeActions(context),
    filter, page: currentPage, pageSize, total, maintenanceLead: (await readMaintenanceLeadIn(tx)).value, entries,
  } };
}

export async function readDisplaySettingsIn(tx: Prisma.TransactionClient, body: unknown, context: ChangeContext) {
  const parsed = settingQuery.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const { now } = context;
  const settings = await Promise.all(displaySettingKey.options.map(key => readServiceDisplaySettingIn(tx, key)));
  const where = {
    action: "changes/apply", changeAction: { in: ["setting_update", "setting_restore"] },
    targetKind: "setting", status: 200, replayed: false,
    at: { gte: new Date(now.getTime() - guidanceHistoryMs), lte: now },
  };
  const total = await tx.adminAccessLog.count({ where });
  const currentPage = resolvedPage(parsed.data.page, total);
  const history = await tx.adminAccessLog.findMany({
    where, orderBy: [{ at: "desc" }, { requestId: "desc" }], skip: (currentPage - 1) * pageSize, take: pageSize,
    select: { at: true, operatorId: true, changeAction: true, reason: true, before: true, after: true },
  });
  const entries = history.map(row => {
    const { at, operatorId, changeAction: action, reason: reasonCode, before, after } = row;
    const key = displaySettingKey.options.find(key => isServiceDisplayValue(key, before) && isServiceDisplayValue(key, after));
    if (!key || before === after || !operatorIdSchema.safeParse(operatorId).success
      || (action !== "setting_update" && action !== "setting_restore") || !reasonCode || !allowedChangeReason(action, reasonCode))
      throw new Error("Invalid display setting history");
    return { at, operatorId, key, action, reasonCode, before, after };
  });
  return { status: 200, data: {
    version: 1, asOf: now, enabled: guidanceSwitch(), availableActions: availableDisplayActions(context),
    settings, page: currentPage, pageSize, total, entries,
  } };
}
