import { createHash, randomUUID } from "node:crypto";
import { routingIdentity } from "@harness/app-core/pipeline/model-policy.mjs";
import { allowsPipelineEdit, PIPELINE_EDIT_PLAN_GATE, recompose, validateGraph } from "@harness/app-core/pipeline/pipeline.mjs";
import { RecipeRejection, isRecipeRef, type RecipeRef } from "@harness/app-core/pipeline/recipe-contract";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { readProjectAccessIn, READ_OPTIONS } from "@/server/projects/api";
import { pipelineInputReason } from "./input-validation";
import { PipelineRejection, requirePipelineEdit, withPipelineWrite } from "./lock-pipeline";
import { listSharedRecipesIn, materializeSharedRecipeIn } from "./shared-recipes";
import { lockSharedRecipeRevisionsIn, SHARED_UNAVAILABLE } from "./shared-recipe-policy";
import { DEFAULT_PIPELINE_NAME, ensureExecutionVersion, loadPipelineDefinitionIn, loadPipelinesViewIn } from "./run-service";

type Tx = Prisma.TransactionClient;
type Identity = { projectId: string; userId: string };
type Choice = { ref: RecipeRef; mode: "copy" | "include" };
type Upgrade = { pipelineId: string; revision: number };
const keyFor = (value: unknown) => createHash("sha256").update(routingIdentity(value)).digest("hex");
const invalid = "Choose a published revision and a reuse method.";
const stale = "The recipe or project changed. Open the preview again.";

function checkChoice(choice: Choice) {
  if (!choice || !isRecipeRef(choice.ref) || (choice.mode !== "copy" && choice.mode !== "include")) throw new PipelineRejection(invalid);
}
function checkUpgrade(upgrade: Upgrade) {
  if (!upgrade || typeof upgrade.pipelineId !== "string" || !Number.isSafeInteger(upgrade.revision) || upgrade.revision < 1) throw new PipelineRejection(invalid);
}
async function recipeResult<T>(run: () => Promise<T>) {
  try { return { ok: true as const, item: await run() }; }
  catch (error) {
    if (error instanceof PipelineRejection || error instanceof RecipeRejection) return { ok: false as const, reason: error.message };
    throw error;
  }
}

type ProjectAccess = Awaited<ReturnType<typeof readProjectAccessIn>>;
function withRecipeRead<T>(db: PrismaClient, identity: Identity, read: (tx: Tx, access: ProjectAccess) => Promise<T>, edit = true) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    if (!await tx.project.findFirst({ where: { id: identity.projectId, ownerUserId: identity.userId }, select: { id: true } })) throw new PipelineRejection("Project not found.");
    const access = await readProjectAccessIn(tx, identity.projectId);
    if (edit) {
      if (!access.available) throw new PipelineRejection(access.reason);
      requirePipelineEdit(access.plan);
    }
    return read(tx, access);
  }, READ_OPTIONS);
}

export function sharedRecipeCatalog(db: PrismaClient, identity: Identity) {
  return recipeResult(() => withRecipeRead(db, identity, async (tx, access) => ({
    recipes: await listSharedRecipesIn(tx),
    // The only currently registered shared runtime is the development adapter.
    // Check project facts once, never load recipe bodies or work-item evidence for the catalog.
    discovery: {
      requiredInputs: ["Development repository", "Selected work", "Matching workspace"],
      previewBlock: !access.available ? access.reason : allowsPipelineEdit(access.plan) ? null : PIPELINE_EDIT_PLAN_GATE,
      hasWorkspace: (await tx.workspace.findFirst({ where: { projectId: identity.projectId }, select: { id: true } })) !== null,
    },
    bindings: await tx.pipelineRecipeBinding.findMany({
      where: { pipeline: { projectId: identity.projectId } },
      select: { pipelineId: true, recipeId: true, revision: true, revokedAt: true, pipeline: { select: { name: true, archivedAt: true } } },
      orderBy: { pipelineId: "asc" },
    }),
  }), false));
}

async function importPreviewIn(tx: Tx, projectId: string, plan: string, choice: Choice) {
  checkChoice(choice);
  const snapshot = await materializeSharedRecipeIn(tx, choice.ref, plan, "include");
  if (!snapshot.pin) throw new PipelineRejection(SHARED_UNAVAILABLE);
  const inputHint = pipelineInputReason({ nodes: snapshot.definition.steps, gates: snapshot.definition.gates },
    { status: "proposed", active: false, hasPlan: false, hasValidation: false, hasImplementation: false });
  return { ...snapshot, pin: snapshot.pin, key: keyFor([projectId, plan, choice.mode, snapshot]), mode: choice.mode, inputHint,
    capabilities: [...new Set(snapshot.pin.closure.steps.flatMap(step => step.capabilities))] };
}

export function previewSharedRecipe(db: PrismaClient, identity: Identity, choice: Choice) {
  return recipeResult(() => withRecipeRead(db, identity, (tx, access) => importPreviewIn(tx, identity.projectId, access.plan, choice)));
}

