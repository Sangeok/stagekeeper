import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { productionOwnerDatabase } from "@harness/app-core/operations/owner-config";
import { readDatabaseClockIn } from "@/server/database-clock";
import { hasOwnerPermissions, lockOwnerOperatorIn, ownerAccountAllowedIn, ownerConfiguration } from "./owner-policy";
import { otpCredentials, otpReady } from "./otp";
import { operatorIdSchema, rolePermissions } from "./settings-policy";

const registrationRequest = z.strictObject({
  action: z.enum(["register", "activate", "revoke", "rotate"]),
  githubId: operatorIdSchema,
  apply: z.strictObject({ expectedRevision: z.number().int().nonnegative().max(2147483647).nullable(), confirmation: z.string() }).optional(),
});
type RegistrationRequest = z.infer<typeof registrationRequest>;
type State = "absent" | "inactive" | "active";
type Result = { status: "denied" | "conflict" | "failed" } | {
  status: "ready" | "applied"; state: State; revision: number | null; sessions: number;
};

export function ownerRegistrationTarget(githubId: number) {
  const config = ownerConfiguration();
  const name = productionOwnerDatabase(process.env);
  if (!config || config.githubId !== githubId || !name) return null;
  const url = new URL(process.env.DATABASE_URL!);
  try {
    const role = decodeURIComponent(url.username);
    return role ? { ...config, name, url, role } : null;
  } catch {
    return null;
  }
}

function confirmed(request: RegistrationRequest, mode: "github" | "totp") {
  return !request.apply || request.apply.confirmation === [request.action, request.githubId, request.apply.expectedRevision ?? "absent", mode].join(":");
}

export function parseOwnerRegistrationArgs(args: string[]): RegistrationRequest | null {
  const [action, targetFlag, target, applyFlag, expectFlag, expected, confirmFlag, confirmation] = args;
  if (targetFlag !== "--target" || !/^[1-9]\d{0,9}$/.test(target ?? "")) return null;
  const request = { action, githubId: Number(target) };
  if (args.length === 3) return registrationRequest.safeParse(request).data ?? null;
  if (args.length !== 8 || applyFlag !== "--apply" || expectFlag !== "--expect" || confirmFlag !== "--confirm"
    || expected !== "absent" && !/^(?:0|[1-9]\d*)$/.test(expected)) return null;
  return registrationRequest.safeParse({ ...request, apply: {
    expectedRevision: expected === "absent" ? null : Number(expected), confirmation,
  } }).data ?? null;
}

async function registerOwnerIn(tx: Prisma.TransactionClient, request: RegistrationRequest, mode: "github" | "totp"): Promise<Result> {
  const { action, githubId, apply } = request;
  const actor = await lockOwnerOperatorIn(tx, githubId);
  const revision = actor?.revision ?? null;
  const state = actor ? actor.active ? "active" : "inactive" : "absent";
  const sessions = await tx.adminSession.count({ where: { operatorId: githubId } });
  if (apply && apply.expectedRevision !== revision) return { status: "conflict" };
  if (action === "register" ? actor !== null : actor === null) return { status: "conflict" };
  if (action === "activate" && state !== "inactive" || action === "rotate" && state !== "active"
    || action === "revoke" && state !== "active" && sessions === 0) return { status: "conflict" };
  if (action !== "revoke" && (!await ownerAccountAllowedIn(tx, githubId) || actor && !hasOwnerPermissions(actor)
    || mode === "totp" && !otpReady(otpCredentials(), githubId))) return { status: "denied" };
  if (!apply) return { status: "ready", state, revision, sessions };

  const active = action === "activate" || action === "rotate";
  const nextState = active ? "active" : "inactive";
  if (action === "register") {
    await tx.adminOperator.create({ data: { githubId, permissions: rolePermissions.admin, active: false, revision: 0 } });
  } else {
    await tx.adminOperator.update({
      where: { githubId, revision: revision! },
      data: { active, revision: { increment: 1 }, failures: 0, retryAt: null },
    });
  }
  await tx.adminSession.deleteMany({ where: { operatorId: githubId } });
  await tx.adminAccessLog.create({ data: {
    requestId: randomUUID(), action: `operator/owner/${action}`, operatorId: null, targetKind: "operator", targetOperatorId: githubId,
    reason: `owner_${mode}`, status: 200, at: await readDatabaseClockIn(tx), before: state, after: nextState, affected: sessions,
  } });
  return { status: "applied", state: nextState, revision: revision === null ? 0 : revision + 1, sessions };
}

export async function runOwnerRegistration(db: PrismaClient, input: unknown): Promise<Result> {
  const request = registrationRequest.safeParse(input);
  if (!request.success) return { status: "denied" };
  const target = ownerRegistrationTarget(request.data.githubId);
  if (!target || !confirmed(request.data, target.authentication)) return { status: "denied" };
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('stagekeeper.admin.operators'))`;
      const current = ownerRegistrationTarget(request.data.githubId);
      if (!current || current.url.href !== target.url.href || current.authentication !== target.authentication) return { status: "denied" };
      const [database] = await tx.$queryRaw<{ name: string; role: string }[]>`SELECT current_database()::text AS name, current_user::text AS role`;
      if (database?.name !== target.name || database.role !== target.role) return { status: "denied" };
      return registerOwnerIn(tx, request.data, target.authentication);
    }, { isolationLevel: "ReadCommitted", timeout: 7500 });
  } catch {
    return { status: "failed" };
  }
}
