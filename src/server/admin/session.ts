import { randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { consumeOtpIn } from "./otp";
import { digest } from "./proof";
import type { OwnerSessionScope } from "./owner-policy";

type DB = Prisma.TransactionClient;
type Result = { status: number; operatorId?: number; data?: unknown };
const begin = z.strictObject({ githubId: z.number().int().positive().max(2147483647) });
const challenge = z.strictObject({
  challenge: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
  otp: z.string().regex(/^\d{6}$/),
});
const random = () => randomBytes(32).toString("base64url");
const minute = 60000;
const idleTime = 30 * minute;

export function validAdminSessions(now: Date) {
  return { verified: true, expiresAt: { gt: now }, touchedAt: { gt: new Date(now.getTime() - idleTime) } };
}

function sessionHash(raw: string, operatorId: number, scope: OwnerSessionScope) {
  return scope?.githubId === operatorId ? scope.prefix && scope.prefix + digest(raw) : digest(raw);
}

async function findSession(tx: DB, raw: string, scope: OwnerSessionScope) {
  const hash = digest(raw);
  const row = scope?.prefix && await tx.adminSession.findUnique({ where: { digest: scope.prefix + hash }, include: { operator: true } });
  if (row && row.operatorId === scope?.githubId) return row;
  const legacy = await tx.adminSession.findUnique({ where: { digest: hash }, include: { operator: true } });
  return legacy && (!scope || scope.candidates.has(legacy.operatorId)) ? legacy : null;
}

async function issueSession(tx: DB, operatorId: number, scope: OwnerSessionScope, now: Date, verified: boolean): Promise<Result> {
  const token = random();
  const hash = sessionHash(token, operatorId, scope);
  if (!hash) return { status: 403, operatorId };
  await tx.adminSession.create({ data: {
    digest: hash, operatorId, verified, touchedAt: now,
    expiresAt: new Date(now.getTime() + (verified ? 480 : 5) * minute),
  } });
  return { status: 200, operatorId, data: verified ? { session: token } : { challenge: token } };
}

export async function beginLogin(tx: DB, body: unknown, now: Date, scope: OwnerSessionScope): Promise<Result> {
  const parsed = begin.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const operator = await tx.adminOperator.findUnique({ where: { githubId: parsed.data.githubId } });
  if (!operator?.active) return { status: 403 };
  const operatorId = operator.githubId;
  const owner = scope?.githubId === operatorId;
  if (scope && !(owner ? scope.prefix : scope.candidates.has(operatorId))) return { status: 403, operatorId };
  const direct = owner && scope.authentication === "github";
  if (!direct && operator.retryAt && operator.retryAt > now) return { status: 429, operatorId };
  await tx.adminSession.deleteMany({ where: { operatorId, OR: [{ verified: false }, { expiresAt: { lte: now } }] } });
  return issueSession(tx, operatorId, scope, now, direct);
}
export async function verifyLogin(tx: DB, body: unknown, now: Date, scope: OwnerSessionScope): Promise<Result> {
  const parsed = challenge.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const pending = await findSession(tx, parsed.data.challenge, scope);
  if (!pending || pending.verified || pending.expiresAt <= now || !pending.operator.active) return { status: 401 };
  const { operator, operatorId } = pending;
  const consumed = await tx.adminSession.deleteMany({ where: { digest: pending.digest, verified: false } });
  if (!consumed.count) return { status: 401 };
  const otp = await consumeOtpIn(tx, operator, parsed.data.otp, now);
  if (otp !== "consumed") return {
    status: otp === "limited" ? 429 : otp === "unconfigured" ? 503 : 401,
    operatorId,
  };
  return issueSession(tx, operatorId, scope, now, true);
}
export async function activeSession(tx: DB, raw: string, now: Date, touch: boolean, scope: OwnerSessionScope) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(raw)) return null;
  const row = await findSession(tx, raw, scope);
  if (!row?.verified) return null;
  if (!row.operator.active || row.expiresAt <= now || now.getTime() - row.touchedAt.getTime() >= idleTime) {
    await tx.adminSession.deleteMany({ where: { digest: row.digest } });
    return null;
  }
  if (touch && now.getTime() - row.touchedAt.getTime() >= minute)
    await tx.adminSession.update({ where: { digest: row.digest }, data: { touchedAt: now } });
  return { operator: row.operator, sessionDigest: row.digest, owner: scope?.githubId === row.operatorId };
}
