import { isDeepStrictEqual } from "node:util";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { readDatabaseClockIn } from "../database-clock";
import { eligibleAccounts, matchesProductionIn, productionTarget } from "./evidence-eligibility";
import { InvalidBillingEvidence } from "./evidence-source";
import { productionOrganizationConfig, type OrganizationEvidence } from "./organization-source";
import { candidateChanges, CandidateConflict, candidateFacts, candidateKey, checkMembers } from "./organization-store-facts";

const environment = "production";
const reserveMs = 10_000;
type DB = Prisma.TransactionClient;
type Status = "applied" | "unchanged" | "stale" | "conflict" | "unavailable" | "invalid" | "closed" | "missing_member";

function scopeOf({ organizationId, products }: Pick<OrganizationEvidence, "organizationId" | "products">) {
  return {
    key: candidateKey("organization", organizationId),
    productsKey: candidateKey("products", JSON.stringify([
      products.pro.month, products.pro.year, products.max.month, products.max.year,
    ])),
  };
}

function currentTarget() {
  const target = productionTarget();
  const config = productionOrganizationConfig();
  if (!config || target?.mode !== "apply" || process.env.STAGEKEEPER_BILLING_CANDIDATE !== "collect"
    || (process.env.VERCEL_TARGET_ENV !== undefined && process.env.VERCEL_TARGET_ENV !== environment)) return null;
  return { target, scope: scopeOf(config) };
}

type Target = NonNullable<ReturnType<typeof currentTarget>>;
export type OrganizationAttempt = Readonly<Target & { generation: bigint; startedAt: Date }>;

export function matchesOrganizationAttempt({ target, scope }: OrganizationAttempt) {
  return isDeepStrictEqual(currentTarget(), { target, scope });
}

async function readScope(tx: DB) {
  return tx.billingCandidateScope.findUnique({ where: { environment } });
}

export async function preflightOrganizationStore(db: PrismaClient): Promise<OrganizationAttempt | null> {
  const current = currentTarget();
  if (!current) return null;
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
    if (!await matchesProductionIn(tx, current.target)) return null;
    const previous = await readScope(tx);
    const startedAt = await readDatabaseClockIn(tx);
    if (previous && (previous.key !== current.scope.key || previous.productsKey !== current.scope.productsKey
      || previous.observedAt > startedAt)) return null;
    return { ...current, generation: previous?.generation ?? BigInt(0), startedAt };
  }, { isolationLevel: "RepeatableRead", maxWait: 5_000, timeout: 4_000 });
}

