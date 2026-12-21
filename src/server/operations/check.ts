import type { PrismaClient } from "@/generated/prisma/client";
import type { LocalOperationsTarget } from "./environment";
import { evaluateOperationsIn } from "./monitor";
import { deliverOperationNotices } from "./notices";
import { operationsDatabaseIn, pruneOperationsIn } from "./storage";

export async function checkOperations(db: PrismaClient, target: LocalOperationsTarget, prune = false) {
  const checked = await db.$transaction(async tx => {
    if (!await operationsDatabaseIn(tx, target)) return null;
    const { cursor, now } = await evaluateOperationsIn(tx);
    return { cursor, pruned: prune ? await pruneOperationsIn(tx, now) : undefined };
  }, { isolationLevel: "ReadCommitted", timeout: 30_000 });
  if (!checked) return null;
  const delivery = await deliverOperationNotices(db, target);
  return {
    through: checked.cursor.through,
    evaluatedAt: checked.cursor.evaluatedAt,
    ...delivery,
    pruned: checked.pruned,
  };
}
