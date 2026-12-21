import { z } from "zod";
import { readDatabaseClockIn } from "@/server/database-clock";
import { lockProjectOwnerIn } from "@/server/projects/api";
import type { TransactionHost } from "@/server/projects/contracts";
import { readAccountUsageIn, resetVersionIn } from "./account-usage-query";

const selection = z.strictObject({
  passId: z.uuid(),
  resetAt: z.iso.datetime(),
  resetVersion: z.int().nonnegative(),
  percent: z.int().min(1).max(100),
  plan: z.enum(["free", "pro"]),
});

export async function redeemUsageReset(client: TransactionHost, userId: string, webSessionVersion: number, input: unknown) {
  const parsed = selection.safeParse(input);
  if (!parsed.success) return "invalid";
  const choice = parsed.data;
  return client.$transaction(async tx => {
    await lockProjectOwnerIn(tx, userId);
    const account = await tx.user.findUnique({
      where: { id: userId }, select: { restrictedAt: true, webSessionVersion: true },
    });
    if (!account || account.restrictedAt !== null || account.webSessionVersion !== webSessionVersion) return "changed" as const;
    const now = await readDatabaseClockIn(tx);
    const usage = await readAccountUsageIn(tx, userId, now);
    if (usage.resetAt?.toISOString() !== choice.resetAt || usage.plan !== choice.plan ||
      usage.percent !== choice.percent || await resetVersionIn(tx, userId) !== choice.resetVersion) return "changed" as const;

    const pass = await tx.usageResetPass.updateMany({
      where: {
        id: choice.passId, userId, usedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      data: { usedAt: now },
    });
    if (!pass.count) return "unavailable" as const;
    await tx.user.update({
      where: { id: userId },
      data: { usageRunCount: 0 },
    });
    return "redeemed" as const;
  });
}

const operatorGrant = z.strictObject({
  source: z.enum(["event", "compensation"]),
  requestId: z.uuid(),
  count: z.int().min(1).max(1000),
  expiresAt: z.iso.datetime({ precision: 3 }).nullable(),
});

export async function grantUsageResets(client: TransactionHost, userId: string, input: unknown) {
  const { source, requestId, count, expiresAt } = operatorGrant.parse(input);
  const grantKey = `operator:${requestId}`;
  return client.$transaction(async tx => {
    await lockProjectOwnerIn(tx, userId);
    const prior = await tx.usageResetPass.findMany({
      where: { userId, grantKey }, select: { source: true, expiresAt: true },
    });
    if (prior.length) {
      if (prior.length !== count || prior.some(pass =>
        pass.source !== source || (pass.expiresAt?.toISOString() ?? null) !== expiresAt
      )) throw new Error("This request ID was already used with different grant details.");
      return "duplicate" as const;
    }
    const issuedAt = await readDatabaseClockIn(tx);
    if (expiresAt && new Date(expiresAt) <= issuedAt) throw new Error("The expiry must be in the future.");
    await tx.usageResetPass.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        userId, source, grantKey, position: i + 1, issuedAt, expiresAt,
      })),
    });
    return "granted" as const;
  });
}
