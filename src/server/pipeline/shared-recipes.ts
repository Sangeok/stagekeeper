import { createStepRegistry } from "@harness/app-core/pipeline/step-contract";
import { isRecipeRef, recipeKey, RecipeRejection, resolveRecipe, type PublishedRecipe, type RecipeRef, type RecipeSlot } from "@harness/app-core/pipeline/recipe-contract";
import { gateId, validateDefinition, type Definition } from "@harness/app-core/pipeline/pipeline.mjs";
import { isDevelopmentStep, slotAgent } from "@harness/app-core/pipeline/development-steps.mjs";
import { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;
// Deliberately only the interpreter already available in production. Non-dev
// contract fixtures do not become registered by publication or catalog labels.
const development = createStepRegistry([{
  ref: { type: "development", revision: 1 },
  capabilities: ["development-project"],
  resumable: false,
  acceptsInput: () => false,
  acceptsResult: () => false,
}]);

function publishColumns(recipe: PublishedRecipe) {
  if (!isRecipeRef(recipe.ref) || !recipe.title.trim() || recipe.title.length > 40 || !recipe.purpose.trim()
    || recipe.tags.some(tag => !tag.trim())) throw new RecipeRejection("Invalid shared recipe metadata.");
  return {
    recipeId: recipe.ref.id,
    revision: recipe.ref.revision,
    title: recipe.title,
    purpose: recipe.purpose,
    tags: [...recipe.tags],
    slots: recipe.slots.map(slot => slot.use === "include"
      ? { use: slot.use, recipe: { id: slot.recipe.id, revision: slot.recipe.revision }, ...(slot.approvalBefore ? { approvalBefore: true } : {}) }
      : { use: slot.use, slot: slot.slot, contract: { type: slot.contract.type, revision: slot.contract.revision }, ...(slot.approvalBefore ? { approvalBefore: true } : {}) }),
  } satisfies Prisma.SharedPipelineRecipeCreateInput;
}

async function readRevision(tx: Tx, ref: RecipeRef): Promise<PublishedRecipe | null> {
  const row = await tx.sharedPipelineRecipe.findUnique({ where: { recipeId_revision: { recipeId: ref.id, revision: ref.revision } } });
  if (!row || row.revokedAt !== null) return null;
  return { ref: { id: row.recipeId, revision: row.revision }, title: row.title, purpose: row.purpose, tags: row.tags, slots: row.slots as unknown as RecipeSlot[] };
}

export function hasSharedProjectWork(nodes: readonly string[]) {
  return nodes.some(node => ["work-discoverer", "work-assigner", "feature-scout"].includes(slotAgent(node) ?? ""));
}

async function resolveDevelopmentRecipe(ref: RecipeRef, read: (ref: RecipeRef) => Promise<PublishedRecipe | null>, plan: string) {
  const closure = await resolveRecipe(ref, read, development);
  const definition: Definition = { steps: closure.steps.map(step => step.slot),
    gates: closure.steps.filter(step => step.approvalBefore).map(step => gateId(step.slot)) };
  if (hasSharedProjectWork(definition.steps)) throw new RecipeRejection("A linked shared recipe cannot include project discovery or assignment.");
  if (definition.steps.some(step => !isDevelopmentStep(step))) throw new RecipeRejection("A shared recipe uses an unsupported development step.");
  const valid = validateDefinition(definition, plan);
  if (!valid.ok) throw new RecipeRejection(valid.reason);
  return { closure, definition };
}

// Internal trusted curation only, not a project authoring action. Local or
// project-private data has no resolver here and cannot be published by reference.
export async function publishCuratedRecipeIn(tx: Tx, recipe: PublishedRecipe) {
  await resolveDevelopmentRecipe(recipe.ref, ref => recipeKey(ref) === recipeKey(recipe.ref) ? Promise.resolve(recipe) : readRevision(tx, ref), "max");
  return tx.sharedPipelineRecipe.create({ data: publishColumns(recipe), select: { recipeId: true, revision: true } });
}

export function listSharedRecipesIn(tx: Tx) {
  return tx.sharedPipelineRecipe.findMany({ where: { hiddenAt: null, revokedAt: null },
    select: { recipeId: true, revision: true, title: true, purpose: true, tags: true },
    orderBy: [{ title: "asc" }, { recipeId: "asc" }, { revision: "desc" }],
  });
}

export async function materializeSharedRecipeIn(tx: Tx, ref: RecipeRef, plan: string, mode: "copy" | "include") {
  if (!isRecipeRef(ref)) throw new RecipeRejection("Choose an exact published recipe revision.");
  const root = await readRevision(tx, ref);
  if (!root) throw new RecipeRejection("A published recipe revision is unavailable.");
  const { closure, definition } = await resolveDevelopmentRecipe(ref, next => recipeKey(next) === recipeKey(ref) ? Promise.resolve(root) : readRevision(tx, next), plan);
  return { title: root.title, definition, ...(mode === "include" ? { pin: { ref, closure } } : { pin: null }) };
}