async function lockCandidate(tx: DB) {
  await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
  await tx.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
  const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtext('stagekeeper.billing.candidate'))
      AND pg_try_advisory_xact_lock_shared(hashtext('stagekeeper.admin.operators')) AS acquired
  `;
  return lock?.acquired;
}

async function eligibleMembers(tx: DB, attempt: OrganizationAttempt, ids: string[], observedAt: Date) {
  if (!ids.length) return [];
  const accounts = await tx.$queryRaw<{ id: string; createdAt: Date }[]>`
    SELECT account.id, account."createdAt" FROM "User" account
    WHERE account.id IN (${Prisma.join(ids)}) ORDER BY account.id FOR UPDATE
  `;
  if (accounts.length !== ids.length || accounts.some(account => account.createdAt > observedAt)) return null;
  return tx.$queryRaw<{ id: string; createdAt: Date }[]>`
    SELECT id, "createdAt" FROM (${eligibleAccounts(attempt.target, observedAt)}) account
    WHERE id IN (${Prisma.join(ids)})
  `;
}

async function storedFacts(tx: DB, scopeKey: string) {
  const agreements = await tx.billingCandidateAgreement.findMany({ where: { scopeKey } });
  const orders = await tx.billingCandidateOrder.findMany({ where: { agreement: { scopeKey } } });
  const movements = await tx.billingCandidateMovement.findMany({ where: { order: { agreement: { scopeKey } } } });
  return { agreements, orders, movements };
}

async function writeChanges(tx: DB, changes: ReturnType<typeof candidateChanges>) {
  const { agreements, orders, movements } = changes;
  if (agreements.added.length) await tx.billingCandidateAgreement.createMany({ data: agreements.added });
  if (agreements.updated.length) {
    const count = await tx.$executeRaw`
      UPDATE "BillingCandidateAgreement" AS candidate SET
        "modifiedAt" = incoming."modifiedAt", plan = incoming.plan, interval = incoming.interval,
        status = incoming.status, "amountCents" = incoming."amountCents", "startedAt" = incoming."startedAt",
        "endedAt" = incoming."endedAt", "periodEnd" = incoming."periodEnd",
        "cancelAtPeriodEnd" = incoming."cancelAtPeriodEnd"
      FROM jsonb_populate_recordset(NULL::"BillingCandidateAgreement", ${JSON.stringify(agreements.updated)}::jsonb) incoming
      WHERE candidate.key = incoming.key
    `;
    if (count !== agreements.updated.length) throw new CandidateConflict();
  }
  if (orders.added.length) await tx.billingCandidateOrder.createMany({ data: orders.added });
  if (orders.updated.length) {
    const count = await tx.$executeRaw`
      UPDATE "BillingCandidateOrder" AS candidate SET "modifiedAt" = incoming."modifiedAt", status = incoming.status
      FROM jsonb_populate_recordset(NULL::"BillingCandidateOrder", ${JSON.stringify(orders.updated)}::jsonb) incoming
      WHERE candidate.key = incoming.key
    `;
    if (count !== orders.updated.length) throw new CandidateConflict();
  }
  if (movements.added.length) await tx.billingCandidateMovement.createMany({ data: movements.added });
  if (movements.updated.length) {
    const count = await tx.$executeRaw`
      UPDATE "BillingCandidateMovement" AS candidate SET
        "modifiedAt" = incoming."modifiedAt", kind = incoming.kind, "taxCents" = incoming."taxCents"
      FROM jsonb_populate_recordset(NULL::"BillingCandidateMovement", ${JSON.stringify(movements.updated)}::jsonb) incoming
      WHERE candidate.key = incoming.key
    `;
    if (count !== movements.updated.length) throw new CandidateConflict();
  }
}

function result(status: Status, changed = 0, excluded = 0) {
  return { status, changed, excluded };
}

export async function storeOrganizationEvidence(
  db: PrismaClient, attempt: OrganizationAttempt, evidence: OrganizationEvidence, remainingMs: number,
) {
  if (!Number.isFinite(remainingMs) || remainingMs < reserveMs) return result("unavailable");
  const { target, scope, generation, startedAt } = attempt;
  if (!matchesOrganizationAttempt(attempt) || !isDeepStrictEqual(scope, scopeOf(evidence))) {
    return result("closed");
  }
  try {
    checkMembers(evidence);
    return await db.$transaction(async tx => {
      if (!await lockCandidate(tx)) return result("unavailable");
      if (!await matchesProductionIn(tx, target)) return result("closed");
      const previous = await readScope(tx);
      const observedAt = await readDatabaseClockIn(tx);
      if (generation !== (previous?.generation ?? BigInt(0)) || observedAt < startedAt
        || (previous && (previous.observedAt > startedAt || previous.key !== scope.key
          || previous.productsKey !== scope.productsKey))) return result("stale");
      const accounts = await eligibleMembers(tx, attempt, [...evidence.members.keys()], observedAt);
      if (!accounts) return result("missing_member");
      const incoming = candidateFacts(evidence, accounts, observedAt, scope.key);
      const changes = candidateChanges(await storedFacts(tx, scope.key), incoming);
      if (!matchesOrganizationAttempt(attempt) || !await matchesProductionIn(tx, target)) {
        return result("closed");
      }
      const next = { generation: generation + BigInt(1), startedAt, observedAt };
      await tx.billingCandidateScope.upsert({
        where: { key: scope.key }, create: { ...scope, environment, ...next }, update: next,
      });
      await writeChanges(tx, changes);
      return result(changes.changed ? "applied" : "unchanged", changes.changed, evidence.members.size - accounts.length);
    }, { isolationLevel: "ReadCommitted", maxWait: 1_000, timeout: reserveMs - 1_000 });
  } catch (error) {
    if (error instanceof InvalidBillingEvidence) return result("invalid");
    return result(error instanceof CandidateConflict ? "conflict" : "unavailable");
  }
}
