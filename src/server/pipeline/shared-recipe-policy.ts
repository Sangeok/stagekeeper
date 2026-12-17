import { isRecipeRef, recipeKey, RecipeRejection, type RecipeRef } from "@harness/app-core/pipeline/recipe-contract";
import type { Prisma } from "@/generated/prisma/client";
import { routingIdentity } from "@harness/app-core/pipeline/model-policy.mjs";
import { materializeSharedRecipeIn } from "./shared-recipes";
import { PipelineRejection } from "./lock-pipeline";

type Tx = Prisma.TransactionClient;
export const SHARED_UNAVAILABLE = "A shared recipe revision or project binding is no longer available.";
export type SharedRecipePin = NonNullable<Awaited<ReturnType<typeof materializeSharedRecipeIn>>["pin"]> & { pipelineId: string };

export async function lockSharedRecipeRevisionsIn(tx: Tx, refs: readonly RecipeRef[]) {
  const distinct = new Map(refs.map(ref => [recipeKey(ref), ref]));
  for (const [, ref] of [...distinct].sort(([a], [b]) => a.localeCompare(b))) {
    const live = await tx.$queryRaw<{ recipeId: string }[]>`
      SELECT "recipeId" FROM "SharedPipelineRecipe"
      WHERE "recipeId" = ${ref.id} AND revision = ${ref.revision} AND "revokedAt" IS NULL FOR SHARE`;
    if (live.length !== 1) throw new PipelineRejection(SHARED_UNAVAILABLE);
  }
}

export async function sharedRecipePinsIn(tx: Tx, projectId: string, ids: readonly string[], plan: string): Promise<SharedRecipePin[]> {
  if (!ids.length) return [];
  const bindings = await tx.pipelineRecipeBinding.findMany({ where: { pipelineId: { in: [...ids] }, pipeline: { projectId, archivedAt: null } },
    select: { pipelineId: true, recipeId: true, revision: true, revokedAt: true }, orderBy: { pipelineId: "asc" } });
  const pins: SharedRecipePin[] = [];
  const recipes = new Set<string>();
  for (const binding of bindings) {
    if (binding.revokedAt !== null) throw new PipelineRejection(SHARED_UNAVAILABLE);
    try {
      const { pin } = await materializeSharedRecipeIn(tx, { id: binding.recipeId, revision: binding.revision }, plan, "include");
      if (!pin) throw new PipelineRejection(SHARED_UNAVAILABLE);
      for (const ref of pin.closure.revisions) {
        if (recipes.has(ref.id)) throw new PipelineRejection("A shared recipe appears twice in this composition.");
        recipes.add(ref.id);
      }
      pins.push({ pipelineId: binding.pipelineId, ...pin });
    } catch (error) {
      if (error instanceof RecipeRejection) throw new PipelineRejection(error.message);
      throw error;
    }
  }
  return pins;
}

export async function assertSharedRecipeRunIn(tx: Tx, projectId: string, value: unknown, plan: string, options: { lock?: boolean; workspaceAgent?: string | null } = {}) {
  if (value === null || value === undefined) return;
  if (!Array.isArray(value) || !value.length) throw new PipelineRejection(SHARED_UNAVAILABLE);
  if (options.workspaceAgent) {
    const agent = options.workspaceAgent;
    const workspace = options.lock === false
      ? await tx.workspace.findFirst({ where: { projectId, agent }, select: { id: true } })
      : (await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Workspace" WHERE "projectId" = ${projectId} AND agent = ${agent} FOR SHARE`)[0];
    if (!workspace) throw new PipelineRejection("Connect a workspace for this work in the current project.");
  }
  const refs: RecipeRef[] = [];
  for (const pin of value) {
    if (!pin || typeof pin.pipelineId !== "string" || !isRecipeRef(pin.ref)) throw new PipelineRejection(SHARED_UNAVAILABLE);
    const binding = await tx.pipelineRecipeBinding.findFirst({ where: {
      pipelineId: pin.pipelineId, recipeId: pin.ref.id, revokedAt: null, pipeline: { projectId },
    }, select: { pipelineId: true } });
    if (!binding) throw new PipelineRejection(SHARED_UNAVAILABLE);
    try {
      const current = await materializeSharedRecipeIn(tx, pin.ref, plan, "include");
      // A current binding grants use of the recorded revision, not of a mutable
      // latest pointer. An explicit upgrade doesn't change historical runs.
      if (!current.pin || routingIdentity(pin.closure) !== routingIdentity(current.pin.closure)) throw new PipelineRejection(SHARED_UNAVAILABLE);
      refs.push(...current.pin.closure.revisions);
    } catch (error) {
      if (error instanceof RecipeRejection) throw new PipelineRejection(SHARED_UNAVAILABLE);
      throw error;
    }
  }
  if (options.lock !== false) await lockSharedRecipeRevisionsIn(tx, refs);
}

export async function sharedRecipeRunIssueIn(...args: Parameters<typeof assertSharedRecipeRunIn>): Promise<string | null> {
  try { await assertSharedRecipeRunIn(...args); return null; }
  catch (error) {
    if (error instanceof PipelineRejection) return error.message;
    throw error;
  }
}
