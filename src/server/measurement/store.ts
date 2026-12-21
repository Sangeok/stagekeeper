import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { receiptLifetimeMs, type UsageEvent } from "./events";

type Database = Pick<PrismaClient, "$transaction">;
const writeOptions = { maxWait: 1000, timeout: 2000 };

async function matchesDatabase(tx: Prisma.TransactionClient, expected: string) {
  const [row] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
  return row?.name === expected;
}

export async function storeUsageEvent(db: Database, database: string, event: UsageEvent, receivedAt: number) {
  const digest = createHash("sha256").update(event.eventId.toLowerCase()).digest("hex");
  const received = new Date(receivedAt).toISOString();
  const expiresAt = new Date(receivedAt + receiptLifetimeMs).toISOString();
  const seconds = event.name === "visible_interval" ? event.seconds : 0;
  return db.$transaction(async tx => {
    if (!await matchesDatabase(tx, database)) return false;
    const accepted = await tx.$executeRaw`
      INSERT INTO "UsageReceipt" ("digest", "expiresAt")
      VALUES (${digest}, ${expiresAt}::timestamptz AT TIME ZONE 'UTC')
      ON CONFLICT ("digest") DO UPDATE SET "expiresAt" = EXCLUDED."expiresAt"
      WHERE "UsageReceipt"."expiresAt" <= (${received}::timestamptz AT TIME ZONE 'UTC')`;
    if (accepted === 1) {
      await tx.$executeRaw`
        INSERT INTO "UsageDaily" ("day", "name", "screen", "detail", "count", "seconds")
        VALUES ((${event.occurredAt}::timestamptz AT TIME ZONE 'Asia/Seoul')::date, ${event.name}, ${event.screen}, ${event.detail}, 1, ${seconds})
        ON CONFLICT ("day", "name", "screen", "detail") DO UPDATE
        SET "count" = "UsageDaily"."count" + 1, "seconds" = "UsageDaily"."seconds" + EXCLUDED."seconds"`;
    }
    return true;
  }, writeOptions);
}

export async function storeBacklogEdit(db: Database, database: string, userId: string) {
  await db.$transaction(async tx => {
    if (!await matchesDatabase(tx, database)) return;
    await tx.$executeRaw`
      WITH observed AS (SELECT date_trunc('milliseconds', clock_timestamp()) AS at)
      INSERT INTO "UsageAccountDay" ("userId", "day", "kind", "at")
      SELECT ${userId}, (at AT TIME ZONE 'Asia/Seoul')::date, 'backlog_edit', at AT TIME ZONE 'UTC'
      FROM observed
      ON CONFLICT ("userId", "day", "kind") DO UPDATE SET "at" = EXCLUDED."at"
      WHERE EXCLUDED."at" < "UsageAccountDay"."at"`;
  }, writeOptions);
}
