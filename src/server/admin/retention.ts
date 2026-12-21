import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { DELETION_RECORD_RETENTION_MS, purgeDeletionRecords } from "@/server/account/api";
import { readDatabaseClockIn } from "@/server/database-clock";
import { z } from "zod";
import { guidanceHistoryMs } from "./guidance-policy";
import { allowSettingsIn, settingsDatabaseTarget } from "./settings-environment";

const retentionSchema = z.strictObject({});
const auditRetention = 90 * 86_400_000;
const pruneAction = "retention/prune";
const policyHistory = [
  { key: "local_admin", date: "2026-12-13" },
  { key: "billing_gate", date: "2026-12-12" },
  { key: "account_deletion", date: "2026-12-11" },
];
type DB = Prisma.TransactionClient;

function retentionFilters(now: Date) {
  const auditCutoff = new Date(now.getTime() - auditRetention);
  return {
    auditCutoff,
    audits: { at: { lt: auditCutoff } },
    tickets: { OR: [{ appliedAt: { lt: auditCutoff } }, { appliedAt: null, createdAt: { lt: auditCutoff } }] },
    grants: { expiresAt: { lte: now } },
    deletionRecords: { deletedAt: { lt: new Date(now.getTime() - DELETION_RECORD_RETENTION_MS) } },
  };
}

async function readRetentionIn(tx: DB, now: Date) {
  const where = retentionFilters(now);
  const [audits, tickets, grants, deletionRecords, last] = await Promise.all([
    tx.adminAccessLog.count({ where: where.audits }),
    tx.adminChangeTicket.count({ where: where.tickets }),
    tx.accountDeletionGrant.count({ where: where.grants }),
    tx.accountDeletion.count({ where: where.deletionRecords }),
    tx.adminAccessLog.findFirst({
      where: { action: pruneAction, status: 200, at: { gte: where.auditCutoff, lte: now } },
      select: { at: true },
      orderBy: [{ at: "desc" }, { requestId: "desc" }],
    }),
  ]);
  return {
    version: 1, asOf: now, policyHistory,
    pending: { audits, tickets, grants, deletionRecords }, lastPrunedAt: last?.at ?? null,
  };
}

function expiredNotices(now: Date) {
  return { createdAt: { lt: new Date(now.getTime() - guidanceHistoryMs) } };
}

export async function readSettingsRetentionIn(tx: DB, body: unknown, now: Date) {
  if (!retentionSchema.safeParse(body).success) return { status: 400 };
  return { status: 200, data: await readRetentionIn(tx, now) };
}

async function pruneRetentionIn(tx: DB, now: Date) {
  const where = retentionFilters(now);
  const audits = (await tx.adminAccessLog.deleteMany({ where: where.audits })).count;
  const tickets = (await tx.adminChangeTicket.deleteMany({ where: where.tickets })).count;
  const grants = (await tx.accountDeletionGrant.deleteMany({ where: where.grants })).count;
  const deletionRecords = await purgeDeletionRecords(tx, now);
  const whereNotices = expiredNotices(now);
  const notices = (await tx.serviceNotice.deleteMany({ where: whereNotices })).count;
  await tx.adminAccessLog.create({
    data: { requestId: randomUUID(), action: pruneAction, at: now, status: 200, affected: audits + tickets + grants + deletionRecords + notices },
  });
  return {
    ...await readRetentionIn(tx, now),
    noticeCount: await tx.serviceNotice.count({ where: whereNotices }),
    removed: { audits, tickets, grants, deletionRecords, notices },
  };
}

export async function runLocalRetention(db: PrismaClient, { prune }: { prune: boolean }) {
  if (!settingsDatabaseTarget() || prune && process.env.ADMIN_LOCAL_RETENTION !== "1") return null;
  return db.$transaction(async tx => {
    if (!await allowSettingsIn(tx)) return null;
    if (prune) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('stagekeeper.admin.retention'))`;
    const now = await readDatabaseClockIn(tx);
    if (prune) return pruneRetentionIn(tx, now);
    return {
      ...await readRetentionIn(tx, now),
      noticeCount: await tx.serviceNotice.count({ where: expiredNotices(now) }),
    };
  }, { isolationLevel: prune ? "ReadCommitted" : "RepeatableRead", timeout: 15_000 });
}
