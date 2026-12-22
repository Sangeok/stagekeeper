import { createHmac, randomUUID } from "node:crypto";
import type { AdminChangeTicket, Prisma } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "@/server/database-clock";
import { guidanceSwitch } from "@/server/operations/api";
import { canChange, type ChangeContext } from "./change-context";
import { lockGuidanceChangeIn, planGuidanceChangeIn } from "./guidance-changes";
import { isGuidanceAction } from "./guidance-policy";
import { lockMemberChangeIn, planMemberChangeIn } from "./member-access";
import { locallyEnabledMemberDeletion } from "./member-deletion";
import { consumeOtpIn, nextOtpAt } from "./otp";
import { lockProjectChangeIn, planProjectChangeIn } from "./project-controls";
import { planOperatorChangeIn } from "./operator-settings";
import { digest } from "./proof";
import { validAdminSessions } from "./session";
import {
  allowsChange, applySchema, auditSummary, changeActions, changeActionSchema, previewSchema, statusSchema, type ChangeInput,
} from "./settings-policy";

type DB = Prisma.TransactionClient;
type TicketResult = Pick<AdminChangeTicket, "id" | "action" | "state" | "appliedAt" | "affected">;
type ChangeAudit = Pick<AdminChangeTicket, "targetKind" | "targetOperatorId" | "before" | "after" | "affected"> & {
  changeTicketId: string;
  changeAction: string;
  replayed: boolean;
};

export type SettingsOutcome = { status: number; data?: unknown; subject?: string; audit?: Partial<ChangeAudit>; auditAt?: Date; reason?: string };

function resultData(ticket: TicketResult, now: Date, replayed = false) {
  const applied = ticket.state === "applied";
  return {
    version: 1, asOf: now, requestId: ticket.id, action: ticket.action, state: ticket.state,
    appliedAt: applied ? ticket.appliedAt : null, affected: applied ? ticket.affected : null, replayed,
  };
}

function signedSession(context: ChangeContext) {
  return digest("stagekeeper-admin-change-session:" + context.sessionDigest);
}

function ticketProof(context: ChangeContext, requestId: string, purpose: "intent" | "state", values: unknown[]) {
  return createHmac("sha256", context.changeKey).update(JSON.stringify([purpose, requestId, ...values])).digest("hex");
}

function intentProof(context: ChangeContext, requestId: string, input: ChangeInput) {
  return ticketProof(context, requestId, "intent", [input.intent, input.reasonCode]);
}

export function hasChangePermission(permissions: readonly string[]) {
  return changeActions.some(action => allowsChange(permissions, action));
}

type Intent = ChangeInput["intent"];

function changeEnabled(intent: Intent, context: ChangeContext) {
  return canChange(context) && context.actions.includes(intent.action)
    && (!("memberRef" in intent) || context.owner || context.memberRefs.has(intent.memberRef))
    && (intent.action !== "member_delete" || locallyEnabledMemberDeletion(context, intent.memberRef))
    && (!isGuidanceAction(intent.action) || guidanceSwitch());
}

async function validSessionIn(tx: DB, context: ChangeContext, now: Date) {
  return !!await tx.adminSession.findFirst({
    where: { digest: context.sessionDigest, operatorId: context.actor.githubId, ...validAdminSessions(now) },
    select: { digest: true },
  });
}

async function lockedChangeContextIn(tx: DB, intent: Intent, context: ChangeContext) {
  if ("operatorId" in intent) return context;
  if ("supportId" in intent) await lockProjectChangeIn(tx, intent);
  else if ("memberRef" in intent) await lockMemberChangeIn(tx, intent, context.now);
  else await lockGuidanceChangeIn(tx, intent);
  const now = await readDatabaseClockIn(tx);
  return await validSessionIn(tx, context, now) ? { ...context, now } : null;
}

function planChangeIn(tx: DB, intent: Intent, context: ChangeContext) {
  if ("supportId" in intent) return planProjectChangeIn(tx, intent, context);
  if ("memberRef" in intent) return planMemberChangeIn(tx, intent, context);
  if ("operatorId" in intent) return planOperatorChangeIn(tx, intent, context);
  return planGuidanceChangeIn(tx, intent, context);
}

function auditData(ticket: AdminChangeTicket, status: number, replayed = false): SettingsOutcome {
  return {
    status,
    reason: ticket.reasonCode,
    audit: {
      changeTicketId: ticket.id,
      changeAction: ticket.action,
      targetKind: ticket.targetKind,
      targetOperatorId: ticket.targetOperatorId,
      before: status === 200 ? auditSummary(ticket.action, ticket.before) : null,
      after: status === 200 ? auditSummary(ticket.action, ticket.after) : null,
      affected: status === 200 ? ticket.affected : null,
      replayed,
    },
  };
}

async function ownTicketIn(tx: DB, id: string, context: ChangeContext) {
  const ticket = await tx.adminChangeTicket.findUnique({ where: { id } });
  return ticket?.operatorId === context.actor.githubId && ticket.sessionProof === signedSession(context) ? ticket : null;
}

