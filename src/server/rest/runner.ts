import "server-only";
import { recordTokenUsage } from "@/server/tokens/api.server";
import { limitAccountRequest, limitProjectRequest } from "@/server/usage/api.server";
import { prisma } from "@/server/db";
import { projectAccess } from "@/server/projects/api.server";
import { findUserTokenByHash } from "@/server/tokens/api.server";
import { issueRunnerCredential } from "@/server/tokens/api";
import { projectForUser } from "@/server/projects/api.server";
import { runRunnerOp } from "@/server/runners/api.server";
import { makeRunnerCredentialRequest } from "./runner-credential-handler";
import { makeRunnerRequest } from "./runner-handler";
import { resolveRestScope } from "./scope";
import { saveModelCatalog } from "@/server/runners/api";

const runnerDeps = {
  requestLimit: limitProjectRequest,
  findUserTokenByHash,
  recordTokenUsage,
  projectFor: projectForUser,
  projectAccess,
  runnerOp: runRunnerOp,
};

export const runnerRequest = makeRunnerRequest(runnerDeps);

export const runnerCredentialRequest = makeRunnerCredentialRequest({
  findUserTokenByHash,
  recordTokenUsage,
  requestLimit: limitAccountRequest,
  issueRunnerCredential: (credential, at) => issueRunnerCredential(prisma, credential, at),
});

export async function publishModelCatalog(authorization: string | null, value: unknown): Promise<Response> {
  if (!value || typeof value !== "object" || !("catalog" in value)) return Response.json({ error: "Invalid catalog." }, { status: 400 });
  const scope = await resolveRestScope(runnerDeps, authorization, "project" in value && typeof value.project === "string" ? value.project : null);
  if (!scope.ok) return Response.json({ error: scope.reason }, { status: scope.status });
  const access = await projectAccess(scope.projectId);
  if (!access.available) return Response.json({ error: access.reason }, { status: 403 });
  const limit = await limitProjectRequest(scope.projectId);
  if (limit) return Response.json({ error: limit.reason }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } });
  const saved = await saveModelCatalog(prisma, scope.projectId, value.catalog);
  return Response.json(saved, { status: saved.ok ? 200 : 400 });
}
