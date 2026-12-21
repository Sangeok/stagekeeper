import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { LocalOperationsTarget } from "./environment";
import type { OperationSample } from "./observation";

export const minuteMs = 60_000;
export const windowMs = 5 * minuteMs;
export const retentionMs = 90 * 24 * 60 * minuteMs;

export async function operationsDatabaseIn(tx: Prisma.TransactionClient, target: LocalOperationsTarget): Promise<string | null> {
  const [actual] = await tx.$queryRaw<{ database: string; address: string | null; port: number | null }[]>`
    SELECT current_database()::text AS database, host(inet_server_addr()) AS address, inet_server_port() AS port
  `;
  if (actual?.database !== target.database) return null;
  return `${actual.address}:${actual.port}/${actual.database}`;
}

export async function recordOperation(db: PrismaClient, target: LocalOperationsTarget, sample: OperationSample): Promise<string | null> {
  return db.$transaction(async tx => {
    const database = await operationsDatabaseIn(tx, target);
    if (!database) return null;
    const { area, outcome, ceilingMs, pluginVersion, elapsedMs, endedAt } = sample;
    const minute = new Date(Math.floor(endedAt.getTime() / minuteMs) * minuteMs);
    await tx.$executeRaw`
      INSERT INTO "OpsBucket" ("minute", "area", "outcome", "ceilingMs", "pluginVersion", "count", "elapsedMs", "firstAt", "lastAt")
      VALUES (${minute}, ${area}, ${outcome}, ${ceilingMs}, ${pluginVersion}, 1, ${BigInt(elapsedMs)}, ${endedAt}, ${endedAt})
      ON CONFLICT ("minute", "area", "outcome", "ceilingMs", "pluginVersion") DO UPDATE SET
        "count" = "OpsBucket"."count" + 1,
        "elapsedMs" = "OpsBucket"."elapsedMs" + EXCLUDED."elapsedMs",
        "firstAt" = LEAST("OpsBucket"."firstAt", EXCLUDED."firstAt"),
        "lastAt" = GREATEST("OpsBucket"."lastAt", EXCLUDED."lastAt")
    `;
    return database;
  });
}

export async function pruneOperationsIn(tx: Prisma.TransactionClient, now: Date) {
  const cutoff = new Date(now.getTime() - retentionMs);
  const buckets = await tx.opsBucket.deleteMany({ where: { minute: { lt: cutoff } } });
  const incidents = await tx.opsIncident.deleteMany({
    where: {
      resolvedAt: { lt: cutoff },
      AND: [
        { notices: { some: { kind: "opened", deliveredAt: { not: null }, receipt: { isNot: null } } } },
        { notices: { some: { kind: "resolved", deliveredAt: { not: null }, receipt: { isNot: null } } } },
      ],
    },
  });
  return { buckets: buckets.count, incidents: incidents.count };
}
