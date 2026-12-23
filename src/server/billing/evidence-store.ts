import { PrismaPg } from "@prisma/adapter-pg";
import { z } from "zod";
import { PrismaClient } from "@/generated/prisma/client";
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

type SourceConfig = z.input<typeof sourceConfig>;
type Observation = z.input<typeof observation>;
type Outcome = "applied" | "unchanged" | "stale" | "conflict" | "unavailable" | "invalid" | "closed" | "missing_member";

export function localBillingTarget(env: Readonly<Record<string, string | undefined>>) {
  const connectionString = env.DATABASE_URL;
  if (env.STAGEKEEPER_LOCAL_BILLING_LEDGER !== "1" || env.ADMIN_REALM !== "local" || !connectionString) return null;
  try {
    const url = new URL(connectionString);
    const database = url.pathname.slice(1);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
      || !SYNTHETIC_DATABASES.has(database) || url.search || url.hash) return null;
    return { connectionString: url.href, database };
  } catch {
    return null;
  }
}

async function storeFacts(
  db: PrismaClient,
  userId: string,
  memberCreatedAt: Date,
  observedAt: Date,
  { digest, agreements, movements }: ReturnType<typeof billingFacts>,
): Promise<Outcome> {
  return db.$transaction(async tx => {
    const [member] = await tx.$queryRaw<{ createdAt: Date }[]>`
      SELECT "createdAt" FROM "User" WHERE "id" = ${userId} FOR UPDATE
    `;
    if (!member || member.createdAt.getTime() !== memberCreatedAt.getTime()) return "missing_member";
    const previous = await tx.billingSnapshot.findUnique({ where: { userId } });
    if (previous) {
      if (previous.observedAt > observedAt) return "stale";
      if (previous.observedAt.getTime() === observedAt.getTime()) return previous.digest === digest ? "unchanged" : "conflict";
      await tx.billingSnapshot.delete({ where: { userId } });
    }
    await tx.billingSnapshot.create({ data: { userId, observedAt, digest } });
    await tx.billingAgreement.createMany({ data: agreements });
    await tx.billingMovement.createMany({ data: movements });
    return "applied";
  }, { maxWait: DATABASE_TIMEOUT_MS, timeout: DATABASE_TIMEOUT_MS });
}

export async function reconcileBillingEvidence(config: SourceConfig, input: Observation): Promise<Outcome> {
  const target = localBillingTarget(process.env);
  if (!target) return "closed";
  const source = sourceConfig.safeParse(config);
  const requested = observation.safeParse(input);
  if (!source.success || !requested.success) return "invalid";

  const { userId, observedAt } = requested.data;
  const { organizationId, products, transport } = source.data;
  const db = new PrismaClient({ adapter: new PrismaPg({
    connectionString: target.connectionString, connectionTimeoutMillis: DATABASE_TIMEOUT_MS,
  }) });
  try {
    const [actual] = await db.$queryRaw<{ database: string }[]>`SELECT current_database()::text AS database`;
    if (actual?.database !== target.database) return "closed";
    const member = await db.user.findUnique({ where: { id: userId }, select: { createdAt: true } });
    if (!member) return "missing_member";
    if (observedAt < member.createdAt) return "invalid";

    const sourceEvidence = await readPolarEvidence(organizationId, userId, transport);
    const facts = billingFacts(organizationId, userId, products, sourceEvidence, { memberCreatedAt: member.createdAt, observedAt });
    return await storeFacts(db, userId, member.createdAt, observedAt, facts);
  } catch (error) {
    return error instanceof InvalidBillingEvidence ? "invalid" : "unavailable";
  } finally {
    await db.$disconnect().catch(() => undefined);
  }
}
