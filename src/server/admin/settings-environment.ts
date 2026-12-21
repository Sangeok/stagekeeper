import type { Prisma } from "@/generated/prisma/client";
import { fixedSyntheticDatabase } from "./metrics-access";
import { changeActionSchema, changeActions, memberRefSchema, operatorIdSchema } from "./settings-policy";

export function localOperatorIds(value = process.env.ADMIN_LOCAL_OPERATOR_IDS) {
  const ids = new Set<number>();
  for (const item of value?.split(",") ?? []) {
    const trimmed = item.trim();
    const id = Number(trimmed);
    if (!/^[1-9]\d{0,9}$/.test(trimmed) || !operatorIdSchema.safeParse(id).success || ids.has(id))
      return new Set<number>();
    ids.add(id);
  }
  return ids;
}

export function localChangeActions(value = process.env.ADMIN_LOCAL_ACTIONS) {
  const parsed = changeActionSchema.array().safeParse(value?.split(",").map(item => item.trim()) ?? []);
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) return [];
  return changeActions.filter(action => parsed.data.includes(action));
}

export function localMemberRefs(value: string | undefined) {
  const parsed = memberRefSchema.array().safeParse(value?.split(",").map(item => item.trim()) ?? []);
  return parsed.success && new Set(parsed.data).size === parsed.data.length ? new Set(parsed.data) : new Set<string>();
}

type DatabaseIdentity = { name: string; host: string | null; port: number | null };

export function matchesSettingsDatabase(
  name: string,
  url: URL,
  database: DatabaseIdentity | undefined,
  githubActions: boolean,
) {
  if (!database || database.name !== name || database.host === null || database.port !== Number(url.port || 5432))
    return false;
  const hosts = url.hostname === "localhost" ? ["127.0.0.1", "::1"] : [url.hostname.replace(/^\[|\]$/g, "")];
  if (hosts.includes(database.host)) return true;
  return githubActions && name === "stagekeeper_test_ci" && url.hostname === "localhost" && database.port === 5432
    && /^172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(database.host);
}

export function settingsDatabaseTarget() {
  const { ADMIN_REALM, ADMIN_SERVICE_ORIGIN, DATABASE_URL, VERCEL, VERCEL_ENV, CI, GITHUB_ACTIONS } = process.env;
  if (VERCEL || VERCEL_ENV || !ADMIN_SERVICE_ORIGIN || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(ADMIN_SERVICE_ORIGIN))
    return null;
  if (!DATABASE_URL || URL.parse(ADMIN_SERVICE_ORIGIN)?.origin !== ADMIN_SERVICE_ORIGIN) return null;
  const name = fixedSyntheticDatabase(ADMIN_REALM, DATABASE_URL);
  return name ? { name, url: new URL(DATABASE_URL), githubActions: CI === "true" && GITHUB_ACTIONS === "true" } : null;
}

export async function allowSettingsIn(tx: Prisma.TransactionClient) {
  const target = settingsDatabaseTarget();
  if (!target) return false;
  const [database] = await tx.$queryRaw<DatabaseIdentity[]>`
    SELECT current_database()::text AS name, host(inet_server_addr()) AS host, inet_server_port() AS port
  `;
  return matchesSettingsDatabase(target.name, target.url, database, target.githubActions);
}
