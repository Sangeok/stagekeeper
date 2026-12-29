import { productionOwnerConfiguration, productionOwnerDatabase } from "@harness/app-core/operations/owner-config";
import { Prisma } from "@/generated/prisma/client";

function excludedGitHubIds(raw: string | undefined) {
  if (raw === undefined || raw === "") return [];
  const values = raw.split(",").map(value => value.trim());
  if (values.some(value => !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647)) return null;
  return [...new Set(values.map(Number))];
}

export function productionTarget() {
  const env = process.env;
  const mode = env.STAGEKEEPER_BILLING_EVIDENCE_MODE;
  if (mode !== "dry-run" && mode !== "apply") return null;
  if (env.NODE_ENV !== "production" || env.VERCEL !== "1" || env.STAGEKEEPER_LOCAL_BILLING_LEDGER !== undefined
    || (env.POLAR_SERVER !== undefined && env.POLAR_SERVER !== "production")
    || Object.keys(env).some(name => name.startsWith("STAGEKEEPER_POLAR_SANDBOX_"))
    || (env.HARNESS_PUBLIC_URL !== undefined && env.HARNESS_PUBLIC_URL !== env.ADMIN_SERVICE_ORIGIN
      && env.HARNESS_PUBLIC_URL !== env.ADMIN_SERVICE_ORIGIN + "/")) return null;
  const database = productionOwnerDatabase(env);
  const owner = productionOwnerConfiguration(env);
  const excluded = excludedGitHubIds(env.ADMIN_METRICS_EXCLUDED_GITHUB_IDS);
  if (!database || !owner || !excluded) return null;
  return { mode, database, ownerId: owner.githubId, excluded };
}

export type ProductionTarget = NonNullable<ReturnType<typeof productionTarget>>;

export async function matchesProductionIn(tx: Prisma.TransactionClient, target: ProductionTarget) {
  const current = productionTarget();
  if (!current || current.mode !== target.mode || current.database !== target.database
    || current.ownerId !== target.ownerId || current.excluded.join(",") !== target.excluded.join(",")) return false;
  const [actual] = await tx.$queryRaw<{ database: string; owner: boolean }[]>`
    SELECT current_database()::text AS database,
      EXISTS (SELECT 1 FROM "AdminOperator" WHERE "githubId" = ${target.ownerId} AND active) AS owner
  `;
  return actual?.database === target.database && actual.owner;
}

export function eligibleAccounts(target: ProductionTarget, asOf: Date) {
  return Prisma.sql`
    SELECT account.id, account."createdAt" FROM "User" account
    WHERE account."createdAt" <= ${asOf}
      AND NOT EXISTS (SELECT 1 FROM "AdminOperator" operator WHERE operator."githubId" = account."githubId")
      ${target.excluded.length ? Prisma.sql`AND account."githubId" NOT IN (${Prisma.join(target.excluded)})` : Prisma.empty}
  `;
}
