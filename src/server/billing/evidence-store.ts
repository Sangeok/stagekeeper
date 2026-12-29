import { PrismaPg } from "@prisma/adapter-pg";
import { z } from "zod";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";
import { eligibleAccounts, matchesProductionIn, type ProductionTarget } from "./evidence-eligibility";
import { billingFacts } from "./evidence-facts";
import { evidenceId, InvalidBillingEvidence, readPolarEvidence, type EvidenceTransport } from "./evidence-source";

const SYNTHETIC_DATABASES = new Set(["stagekeeper_test_suite", "stagekeeper_test_ci", "stagekeeper_test_members"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const DATABASE_TIMEOUT_MS = 5_000;
const productIds = z.object({ month: evidenceId, year: evidenceId });
const sourceConfig = z.object({
  organizationId: evidenceId,
  products: z.object({ pro: productIds, max: productIds }),
  transport: z.custom<EvidenceTransport>(value => typeof value === "function"),
}).refine(({ products }) => new Set(Object.values(products).flatMap(plan => Object.values(plan))).size === 4);
const observation = z.object({
  userId: evidenceId,
  observedAt: z.date().refine(value => value.getTime() <= Date.now()).transform(value => new Date(value.getTime())),
});

export type SourceConfig = z.input<typeof sourceConfig>;
type Observation = z.input<typeof observation>;
type Outcome = "applied" | "unchanged" | "stale" | "conflict" | "unavailable" | "invalid" | "closed" | "missing_member";
type Facts = ReturnType<typeof billingFacts>;

export function localBillingTarget(env: Readonly<Record<string, string | undefined>>) {
  const connectionString = env.DATABASE_URL;
  if (env.STAGEKEEPER_LOCAL_BILLING_LEDGER !== "1" || env.ADMIN_REALM !== "local" || !connectionString) return null;
  try {
    const url = new URL(connectionString);
    const database = url.pathname.slice(1);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
      || !SYNTHETIC_DATABASES.has(database) || /[?#]/.test(connectionString) || url.port === "0") return null;
    return { connectionString: url.href, database };
  } catch {
    return null;
  }
}

export function evidenceDatabase(connectionString: string) {
  return new PrismaClient({ adapter: new PrismaPg({
    connectionString, connectionTimeoutMillis: DATABASE_TIMEOUT_MS, statement_timeout: DATABASE_TIMEOUT_MS,
  }) });
}

async function retainsHistory(tx: Prisma.TransactionClient, userId: string, { agreements, movements }: Facts) {
  const missingAgreement = await tx.billingAgreement.findFirst({
    where: { userId, key: { notIn: agreements.map(row => row.key) } }, select: { key: true },
  });
  if (missingAgreement) return false;
  const missingMovement = await tx.billingMovement.findFirst({
    where: { agreement: { userId }, key: { notIn: movements.map(row => row.key) } }, select: { key: true },
  });
  return !missingMovement;
}

async function storeFacts(
  db: PrismaClient,
  userId: string,
  memberCreatedAt: Date,
  observedAt: Date,
  facts: Facts,
  preserveHistory: boolean,
  production?: ProductionTarget,
): Promise<Outcome> {
  const { digest, agreements, movements } = facts;
  return db.$transaction(async tx => {
    if (production) {
      await tx.$executeRaw`SELECT set_config('lock_timeout', '500ms', true), set_config('statement_timeout', '4000ms', true)`;
      const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
        SELECT pg_try_advisory_xact_lock_shared(hashtext('stagekeeper.admin.operators')) AS acquired
      `;
      if (!lock?.acquired) return "unavailable";
    }
    const [member] = await tx.$queryRaw<{ createdAt: Date }[]>`
      SELECT "createdAt" FROM "User" WHERE "id" = ${userId} FOR UPDATE
    `;
    if (!member || member.createdAt.getTime() !== memberCreatedAt.getTime()) return "missing_member";
    if (production) {
      if (production.mode !== "apply" || !await matchesProductionIn(tx, production)) return "unavailable";
      const [eligible] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM (${eligibleAccounts(production, observedAt)}) account WHERE id = ${userId}
      `;
      if (!eligible) return "missing_member";
    }
    const previous = await tx.billingSnapshot.findUnique({ where: { userId } });
    if (previous) {
      if (previous.observedAt > observedAt) return "stale";
      if (previous.observedAt.getTime() === observedAt.getTime()) return previous.digest === digest ? "unchanged" : "conflict";
      if (preserveHistory && !await retainsHistory(tx, userId, facts)) return "conflict";
      await tx.billingSnapshot.delete({ where: { userId } });
    }
    await tx.billingSnapshot.create({ data: { userId, observedAt, digest } });
    await tx.billingAgreement.createMany({ data: agreements });
    await tx.billingMovement.createMany({ data: movements });
    return "applied";
  }, { maxWait: DATABASE_TIMEOUT_MS, timeout: DATABASE_TIMEOUT_MS });
}

export async function reconcileMemberEvidence(
  db: PrismaClient, source: SourceConfig, member: { id: string; createdAt: Date }, observedAt: Date, preserveHistory: boolean,
  production?: ProductionTarget,
): Promise<Outcome> {
  const { id: userId, createdAt: memberCreatedAt } = member;
  if (!evidenceId.safeParse(userId).success || observedAt < memberCreatedAt) return "invalid";
  const { organizationId, products, transport } = source;
  try {
    const evidence = await readPolarEvidence(organizationId, userId, transport);
    const facts = billingFacts(organizationId, userId, products, evidence, { memberCreatedAt, observedAt });
    return await storeFacts(db, userId, memberCreatedAt, observedAt, facts, preserveHistory, production);
  } catch (error) {
    return error instanceof InvalidBillingEvidence ? "invalid" : "unavailable";
  }
}

export async function reconcileBillingEvidence(config: SourceConfig, input: Observation): Promise<Outcome> {
  const target = localBillingTarget(process.env);
  if (!target) return "closed";
  const source = sourceConfig.safeParse(config);
  const requested = observation.safeParse(input);
  if (!source.success || !requested.success) return "invalid";

  const { userId, observedAt } = requested.data;
  const db = evidenceDatabase(target.connectionString);
  try {
    const [actual] = await db.$queryRaw<{ database: string }[]>`SELECT current_database()::text AS database`;
    if (actual?.database !== target.database) return "closed";
    const member = await db.user.findUnique({ where: { id: userId }, select: { createdAt: true } });
    if (!member) return "missing_member";
    return await reconcileMemberEvidence(db, source.data, { id: userId, ...member }, observedAt, false);
  } catch {
    return "unavailable";
  } finally {
    await db.$disconnect().catch(() => undefined);
  }
}
