import { randomUUID } from "node:crypto";
import type { AdminOperator, Prisma, PrismaClient } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "@/server/database-clock";
import {
  confirmedFirstOperator, firstOperatorRequest, firstOperatorTarget, type FirstOperatorRequest,
} from "./first-operator-input";
import { otpCredentials, otpReady } from "./otp";
import { matchesSettingsDatabase } from "./settings-environment";

type DB = Prisma.TransactionClient;
const permissions = ["members.list", "members.read"];
const auditActions = {
  register: "operator/rehearsal/register",
  activate: "operator/rehearsal/activate",
  revoke: "operator/rehearsal/revoke",
};
const auditReason = "local_first_operator_rehearsal";
type State = "absent" | "inactive" | "active";
type Result =
  | { status: "denied" | "conflict" | "failed" }
  | { status: "ready" | "applied"; state: State | "revoked"; revision: number | null; sessions: number };

function ownPermissions(operator: AdminOperator) {
  return operator.permissions.length === permissions.length
    && permissions.every(permission => operator.permissions.includes(permission));
}

async function ownRegistration(tx: DB, targetId: number) {
  const events = await tx.adminAccessLog.findMany({
    where: {
      action: { in: Object.values(auditActions) }, targetKind: "operator", targetOperatorId: targetId,
      reason: auditReason, operatorId: null, status: 200,
    },
    select: { action: true, before: true, after: true, affected: true },
  });
  const registrations = events.filter(event => event.action === auditActions.register
    && event.before === "absent" && event.after === "inactive" && event.affected === 0).length;
  const activations = events.filter(event => event.action === auditActions.activate
    && event.before === "inactive" && event.after === "active" && event.affected === 0).length;
  const revocations = events.filter(event => event.action === auditActions.revoke
    && (event.before === "active" || event.before === "inactive") && event.after === "revoked"
    && event.affected !== null && event.affected >= 0).length;
  return { registrations, activations, revocations, valid: registrations + activations + revocations === events.length };
}

async function firstOperatorIn(tx: DB, request: FirstOperatorRequest): Promise<Result> {
  const { action, operatorId, apply } = request;
  if (action !== "revoke" && await tx.user.count({ where: { githubId: operatorId } })) return { status: "denied" };
  const operator = await tx.adminOperator.findUnique({ where: { githubId: operatorId } });
  const revision = operator?.revision ?? null;
  if (apply && apply.expectedRevision !== revision) return { status: "conflict" };
  const state = operator ? operator.active ? "active" : "inactive" : "absent";
  const sessions = await tx.adminSession.count({ where: { operatorId } });
  const history = await ownRegistration(tx, operatorId);
  if (!history.valid) return { status: "conflict" };
  if (action === "register") {
    if (operator || history.registrations || history.activations || history.revocations
      || await tx.adminOperator.count() || await tx.adminSession.count()) return { status: "conflict" };
  } else {
    if (!operator || !ownPermissions(operator) || history.registrations !== 1 || history.revocations
      || !(operator.active && revision === 1 && history.activations === 1
        || !operator.active && revision === 0 && history.activations === 0)) return { status: "conflict" };
    if (action === "activate") {
      if (operator.active || sessions || operator.lastStep !== -1 || operator.failures !== 0 || operator.retryAt !== null
        || await tx.adminOperator.count() !== 1) return { status: "conflict" };
      if (!otpReady(otpCredentials(), operatorId)) return { status: "denied" };
    }
  }
  if (!apply) return { status: "ready", state, revision, sessions };
  const nextState = action === "register" ? "inactive" : action === "activate" ? "active" : "revoked";
  if (action === "register") {
    await tx.adminOperator.create({ data: { githubId: operatorId, active: false, permissions, revision: 0 } });
  } else {
    if (!operator) return { status: "conflict" };
    await tx.adminOperator.update({
      where: { githubId: operatorId, revision: operator.revision },
      data: { active: action === "activate", revision: { increment: 1 } },
    });
    if (action === "revoke") await tx.adminSession.deleteMany({ where: { operatorId } });
  }
  await tx.adminAccessLog.create({
    data: {
      requestId: randomUUID(), operatorId: null, action: auditActions[action], reason: auditReason,
      status: 200, at: await readDatabaseClockIn(tx), targetKind: "operator", targetOperatorId: operatorId,
      before: state, after: nextState, affected: action === "revoke" ? sessions : 0,
    },
  });
  return { status: "applied", state: nextState, revision: revision === null ? 0 : revision + 1, sessions };
}

export async function runLocalFirstOperator(db: PrismaClient, input: unknown): Promise<Result> {
  const parsed = firstOperatorRequest.safeParse(input);
  if (!parsed.success || !confirmedFirstOperator(parsed.data)) return { status: "denied" };
  const target = firstOperatorTarget(parsed.data.operatorId);
  if (!target) return { status: "denied" };
  try {
    return await db.$transaction(async tx => {
      const current = firstOperatorTarget(parsed.data.operatorId);
      if (!current || current.url.href !== target.url.href) return { status: "denied" };
      const [database] = await tx.$queryRaw<{ name: string; host: string | null; port: number | null; role: string }[]>`
        SELECT current_database()::text AS name, host(inet_server_addr()) AS host,
          inet_server_port() AS port, current_user::text AS role
      `;
      if (!matchesSettingsDatabase(current.name, current.url, database, current.githubActions)
        || database?.role !== target.role) return { status: "denied" };
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('stagekeeper.admin.operators'))`;
      return firstOperatorIn(tx, parsed.data);
    }, { isolationLevel: "ReadCommitted", timeout: 7500 });
  } catch {
    return { status: "failed" };
  }
}
