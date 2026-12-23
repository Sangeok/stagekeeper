import "server-only";
import { prisma } from "@/server/db";
import { localUsageTarget } from "./environment";
import { createUsageEventHandler } from "./request";
import { storeBacklogEdit, storeUsageEvent } from "./store";

export function localUsageEnabled(): boolean {
  return localUsageTarget(process.env) !== null;
}

export async function recordBacklogEdit(userId: string): Promise<void> {
  const target = localUsageTarget(process.env);
  if (!target) return;
  try {
    await storeBacklogEdit(prisma, target.database, userId);
  } catch {
    return;
  }
}

export const handleUsageEvent = createUsageEventHandler({
  target: () => localUsageTarget(process.env),
  now: Date.now,
  store: (database, event, receivedAt) => storeUsageEvent(prisma, database, event, receivedAt),
});
