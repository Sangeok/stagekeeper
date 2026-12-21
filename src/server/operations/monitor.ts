import type { Prisma } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "@/server/database-clock";
import { minuteMs, retentionMs, windowMs } from "./storage";
import { readOperationWindowsIn } from "./windows";

const rules = [
  { rule: "errors", minimum: 3, percent: BigInt(5), denominator: "total" },
  { rule: "slow", minimum: 5, percent: BigInt(20), denominator: "ok" },
] as const;

export async function evaluateOperationsIn(tx: Prisma.TransactionClient, clock = readDatabaseClockIn) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('stagekeeper.operations.monitor'))`;
  const now = await clock(tx);
  const through = new Date(Math.floor((now.getTime() - minuteMs) / windowMs) * windowMs);
  const cursor = await tx.opsMonitor.findUnique({ where: { id: "default" } });
  if (cursor && cursor.through >= through) return { cursor, now };

  const retainedFrom = Math.ceil((now.getTime() - retentionMs) / windowMs) * windowMs;
  const from = new Date(Math.max(cursor?.through.getTime() ?? retainedFrom, retainedFrom));
  const windows = await readOperationWindowsIn(tx, from, through);
  const open = await tx.opsIncident.findMany({ where: { resolvedAt: null }, select: { id: true, area: true, rule: true } });
  const openByRule = new Map(open.map(incident => [`${incident.area}:${incident.rule}`, incident.id]));

  for (const window of windows) {
    for (const { rule, minimum, percent, denominator } of rules) {
      const issue = window[rule];
      const key = `${window.area}:${rule}`;
      const id = openByRule.get(key);
      if (id) {
        if (issue.lastAt) {
          await tx.opsIncident.update({ where: { id }, data: { hits: { increment: issue.count }, lastAt: issue.lastAt } });
        } else if (window.ok > 0) {
          await tx.opsIncident.update({
            where: { id },
            data: {
              resolvedAt: new Date(window.start.getTime() + windowMs),
              notices: { create: { kind: "resolved", createdAt: now } },
            },
          });
          openByRule.delete(key);
        }
      } else if (issue.count >= minimum && issue.count * BigInt(100) >= window[denominator] * percent
        && issue.firstAt && issue.lastAt) {
        const incident = await tx.opsIncident.create({
          data: {
            area: window.area,
            rule,
            openedWindow: window.start,
            firstAt: issue.firstAt,
            lastAt: issue.lastAt,
            hits: issue.count,
            notices: { create: { kind: "opened", createdAt: now } },
          },
          select: { id: true },
        });
        openByRule.set(key, incident.id);
      }
    }
  }

  const evaluatedAt = now;
  const updated = await tx.opsMonitor.upsert({
    where: { id: "default" },
    create: { id: "default", through, evaluatedAt },
    update: { through, evaluatedAt },
  });
  return { cursor: updated, now };
}
