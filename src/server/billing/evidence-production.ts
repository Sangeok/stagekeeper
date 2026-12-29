import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { refreshMembers, report, type Member } from "./evidence-batch";
import { eligibleAccounts, matchesProductionIn, productionTarget, type ProductionTarget } from "./evidence-eligibility";
import { productionEvidence } from "./evidence-sandbox";

const MAX_MEMBERS = 10;
const MIN_REMAINING_MS = 70_000;
const readOptions = { isolationLevel: "RepeatableRead", maxWait: 1_000, timeout: 4_000 } as const;
const selectionOptions = { ...readOptions, maxWait: 5_000 };
type Status = "closed" | "skipped" | "dry-run" | "empty" | "over-limit" | "partial" | "stopped" | "complete";
type SelectionStage = "start" | "read-only" | "scope" | "count" | "list" | "finish";
type SelectionFailure = { stage: SelectionStage; reason: ReturnType<typeof selectionReason>; elapsedMs: number };
type ProductionReport = ReturnType<typeof report<Status>> & {
  minimumRequests: number;
  failure?: SelectionFailure;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function selectionReason(stage: SelectionStage, error: unknown) {
  if (!isRecord(error)) return "other";
  if (error.code === "P2028") {
    if (stage === "start") return "transaction-start";
    if (stage === "finish") return "transaction-finish";
    return "transaction-body";
  }
  const meta = isRecord(error.meta) ? error.meta : undefined;
  const adapter = meta?.driverAdapterError;
  const cause = isRecord(adapter) ? adapter.cause : undefined;
  const state = error.code === "P2010"
    ? (isRecord(cause) ? cause.originalCode : undefined) ?? meta?.code
    : error.code;
  if (state === "57014") return "sql-cancelled";
  if (state === "55P03") return "sql-lock";
  if (state === "42501") return "sql-permission";
  if (typeof state === "string" && /^08[A-Z0-9]{3}$/.test(state)) return "sql-connection";
  return error.code === "P2010" ? "sql-other" : "other";
}

async function selectMembers(target: ProductionTarget, observedAt: Date) {
  const startedAt = performance.now();
  let stage: SelectionStage = "start";
  try {
    return await prisma.$transaction(async tx => {
      stage = "read-only";
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
      stage = "scope";
      if (!await matchesProductionIn(tx, target)) {
        stage = "finish";
        return null;
      }
      stage = "count";
      const accounts = eligibleAccounts(target, observedAt);
      const [{ total }] = await tx.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM (${accounts}) account
      `;
      let eligibleUsers: Member[] = [];
      if (target.mode === "apply" && total > 0 && total <= MAX_MEMBERS) {
        stage = "list";
        eligibleUsers = await tx.$queryRaw<Member[]>`
          SELECT account.id, account."createdAt" FROM (${accounts}) account
          LEFT JOIN "BillingSnapshot" snapshot ON snapshot."userId" = account.id
          ORDER BY snapshot."observedAt" ASC NULLS FIRST, account.id ASC
          LIMIT ${MAX_MEMBERS}
        `;
      }
      stage = "finish";
      return { total, eligibleUsers };
    }, selectionOptions);
  } catch (error) {
    const elapsedMs = Math.max(0, Math.ceil(performance.now() - startedAt));
    const failure: SelectionFailure = { stage, reason: selectionReason(stage, error), elapsedMs };
    return { failure };
  }
}

async function currentCoverage(target: ProductionTarget, observedAt: Date, confirmed: string[]) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
    if (!await matchesProductionIn(tx, target)) return null;
    const [coverage] = await tx.$queryRaw<{ total: number; covered: number }[]>`
      SELECT count(*)::int AS total, count(snapshot."userId")::int AS covered
      FROM (${eligibleAccounts(target, new Date())}) account
      LEFT JOIN "BillingSnapshot" snapshot ON snapshot."userId" = account.id
        AND snapshot."observedAt" = ${observedAt}
        AND ${confirmed.length ? Prisma.sql`account.id IN (${Prisma.join(confirmed)})` : Prisma.sql`FALSE`}
    `;
    return coverage;
  }, readOptions);
}

export async function runProductionBillingEvidence(remainingMs: number): Promise<ProductionReport> {
  const result = { ...report<Status>("closed"), minimumRequests: 0 };
  const target = productionTarget();
  if (!target) return result;
  if (!Number.isFinite(remainingMs) || remainingMs < MIN_REMAINING_MS) {
    result.status = "skipped";
    return result;
  }
  try {
    const reader = target.mode === "apply" ? productionEvidence() : null;
    if (target.mode === "apply" && !reader) return result;
    const observedAt = new Date();
    const selection = await selectMembers(target, observedAt);
    if (!selection) return result;
    if ("failure" in selection) return { ...result, status: "stopped", failed: 1, failure: selection.failure };
    const { total, eligibleUsers } = selection;
    result.remaining = result.total = total;
    result.minimumRequests = total ? 4 + 3 * total : 0;
    if (total === 0) {
      result.status = "empty";
    } else if (!reader) {
      result.status = "dry-run";
    } else if (total > MAX_MEMBERS) {
      result.status = "over-limit";
    } else {
      const confirmed = await refreshMembers(prisma, reader, eligibleUsers, observedAt, result, target);
      const coverage = await currentCoverage(target, observedAt, confirmed);
      if (!coverage) throw new Error("Billing evidence scope changed");
      result.total = coverage.total;
      result.remaining = coverage.total - coverage.covered;
      const complete = total === coverage.total && result.remaining === 0 && result.deferred === 0;
      result.status = result.failed ? "stopped" : complete ? "complete" : "partial";
    }
  } catch {
    result.status = "stopped";
    result.failed = 1;
  }
  return result;
}
