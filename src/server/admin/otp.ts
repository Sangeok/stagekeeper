import type { AdminOperator, Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { matchesCode, validOtpSecret } from "./proof";

type OtpOperator = Pick<AdminOperator, "githubId" | "lastStep" | "failures" | "retryAt">;
export type OtpCredentials = Readonly<Record<string, string>>;
const keysSchema = z.record(z.string(), z.string());
const stepMs = 30_000;

export function otpCredentials(): OtpCredentials {
  try {
    return keysSchema.safeParse(JSON.parse(process.env.ADMIN_OTP_KEYS ?? "{}")).data ?? {};
  } catch {
    return {};
  }
}

export function otpReady(keys: OtpCredentials, operatorId: number) {
  return validOtpSecret(keys[String(operatorId)] ?? "");
}

export function nextOtpAt(lastStep: number, now: Date) {
  return new Date(Math.max(now.getTime(), (lastStep + 1) * stepMs));
}

export async function consumeOtpIn(
  tx: Prisma.TransactionClient,
  operator: OtpOperator,
  otp: string,
  now: Date,
  keys = otpCredentials(),
) {
  if (operator.retryAt && operator.retryAt > now) return "limited";
  const secret = keys[String(operator.githubId)];
  if (!secret) return "unconfigured";
  const current = Math.floor(now.getTime() / stepMs);
  const step = [current, current - 1].find(value => value > operator.lastStep && matchesCode(secret, otp, value));
  const where = { githubId: operator.githubId, active: true };
  if (step === undefined) {
    const failures = operator.failures + 1;
    const limited = failures >= 5;
    await tx.adminOperator.update({
      where,
      data: { failures: limited ? 0 : failures, retryAt: limited ? new Date(now.getTime() + 300_000) : null },
    });
    return limited ? "limited" : "invalid";
  }
  const result = await tx.adminOperator.updateMany({
    where: { ...where, lastStep: { lt: step } },
    data: { lastStep: step, failures: 0, retryAt: null },
  });
  return result.count ? "consumed" : "invalid";
}
