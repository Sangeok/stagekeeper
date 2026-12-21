import { randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { consumeOtpIn } from "./otp";
import { digest } from "./proof";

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

export async function beginLogin(tx: DB, body: unknown, now: Date): Promise<Result> {
  const parsed = begin.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const operator = await tx.adminOperator.findUnique({ where: { githubId: parsed.data.githubId } });
  if (!operator?.active) return { status: 403 };
  const operatorId = operator.githubId;
  if (operator.retryAt && operator.retryAt > now) return { status: 429, operatorId };
  const token = random();
  await tx.adminSession.deleteMany({ where: { operatorId, OR: [{ verified: false }, { expiresAt: { lte: now } }] } });
  await tx.adminSession.create({
    data: { digest: digest(token), operatorId, touchedAt: now, expiresAt: new Date(now.getTime() + 5 * minute) },
  });
  return { status: 200, operatorId, data: { challenge: token } };
}
export async function verifyLogin(tx: DB, body: unknown, now: Date): Promise<Result> {
  const parsed = challenge.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const hash = digest(parsed.data.challenge);
  const pending = await tx.adminSession.findUnique({ where: { digest: hash }, include: { operator: true } });
  if (!pending || pending.verified || pending.expiresAt <= now || !pending.operator.active) return { status: 401 };
  const { operator, operatorId } = pending;
  const consumed = await tx.adminSession.deleteMany({ where: { digest: hash, verified: false } });
  if (!consumed.count) return { status: 401 };
  const otp = await consumeOtpIn(tx, operator, parsed.data.otp, now);
  if (otp !== "consumed") return {
    status: otp === "limited" ? 429 : otp === "unconfigured" ? 503 : 401,
    operatorId,
  };
  const token = random();
  await tx.adminSession.create({
    data: {
      digest: digest(token),
      operatorId,
      verified: true,
      touchedAt: now,
      expiresAt: new Date(now.getTime() + 480 * minute),
    },
  });
  return { status: 200, operatorId, data: { session: token } };
}
export async function activeSession(tx: DB, raw: string, now: Date, touch: boolean) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(raw)) return null;
  const hash = digest(raw);
  const row = await tx.adminSession.findUnique({ where: { digest: hash }, include: { operator: true } });
  if (!row?.verified) return null;
  if (!row.operator.active || row.expiresAt <= now || now.getTime() - row.touchedAt.getTime() >= idleTime) {
    await tx.adminSession.deleteMany({ where: { digest: hash } });
    return null;
  }
  if (touch && now.getTime() - row.touchedAt.getTime() >= minute)
    await tx.adminSession.update({ where: { digest: hash }, data: { touchedAt: now } });
  return row.operator;
}