export function importSharedRecipe(db: PrismaClient, identity: Identity, choice: Choice, expectedKey: string, name: string) {
  return recipeResult(() => withPipelineWrite(db, identity.projectId, identity.userId, async ({ tx, plan }) => {
    requirePipelineEdit(plan);
    const preview = await importPreviewIn(tx, identity.projectId, plan, choice);
    if (preview.key !== expectedKey) throw new PipelineRejection(stale);
    await lockSharedRecipeRevisionsIn(tx, preview.pin.closure.revisions);
    if (typeof name !== "string" || !name.trim() || name.trim().length > 40) throw new PipelineRejection("Use 1 to 40 characters for the pipeline name.");
    const project = await tx.project.findUniqueOrThrow({ where: { id: identity.projectId }, select: { defaultPipelineId: true } });
    if ((project.defaultPipelineId === null && name.trim() === DEFAULT_PIPELINE_NAME)
      || await tx.pipeline.findFirst({ where: { projectId: identity.projectId, name: name.trim(), archivedAt: null }, select: { id: true } })) throw new PipelineRejection("Another pipeline already uses this name. Choose a different one.");
    const id = randomUUID();
    await tx.pipeline.create({ data: {
      id, projectId: identity.projectId, name: name.trim(), createdBy: identity.userId,
      definitions: { create: { version: 1, ...preview.definition, createdBy: identity.userId } },
      ...(preview.mode === "include" ? { recipeBinding: { create: { recipeId: preview.pin.ref.id, revision: preview.pin.ref.revision } } } : {}),
    } });
    if (validateGraph({ nodes: preview.definition.steps, gates: preview.definition.gates }, plan).ok) await ensureExecutionVersion(tx, identity.projectId, id);
    return { id };
  }));
}

async function upgradePreviewIn(tx: Tx, projectId: string, plan: string, input: Upgrade) {
  checkUpgrade(input);
  const binding = await tx.pipelineRecipeBinding.findFirst({ where: { pipelineId: input.pipelineId, revokedAt: null, pipeline: { projectId, archivedAt: null } },
    select: { pipelineId: true, recipeId: true, revision: true, pipeline: { select: { definitions: { orderBy: { version: "desc" }, take: 1,
      select: { version: true, steps: true, gates: true } } } } } });
  if (!binding || input.revision <= binding.revision || !binding.pipeline.definitions[0]) throw new PipelineRejection("Choose a newer published revision of this linked recipe.");
  const current = binding.pipeline.definitions[0];
  const target = await importPreviewIn(tx, projectId, plan, { ref: { id: binding.recipeId, revision: input.revision }, mode: "include" });
  return { key: keyFor([projectId, input.pipelineId, binding.revision, current, target.key]), fromRevision: binding.revision,
    current, target };
}

export function previewSharedRecipeUpgrade(db: PrismaClient, identity: Identity, input: Upgrade) {
  return recipeResult(() => withRecipeRead(db, identity, (tx, access) => upgradePreviewIn(tx, identity.projectId, access.plan, input)));
}

export function upgradeSharedRecipe(db: PrismaClient, identity: Identity, input: Upgrade, expectedKey: string) {
  return recipeResult(() => withPipelineWrite(db, identity.projectId, identity.userId, async ({ tx, plan }) => {
    requirePipelineEdit(plan);
    const preview = await upgradePreviewIn(tx, identity.projectId, plan, input);
    if (preview.key !== expectedKey) throw new PipelineRejection(stale);
    const target = preview.target;
    await lockSharedRecipeRevisionsIn(tx, target.pin.closure.revisions);
    const view = await loadPipelinesViewIn(tx, identity.projectId);
    const definitions = Object.fromEntries(view.pipelines.map(item => [item.id, item.definition]));
    const mustRun = view.pipelines.filter(item => item.isDefault || Object.values(view.rules).includes(item.id)).map(item => item.id);
    const composed = recompose(input.pipelineId, { ...definitions, [input.pipelineId]: target.definition }, mustRun, plan);
    if (!composed.ok) throw new PipelineRejection(composed.reason);
    await tx.pipelineRecipeBinding.update({ where: { pipelineId: input.pipelineId }, data: { revision: input.revision } });
    await tx.pipelineDefinition.create({ data: { pipelineId: input.pipelineId, version: preview.current.version + 1, ...target.definition, createdBy: identity.userId } });
    for (const [id, graph] of Object.entries(composed.runnable)) {
      if (graph) await ensureExecutionVersion(tx, identity.projectId, id);
      else await loadPipelineDefinitionIn(tx, identity.projectId, id, plan);
    }
    return { id: input.pipelineId };
  }));
}

export function revokeSharedRecipeBinding(db: PrismaClient, identity: Identity, pipelineId: string) {
  return recipeResult(() => withPipelineWrite(db, identity.projectId, identity.userId, async ({ tx, plan }) => {
    requirePipelineEdit(plan);
    const revoked = await tx.pipelineRecipeBinding.updateMany({ where: { pipelineId, revokedAt: null, pipeline: { projectId: identity.projectId } },
      data: { revokedAt: new Date() } });
    if (revoked.count !== 1) throw new PipelineRejection(SHARED_UNAVAILABLE);
    return null;
  }));
}
