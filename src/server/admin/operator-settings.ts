import type { Prisma } from "@/generated/prisma/client";
import { canChange, type ChangeContext } from "./change-context";
import { otpReady } from "./otp";
import { digest } from "./proof";
import { validAdminSessions } from "./session";
import {
  assignableRoles, containsPermissions, manageOperators, operatorChangeActions, operatorListSchema, operatorRole,
  pageSize, resolvedPage, rolePermissions, type ChangePlan, type OperatorIntent,
} from "./settings-policy";

type DB = Prisma.TransactionClient;

function sessionRef(requester: string, target: string) {
  return digest("stagekeeper-admin-operator-session:" + requester + ":" + target).slice(0, 32);
}

function manageable(context: ChangeContext, operatorId: number, permissions: readonly string[]) {
  return context.operatorIds.has(operatorId) && containsPermissions(context.actor.permissions, permissions);
}

export async function readOperatorsIn(tx: DB, body: unknown, context: ChangeContext) {
  const input = operatorListSchema.safeParse(body);
  if (!input.success) return { status: 400 };
  const { now, actor, keys, operatorIds, sessionDigest } = context;
  const where = { githubId: { gt: 0 } };
  const total = await tx.adminOperator.count({ where });
  const page = resolvedPage(input.data.page, total);
  const rows = await tx.adminOperator.findMany({
    where,
    orderBy: { githubId: "asc" },
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      githubId: true, active: true, permissions: true,
      sessions: {
        where: validAdminSessions(now),
        select: { digest: true, touchedAt: true, expiresAt: true },
      },
    },
  });
  const candidateIds = [...operatorIds].filter(id => id !== actor.githubId && otpReady(keys, id));
  const registered = await tx.adminOperator.findMany({
    where: { githubId: { in: candidateIds } },
    select: { githubId: true, active: true, permissions: true },
  });
  const existing = new Map(registered.map(row => [row.githubId, row]));
  const candidates = candidateIds.filter(id => {
    const row = existing.get(id);
    return !row || !row.active && manageable(context, id, row.permissions);
  }).sort((a, b) => a - b);
  const operators = rows.map(row => {
    const sessions = row.active ? row.sessions.map(session => ({
      sessionRef: sessionRef(sessionDigest, session.digest),
      current: session.digest === sessionDigest,
      touchedAt: session.touchedAt,
      expiresAt: session.expiresAt,
    })) : [];
    sessions.sort((a, b) => b.touchedAt.getTime() - a.touchedAt.getTime() || a.sessionRef.localeCompare(b.sessionRef));
    return {
      operatorId: row.githubId,
      active: row.active,
      role: operatorRole(row.permissions),
      credentialReady: row.githubId === actor.githubId && context.confirmationMode === "github" || otpReady(keys, row.githubId),
      manageable: row.githubId !== actor.githubId && canChange(context) && manageable(context, row.githubId, row.permissions),
      sessionCount: sessions.length,
      sessions: sessions.slice(0, 10),
    };
  });
  const availableActions = canChange(context) ? operatorChangeActions.filter(action => context.actions.includes(action)) : [];
  return { status: 200, data: {
    version: 1, asOf: now, currentOperatorId: actor.githubId, availableActions,
    assignableRoles: assignableRoles(actor.permissions).filter(role => !context.owner || role !== "admin"), candidates, operators, page, pageSize, total,
  } };
}

async function hasAnotherLoginManagerIn(tx: DB, context: ChangeContext, target: number) {
  if (context.owner && context.actor.githubId !== target) return true;
  const eligible = [...context.operatorIds].filter(id => id !== target && otpReady(context.keys, id));
  return !!await tx.adminOperator.findFirst({
    where: { githubId: { in: eligible }, active: true, permissions: { has: manageOperators } },
    select: { githubId: true },
  });
}

export async function planOperatorChangeIn(tx: DB, intent: OperatorIntent, context: ChangeContext): Promise<ChangePlan> {
  const { action, operatorId } = intent;
  if (!context.operatorIds.has(operatorId) || operatorId === context.actor.githubId && action !== "operator_session_end")
    return { status: 403 };
  const target = await tx.adminOperator.findUnique({ where: { githubId: operatorId } });
  if (target && !manageable(context, operatorId, target.permissions)) return { status: 403 };
  if (!target && action !== "operator_register") return { status: 404 };
  if (action === "operator_register" ? target?.active : !target?.active) return { status: 409 };

  const sessions = target?.active
    ? await tx.adminSession.findMany({
      where: { operatorId, ...validAdminSessions(context.now) },
      select: { digest: true },
      orderBy: { digest: "asc" },
    })
    : [];
  if (intent.action === "operator_session_end") {
    const selected = sessions.find(session => sessionRef(context.sessionDigest, session.digest) === intent.sessionRef);
    if (!selected) return { status: 404 };
    if (selected.digest === context.sessionDigest) return { status: 403 };
    return {
      status: 200,
      impact: { kind: "operator", operatorId, before: "active", after: "ended", affected: 1 },
      state: [target?.revision, selected.digest],
      async applyIn(db) {
        await db.adminSession.delete({ where: { digest: selected.digest } });
      },
    };
  }

  const nextPermissions = intent.action === "operator_revoke" ? null : rolePermissions[intent.role];
  if (context.owner && "role" in intent && intent.role === "admin") return { status: 403 };
  if (nextPermissions && (!containsPermissions(context.actor.permissions, nextPermissions) || !otpReady(context.keys, operatorId)))
    return { status: 403 };
  const before = target?.active ? operatorRole(target.permissions) : target ? "inactive" : "absent";
  const after = intent.action === "operator_revoke" ? "inactive" : intent.role;
  if (before === after) return { status: 409 };
  const removesManager = target?.active && target.permissions.includes(manageOperators) && !nextPermissions?.includes(manageOperators);
  if (removesManager && !await hasAnotherLoginManagerIn(tx, context, operatorId)) return { status: 409 };
  return {
    status: 200,
    impact: { kind: "operator", operatorId, before, after, affected: sessions.length },
    state: [target?.revision ?? null, target?.active ?? null, target?.permissions.toSorted() ?? [], sessions.map(row => row.digest)],
    async applyIn(db) {
      if (target) {
        await db.adminOperator.update({
          where: { githubId: operatorId, revision: target.revision },
          data: { active: nextPermissions !== null, permissions: nextPermissions ?? undefined, revision: { increment: 1 } },
        });
        await db.adminSession.deleteMany({ where: { operatorId } });
      } else if (nextPermissions) {
        await db.adminOperator.create({ data: { githubId: operatorId, active: true, permissions: nextPermissions, revision: 1 } });
      }
    },
  };
}
