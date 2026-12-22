import type { AdminOperator, Prisma } from "@/generated/prisma/client";
import { productionOwnerConfiguration, productionOwnerDatabase } from "@harness/app-core/operations/owner-config";
import { otpCredentials, otpReady } from "./otp";
import { digest } from "./proof";
import { localOperatorIds } from "./settings-environment";
import { containsPermissions, rolePermissions } from "./settings-policy";

export function ownerConfiguration() {
  return productionOwnerConfiguration(process.env);
}

export function hasOwnerPermissions(actor: Pick<AdminOperator, "permissions">) {
  return actor.permissions.length === rolePermissions.admin.length && containsPermissions(actor.permissions, rolePermissions.admin);
}

export function isProductionOwner(actor: Pick<AdminOperator, "githubId" | "active" | "permissions">) {
  const config = ownerConfiguration();
  return config?.githubId === actor.githubId && actor.active && hasOwnerPermissions(actor);
}

export function ownerAuthentication(actor: Pick<AdminOperator, "githubId" | "active" | "permissions">) {
  return isProductionOwner(actor) ? ownerConfiguration()!.authentication : null;
}

export async function lockOwnerOperatorIn(tx: Prisma.TransactionClient, githubId: number) {
  const [actor] = await tx.$queryRaw<Pick<AdminOperator, "githubId" | "active" | "permissions" | "revision">[]>`
    SELECT "githubId", active, permissions, revision FROM "AdminOperator" WHERE "githubId" = ${githubId} FOR SHARE
  `;
  return actor ?? null;
}

export async function ownerAccountAllowedIn(tx: Prisma.TransactionClient, githubId: number) {
  const [member] = await tx.$queryRaw<{ restrictedAt: Date | null }[]>`
    SELECT "restrictedAt" FROM "User" WHERE "githubId" = ${githubId} FOR SHARE
  `;
  return !member?.restrictedAt;
}

export async function ownerDatabaseMatchesIn(tx: Prisma.TransactionClient) {
  const target = productionOwnerDatabase(process.env);
  if (!target) return false;
  const [database] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
  return database?.name === target;
}

export function ownerCandidateIds() {
  const candidates = localOperatorIds(process.env.ADMIN_OWNER_CANDIDATE_IDS ?? "");
  const owner = ownerConfiguration();
  if (owner) candidates.delete(owner.githubId);
  return candidates;
}

export type OwnerSessionScope = {
  githubId: number;
  prefix: string | null;
  authentication: "github" | "totp";
  candidates: Set<number>;
} | null;
const ownerSessionTag = "owner:";

async function discardStaleSessionsIn(tx: Prisma.TransactionClient, where: Prisma.AdminSessionWhereInput) {
  const stale = await tx.adminSession.findFirst({ where, select: { digest: true } });
  if (stale) await tx.adminSession.deleteMany({ where });
}

export async function syncOwnerSessionsIn(tx: Prisma.TransactionClient): Promise<OwnerSessionScope | false> {
  if (process.env.ADMIN_REALM !== "production") return null;
  const config = ownerConfiguration();
  if (!config) {
    await discardStaleSessionsIn(tx, { digest: { startsWith: ownerSessionTag } });
    return process.env.ADMIN_OWNER_GITHUB_ID !== undefined || process.env.ADMIN_OWNER_AUTH !== undefined ? false : null;
  }
  if (!await ownerDatabaseMatchesIn(tx)) return false;
  const actor = await lockOwnerOperatorIn(tx, config.githubId);
  const keys = otpCredentials();
  const usable = actor && isProductionOwner(actor) && await ownerAccountAllowedIn(tx, config.githubId)
    && (config.authentication === "github" || otpReady(keys, config.githubId));
  const credentialFingerprint = digest(JSON.stringify([process.env.ADMIN_VERIFY_KEY ?? "",
    config.authentication === "totp" ? keys[String(config.githubId)] : null]));
  const prefix = usable && actor
    ? `${ownerSessionTag}${config.githubId}:${config.authentication}:${actor.revision}:${credentialFingerprint}:`
    : null;
  const candidates = new Set([...ownerCandidateIds()].filter(id => otpReady(keys, id)));
  await discardStaleSessionsIn(tx, {
    OR: [{ operatorId: { notIn: [...candidates] } }, { digest: { startsWith: ownerSessionTag } }],
    ...(prefix ? { NOT: { operatorId: config.githubId, digest: { startsWith: prefix } } } : {}),
  });
  return { ...config, prefix, candidates };
}