export async function previewChangeIn(tx: DB, body: unknown, context: ChangeContext): Promise<SettingsOutcome> {
  const parsed = previewSchema.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const { intent, reasonCode } = parsed.data;
  if (!allowsChange(context.actor.permissions, intent.action, context.owner) || !changeEnabled(intent, context)) return { status: 403 };
  const locked = await lockedChangeContextIn(tx, intent, context);
  if (!locked) return { status: 401 };
  const change = await planChangeIn(tx, intent, locked);
  if (change.status !== 200) return { status: change.status };
  const { impact, state } = change;
  const { now, actor } = locked;
  const otpReadyAt = locked.confirmationMode === "github" ? now : nextOtpAt(actor.lastStep, now);
  const availableUntil = isGuidanceAction(intent.action) ? change.validUntil : change.confirmationExpiresAt;
  if (availableUntil && (
    availableUntil <= otpReadyAt || locked.confirmationMode !== "github" && actor.retryAt && availableUntil <= actor.retryAt
  )) return { status: 409 };
  const requestId = randomUUID();
  const expiresAt = new Date(Math.min(now.getTime() + 300_000, change.confirmationExpiresAt?.getTime() ?? Infinity));
  await tx.adminChangeTicket.create({
    data: {
      id: requestId, operatorId: actor.githubId, sessionProof: signedSession(context),
      intentProof: intentProof(context, requestId, parsed.data), stateProof: ticketProof(context, requestId, "state", [state, impact]),
      action: intent.action, reasonCode, targetKind: impact.kind,
      targetOperatorId: impact.kind === "operator" ? impact.operatorId : null,
      targetMemberId: impact.kind === "member" || impact.kind === "project" ? impact.memberRef : null,
      before: impact.before, after: impact.after, affected: impact.affected,
      createdAt: now, expiresAt,
    },
  });
  return { status: 200,
    ...(impact.kind === "project" ? { subject: impact.supportId, audit: { targetKind: "project", changeTicketId: requestId, changeAction: intent.action } } : {}),
    data: {
    version: 1, asOf: now, requestId, expiresAt, otpReadyAt,
    ...(locked.confirmationMode ? { confirmationMode: locked.confirmationMode } : {}),
    action: intent.action, reasonCode, impact,
  } };
}

async function closeTicketIn(tx: DB, ticket: AdminChangeTicket, state: "expired" | "conflict") {
  if (ticket.state !== state) await tx.adminChangeTicket.update({ where: { id: ticket.id }, data: { state } });
  return auditData(ticket, state === "expired" ? 410 : 409);
}

export async function applyChangeIn(tx: DB, body: unknown, context: ChangeContext): Promise<SettingsOutcome> {
  const parsed = applySchema.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const { requestId, intent, otp } = parsed.data;
  if (context.confirmationMode === "github" ? otp !== undefined : otp === undefined) return { status: 400 };
  if (!allowsChange(context.actor.permissions, intent.action, context.owner)) return { status: 403 };
  const ticket = await ownTicketIn(tx, requestId, context);
  if (!ticket) return { status: 404 };
  if (ticket.intentProof !== intentProof(context, requestId, parsed.data)) return auditData(ticket, 409);
  if (!changeEnabled(intent, context)) return auditData(ticket, 403);

  if (ticket.state === "applied") {
    return { ...auditData(ticket, 200, true), data: resultData(ticket, context.now, true) };
  }
  if (ticket.state === "conflict") return auditData(ticket, 409);
  if (ticket.state === "expired" || ticket.expiresAt <= context.now) return closeTicketIn(tx, ticket, "expired");

  const locked = await lockedChangeContextIn(tx, intent, context);
  if (!locked) return auditData(ticket, 401);
  if (ticket.expiresAt <= locked.now) return closeTicketIn(tx, ticket, "expired");
  const change = await planChangeIn(tx, intent, locked);
  const now = "operatorId" in intent ? locked.now : await readDatabaseClockIn(tx);
  if (ticket.expiresAt <= now) return closeTicketIn(tx, ticket, "expired");
  if (change.status === 403) return auditData(ticket, 403);
  if (change.status !== 200 || ticketProof(context, requestId, "state", [change.state, change.impact]) !== ticket.stateProof) {
    return closeTicketIn(tx, ticket, "conflict");
  }

  if (change.validUntil && change.validUntil <= now) return closeTicketIn(tx, ticket, "conflict");
  if (!("operatorId" in intent) && !await validSessionIn(tx, locked, now)) return auditData(ticket, 401);
  const guidance = isGuidanceAction(intent.action);
  if (guidance) await tx.$executeRaw`SAVEPOINT admin_guidance_apply`;
  if (otp !== undefined) {
    const verification = await consumeOtpIn(tx, locked.actor, otp, now, locked.keys);
    if (verification !== "consumed") {
      return auditData(ticket, verification === "limited" ? 429 : verification === "invalid" ? 422 : 503);
    }
  }
  if (await change.applyIn(tx, now) === false) {
    if (!guidance) throw new Error("Change could not be applied");
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT admin_guidance_apply`;
    return closeTicketIn(tx, ticket, "conflict");
  }
  const applied = await tx.adminChangeTicket.update({
    where: { id: ticket.id, state: "prepared" }, data: { state: "applied", appliedAt: now },
  });
  return { ...auditData(applied, 200), data: resultData(applied, now), auditAt: now,
    ...(change.impact.kind === "project" ? { subject: change.impact.supportId } : {}), };
}

export async function readChangeStatusIn(tx: DB, body: unknown, context: ChangeContext): Promise<SettingsOutcome> {
  const parsed = statusSchema.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const ticket = await ownTicketIn(tx, parsed.data.requestId, context);
  if (!ticket) return { status: 404 };
  const action = changeActionSchema.safeParse(ticket.action);
  if (!action.success || !allowsChange(context.actor.permissions, action.data, context.owner)) return { status: 403 };
  const now = context.now;
  const state = ticket.state === "prepared" && ticket.expiresAt <= now ? "expired" : ticket.state;
  return { status: 200, data: resultData({ ...ticket, state }, now) };
}
