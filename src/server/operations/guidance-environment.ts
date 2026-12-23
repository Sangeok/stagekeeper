import { productionOwnerDatabase } from "@harness/app-core/operations/owner-config";
import type { Prisma } from "@/generated/prisma/client";

const DATABASE_NAMES = new Set(["stagekeeper_test_suite", "stagekeeper_test_members", "stagekeeper_test_ci"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function guidanceTarget(env: NodeJS.ProcessEnv = process.env) {
  const { ADMIN_REALM, ADMIN_SERVICE_ORIGIN, HARNESS_PUBLIC_URL, DATABASE_URL, VERCEL, VERCEL_ENV } = env;
  const productionDatabase = productionOwnerDatabase(env);
  if (productionDatabase && ADMIN_SERVICE_ORIGIN
    && (HARNESS_PUBLIC_URL === ADMIN_SERVICE_ORIGIN || HARNESS_PUBLIC_URL === ADMIN_SERVICE_ORIGIN + "/")) {
    return { mode: "production" as const, origin: ADMIN_SERVICE_ORIGIN, host: new URL(ADMIN_SERVICE_ORIGIN).host, database: productionDatabase };
  }
  if (env.STAGEKEEPER_LOCAL_GUIDANCE !== "1" || ADMIN_REALM !== "local" || VERCEL || VERCEL_ENV
    || !ADMIN_SERVICE_ORIGIN || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(ADMIN_SERVICE_ORIGIN)
    || !HARNESS_PUBLIC_URL || !DATABASE_URL || /[?#]/.test(DATABASE_URL)) return null;
  const service = URL.parse(ADMIN_SERVICE_ORIGIN);
  const publicUrl = URL.parse(HARNESS_PUBLIC_URL);
  const databaseUrl = URL.parse(DATABASE_URL);
  if (service?.origin !== ADMIN_SERVICE_ORIGIN
    || (HARNESS_PUBLIC_URL !== service.origin && HARNESS_PUBLIC_URL !== service.href)
    || publicUrl?.origin !== service.origin
    || !databaseUrl || !["postgres:", "postgresql:"].includes(databaseUrl.protocol)
    || !LOOPBACK_HOSTS.has(databaseUrl.hostname) || !DATABASE_NAMES.has(databaseUrl.pathname.slice(1))
    || databaseUrl.port === "0") return null;
  return {
    mode: "local" as const, origin: service.origin, host: service.host,
    database: databaseUrl.pathname.slice(1), databaseHost: databaseUrl.hostname, databasePort: Number(databaseUrl.port || 5432),
    githubActions: env.CI === "true" && env.GITHUB_ACTIONS === "true",
  };
}

type GuidanceTarget = NonNullable<ReturnType<typeof guidanceTarget>>;
type RequestHeaders = Pick<Headers, "get">;

export function matchesGuidanceHost(target: GuidanceTarget, headers: RequestHeaders): boolean {
  const origin = headers.get("origin");
  const forwardedHost = headers.get("x-forwarded-host");
  const forwardedProto = headers.get("x-forwarded-proto");
  const fetchSite = headers.get("sec-fetch-site");
  return headers.get("host") === target.host && (origin === null || origin === target.origin)
    && (forwardedHost === null || forwardedHost === target.host) && (forwardedProto === null || forwardedProto === new URL(target.origin).protocol.slice(0, -1))
    && (fetchSite === null || fetchSite === "same-origin" || fetchSite === "none");
}

export async function matchesGuidanceDatabaseIn(db: Pick<Prisma.TransactionClient, "$queryRaw">, target: GuidanceTarget): Promise<boolean> {
  const [actual] = await db.$queryRaw<{ name: string; host: string | null; port: number | null }[]>`
    SELECT current_database()::text AS name, host(inet_server_addr()) AS host, inet_server_port() AS port
  `;
  if (target.mode === "production") return actual?.name === target.database;
  if (!actual?.host || actual.name !== target.database || actual.port !== target.databasePort) return false;
  if (target.databaseHost !== "localhost") return actual.host === target.databaseHost.replace(/^\[|\]$/g, "");
  if (actual.host === "127.0.0.1" || actual.host === "::1") return true;
  return target.githubActions && target.database === "stagekeeper_test_ci" && target.databasePort === 5432
    && /^172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(actual.host);
}

export function guidanceSwitch(env: NodeJS.ProcessEnv = process.env): boolean {
  return guidanceTarget(env) !== null;
}
