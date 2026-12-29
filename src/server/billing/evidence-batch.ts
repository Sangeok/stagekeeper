import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import type { ProductionTarget } from "./evidence-eligibility";
import { SandboxEvidence, sandboxCredentials, type EvidenceReader } from "./evidence-sandbox";
import { evidenceDatabase, localBillingTarget, reconcileMemberEvidence } from "./evidence-store";

const batchInput = z.strictObject({
  confirmation: z.literal("sandbox"),
  limit: z.int().min(1).max(200),
  offset: z.int().min(0).max(2_147_483_647).default(0),
});
const deployment = ["VERCEL", "VERCEL_ENV", "NETLIFY", "RENDER", "K_SERVICE", "AWS_LAMBDA_FUNCTION_NAME", "ADMIN_OWNER_GITHUB_ID"];
const loopbackOrigin = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::[1-9]\d{0,4})?\/?$/;
const snapshotOptions = { isolationLevel: "RepeatableRead", maxWait: 5_000, timeout: 5_000 } as const;

type BatchInput = z.output<typeof batchInput>;
type BatchStatus = "closed" | "empty" | "complete" | "partial" | "stopped";
export type Member = { id: string; createdAt: Date };
type DatabaseIdentity = { database: string; host: string | null; port: number | null; role: string };

function localOrigin(value: string | undefined) {
  return value === undefined || (loopbackOrigin.test(value) && URL.canParse(value));
}

export function billingBatchTarget(env: NodeJS.ProcessEnv) {
  const target = localBillingTarget(env);
  if (!target || env.DATABASE_URL !== env.TEST_DATABASE_URL || env.NODE_ENV === "production"
    || deployment.some(name => env[name] !== undefined) || Object.keys(env).some(name => name.startsWith("POLAR_"))
    || !localOrigin(env.ADMIN_SERVICE_ORIGIN) || !localOrigin(env.HARNESS_PUBLIC_URL)) return null;
  const url = new URL(target.connectionString);
  if (!url.username || !url.port) return null;
  try {
    const role = decodeURIComponent(url.username);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    return { ...target, role, host, port: Number(url.port) };
  } catch {
    return null;
  }
}

type Target = NonNullable<ReturnType<typeof billingBatchTarget>>;

function matchesDatabase(target: Target, actual: DatabaseIdentity | undefined) {
  if (!actual || actual.database !== target.database || actual.port !== target.port || actual.role !== target.role) return false;
  return target.host === "localhost" ? actual.host === "127.0.0.1" || actual.host === "::1" : target.host === actual.host;
}

async function selectMembers(db: PrismaClient, target: Target, { limit, offset }: BatchInput) {
  return db.$transaction(async tx => {
    const [actual] = await tx.$queryRaw<DatabaseIdentity[]>`
      SELECT current_database()::text AS database, host(inet_server_addr()) AS host,
        inet_server_port() AS port, current_user::text AS role
    `;
    if (!matchesDatabase(target, actual)) return null;
    const total = await tx.user.count();
    const members = await tx.$queryRaw<Member[]>`
      SELECT member.id, member."createdAt" FROM "User" member
      LEFT JOIN "BillingSnapshot" snapshot ON snapshot."userId" = member.id
      ORDER BY snapshot."observedAt" ASC NULLS FIRST, member.id ASC
      LIMIT ${limit} OFFSET ${offset}
    `;
    return { members, total };
  }, snapshotOptions);
}

export function report<Status extends string>(status: Status) {
  return { status, total: 0, applied: 0, unchanged: 0, deferred: 0, failed: 0, remaining: 0, requests: 0 };
}

type Report = ReturnType<typeof report<BatchStatus>>;
type Counts = Omit<Report, "status">;

export async function refreshMembers(
  db: PrismaClient, reader: EvidenceReader, members: Member[], observedAt: Date, result: Counts,
  production?: ProductionTarget,
) {
  const confirmed: string[] = [];
  try {
    const source = await reader.verifyProducts();
    for (const member of members) {
      const outcome = await reconcileMemberEvidence(db, source, member, observedAt, true, production);
      if (outcome === "applied" || outcome === "unchanged") {
        result[outcome]++;
        confirmed.push(member.id);
      } else if (outcome === "unavailable") {
        result.failed = 1;
        break;
      } else {
        result.deferred++;
      }
    }
  } catch {
    result.failed = 1;
  }
  result.requests = reader.requests;
  return confirmed;
}

async function checkCoverage(db: PrismaClient, confirmed: string[], observedAt: Date, result: Report) {
  const [total, covered] = await db.$transaction([
    db.user.count(),
    db.billingSnapshot.count({ where: { userId: { in: confirmed }, observedAt } }),
  ], snapshotOptions);
  result.total = total;
  result.remaining = total - covered;
}

export async function runBillingEvidenceBatch(input: unknown): Promise<Report> {
  const result = report<BatchStatus>("closed");
  const request = batchInput.safeParse(input).data;
  if (!request) return result;
  const target = billingBatchTarget(process.env);
  if (!target) return result;
  const credentials = sandboxCredentials(process.env);
  if (!credentials) return result;

  const sandbox = new SandboxEvidence(credentials);
  const observedAt = new Date();
  let db: PrismaClient | undefined;
  try {
    db = evidenceDatabase(target.connectionString);
    const selection = await selectMembers(db, target, request);
    if (!selection) return result;
    const { total, members } = selection;
    result.remaining = result.total = total;
    if (total === 0) {
      result.status = "empty";
    } else if (members.length === 0) {
      result.status = "partial";
    } else {
      const confirmed = await refreshMembers(db, sandbox, members, observedAt, result);
      await checkCoverage(db, confirmed, observedAt, result);
      const complete = request.offset === 0 && members.length === total && result.total === total
        && result.remaining === 0 && result.deferred === 0;
      result.status = result.failed ? "stopped" : complete ? "complete" : "partial";
    }
  } catch {
    result.status = "stopped";
    result.failed = 1;
  } finally {
    await db?.$disconnect().catch(() => {
      result.status = "stopped";
      result.failed = 1;
    });
  }
  return result;
}
