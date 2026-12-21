import type { PrismaClient } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "@/server/database-clock";
import type { LocalOperationsTarget } from "./environment";
import { operationsDatabaseIn } from "./storage";

export const noticeBatchLimit = 50;

async function deliverNotice(db: PrismaClient, target: LocalOperationsTarget, noticeId: string) {
  return db.$transaction(async tx => {
    if (!await operationsDatabaseIn(tx, target)) return "skipped";
    const attempt = await tx.$executeRaw`
      UPDATE "OpsNotice" AS notice
      SET attempts = notice.attempts + 1
      WHERE notice.id = ${noticeId}::uuid AND notice."deliveredAt" IS NULL
        AND (notice.kind = 'opened' OR EXISTS (
          SELECT 1 FROM "OpsNotice" AS opened
          JOIN "OpsReceipt" AS receipt ON receipt."noticeId" = opened.id
          WHERE opened."incidentId" = notice."incidentId" AND opened.kind = 'opened' AND opened."deliveredAt" IS NOT NULL
        ))
    `;
    if (!attempt) return "skipped";

    await tx.$executeRaw`SAVEPOINT ops_receipt`;
    try {
      const receivedAt = await readDatabaseClockIn(tx);
      await tx.opsReceipt.create({ data: { noticeId, receivedAt } });
      await tx.opsNotice.update({ where: { id: noticeId }, data: { deliveredAt: receivedAt } });
      return "delivered";
    } catch {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT ops_receipt`;
      return "failed";
    }
  }, { isolationLevel: "ReadCommitted" });
}

export async function deliverOperationNotices(db: PrismaClient, target: LocalOperationsTarget) {
  const attempted = new Set<string>();
  let delivered = 0;
  let failed = 0;
  while (attempted.size < noticeBatchLimit) {
    const pending = await db.$transaction(async tx => {
      if (!await operationsDatabaseIn(tx, target)) return [];
      return tx.opsNotice.findMany({
        where: {
          deliveredAt: null,
          id: { notIn: [...attempted] },
          OR: [
            { kind: "opened" },
            { incident: { notices: { some: { kind: "opened", deliveredAt: { not: null }, receipt: { isNot: null } } } } },
          ],
        },
        orderBy: [{ attempts: "asc" }, { createdAt: "asc" }, { incidentId: "asc" }, { kind: "asc" }],
        take: noticeBatchLimit - attempted.size,
        select: { id: true },
      });
    });
    if (!pending.length) break;

    for (const { id } of pending) {
      attempted.add(id);
      try {
        const result = await deliverNotice(db, target, id);
        if (result === "delivered") delivered++;
        if (result === "failed") failed++;
      } catch {
        failed++;
      }
    }
  }
  return { delivered, failed, batchFull: attempted.size === noticeBatchLimit };
}
