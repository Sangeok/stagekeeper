import { randomUUID } from "node:crypto";
import type { Prisma, ServiceDisplayKey, ServiceNotice, ServiceNoticeSurface } from "@/generated/prisma/client";
import {
  guidanceSwitch, isServiceDisplayValue, overlappingNoticeSurfaces, readServiceDisplaySettingIn,
  serviceNoticeStateAt, serviceNoticeWindow,
} from "@/server/operations/api";
import { canChange, type ChangeContext } from "./change-context";
import { displayActions, noticeActions } from "./guidance-policy";
import { allowsChange, type ChangePlan, type GuidanceIntent, type NoticeImpact } from "./settings-policy";

type DB = Prisma.TransactionClient;
type Publication = Extract<GuidanceIntent, { action: "notice_publish" }>;

export function availableNoticeActions(context: ChangeContext) {
  return activeGuidance(context) ? noticeActions.filter(action => allowedAction(action, context)) : [];
}

export function availableDisplayActions(context: ChangeContext) {
  return activeGuidance(context) ? displayActions.filter(action => allowedAction(action, context)) : [];
}

function activeGuidance(context: ChangeContext) {
  return canChange(context) && guidanceSwitch();
}

function allowedAction(action: GuidanceIntent["action"], context: ChangeContext) {
  return context.actions.includes(action) && allowsChange(context.actor.permissions, action);
}

export async function readMaintenanceLeadIn(tx: DB) {
  const { value, revision } = await readServiceDisplaySettingIn(tx, "maintenance_lead");
  return { value, revision };
}

async function lockSettingIn(tx: DB, key: ServiceDisplayKey) {
  await tx.$queryRaw`SELECT key FROM "ServiceDisplaySetting" WHERE key = ${key}::"ServiceDisplayKey" FOR UPDATE`;
}

export async function lockGuidanceChangeIn(tx: DB, intent: GuidanceIntent) {
  if ("noticeRef" in intent) {
    await tx.$queryRaw`SELECT id FROM "ServiceNotice" WHERE id = ${intent.noticeRef}::uuid FOR UPDATE`;
  } else if ("key" in intent) {
    await lockSettingIn(tx, intent.key);
  } else if (intent.kind === "maintenance") {
    await lockSettingIn(tx, "maintenance_lead");
  }
}

type NoticeWindow = { visibleFrom: Date; startsAt: Date; endsAt: Date };

async function overlapsIn(tx: DB, surface: ServiceNoticeSurface, window: NoticeWindow) {
  return !!await tx.serviceNotice.findFirst({
    where: {
      closedAt: null, surface: { in: [...overlappingNoticeSurfaces(surface)] },
      visibleFrom: { lt: window.endsAt }, endsAt: { gt: window.visibleFrom },
    },
    select: { id: true },
  });
}

function surfaceCount(surface: ServiceNoticeSurface) {
  return surface === "both" ? 2 : 1;
}

async function planPublicationIn(tx: DB, intent: Publication, { actor, now }: ChangeContext): Promise<ChangePlan> {
  const lead = intent.kind === "maintenance" ? await readMaintenanceLeadIn(tx) : { value: "lead_at_start" as const, revision: 0 };
  const requested = {
    kind: intent.kind, startsAt: intent.startsAt === null ? null : new Date(intent.startsAt), endsAt: new Date(intent.endsAt),
  };
  const window = serviceNoticeWindow(requested, lead.value, now);
  if (!window || await overlapsIn(tx, intent.surface, window)) return { status: 409 };
  const after = serviceNoticeStateAt({ ...window, closure: null }, now);
  const impact: NoticeImpact = {
    kind: "notice", noticeRef: null, noticeKind: intent.kind, surface: intent.surface, title: intent.title, message: intent.message,
    visibleFrom: window.visibleFrom <= now ? null : window.visibleFrom,
    startsAt: requested.startsAt === null ? null : window.startsAt, endsAt: window.endsAt,
    before: "absent", after, affected: surfaceCount(intent.surface),
  };
  return {
    status: 200, impact, state: lead,
    validUntil: after === "scheduled" ? window.visibleFrom : after === "upcoming" ? window.startsAt : window.endsAt,
    async applyIn(db, at) {
      const actual = serviceNoticeWindow(requested, lead.value, at);
      if (!actual) return false;
      const created = await db.serviceNotice.createMany({
        data: {
          id: randomUUID(), kind: intent.kind, surface: intent.surface, title: intent.title, message: intent.message,
          ...actual, createdAt: at, createdBy: actor.githubId,
        },
        skipDuplicates: true,
      });
      if (created.count === 1) return true;
      if (await overlapsIn(db, intent.surface, actual)) return false;
      throw new Error("Notice creation failed");
    },
  };
}

function noticeImpact(notice: ServiceNotice, before: NoticeImpact["before"], after: NoticeImpact["after"]): NoticeImpact {
  return {
    kind: "notice", noticeRef: notice.id, noticeKind: notice.kind, surface: notice.surface, title: notice.title, message: notice.message,
    visibleFrom: notice.visibleFrom, startsAt: notice.startsAt, endsAt: notice.endsAt, before, after, affected: surfaceCount(notice.surface),
  };
}

async function planNoticeClosureIn(
  tx: DB, intent: Extract<GuidanceIntent, { action: "notice_cancel" | "notice_end" }>, { actor, now }: ChangeContext,
): Promise<ChangePlan> {
  const notice = await tx.serviceNotice.findUnique({ where: { id: intent.noticeRef } });
  if (!notice) return { status: 404 };
  const before = serviceNoticeStateAt(notice, now);
  const after = intent.action === "notice_cancel" ? "cancelled" : "ended";
  if (after === "cancelled" ? before !== "scheduled" && before !== "upcoming" : before !== "live") return { status: 409 };
  return {
    status: 200,
    impact: noticeImpact(notice, before, after),
    state: [notice.createdAt, notice.createdBy],
    validUntil: before === "scheduled" ? notice.visibleFrom : before === "upcoming" ? notice.startsAt : notice.endsAt,
    async applyIn(db, at) {
      const update = await db.serviceNotice.updateMany({
        where: { id: notice.id, closure: null }, data: { closure: after, closedAt: at, closedBy: actor.githubId },
      });
      return update.count === 1;
    },
  };
}

async function planDisplayChangeIn(
  tx: DB, intent: Extract<GuidanceIntent, { action: "setting_update" | "setting_restore" }>,
): Promise<ChangePlan> {
  const { key, revision } = intent;
  const current = await readServiceDisplaySettingIn(tx, key);
  const next = intent.action === "setting_update" ? intent.value : current.previousValue;
  if (current.revision !== revision || revision === 2147483647 || next === null || next === current.value || !isServiceDisplayValue(key, next))
    return { status: 409 };
  return {
    status: 200, impact: { kind: "setting", key, before: current.value, after: next, revision, affected: 1 },
    state: [current.previousValue, current.updatedAt],
    async applyIn(db, at) {
      const data = { value: next, previousValue: current.value, revision: revision + 1, updatedAt: at };
      const updated = revision === 0
        ? await db.serviceDisplaySetting.createMany({ data: { key, ...data }, skipDuplicates: true })
        : await db.serviceDisplaySetting.updateMany({ where: { key, revision }, data });
      return updated.count === 1;
    },
  };
}

export function planGuidanceChangeIn(tx: DB, intent: GuidanceIntent, context: ChangeContext) {
  if ("key" in intent) return planDisplayChangeIn(tx, intent);
  if ("noticeRef" in intent) return planNoticeClosureIn(tx, intent, context);
  return planPublicationIn(tx, intent, context);
}
