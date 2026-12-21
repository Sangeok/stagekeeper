import type { StepContractRef, StepRegistry } from "./step-contract";

export type RecipeRef = Readonly<{ id: string; revision: number }>;
export type RecipeSlot =
  | Readonly<{ use: "step"; slot: string; contract: StepContractRef; approvalBefore?: true }>
  | Readonly<{ use: "include"; recipe: RecipeRef; approvalBefore?: true }>;
export type PublishedRecipe = Readonly<{
  ref: RecipeRef;
  title: string;
  purpose: string;
  tags: readonly string[];
  slots: readonly RecipeSlot[];
}>;
export type ResolvedRecipeStep = Readonly<{
  slot: string;
  contract: StepContractRef;
  approvalBefore: boolean;
  capabilities: readonly string[];
}>;
export type RecipeClosure = Readonly<{
  revisions: readonly RecipeRef[];
  steps: readonly ResolvedRecipeStep[];
}>;

const idPattern = /^[a-z][a-z0-9-]*$/;

export function isRecipeRef(value: unknown): value is RecipeRef {
  return !!value && typeof value === "object" && "id" in value && typeof value.id === "string" && idPattern.test(value.id) && value.id.length <= 80
    && "revision" in value && typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision > 0 && value.revision <= 2_147_483_647;
}

export function recipeKey(ref: RecipeRef): string { return `${ref.id}@${ref.revision}`; }

export class RecipeRejection extends Error {}

function sameRef(requested: RecipeRef, actual: RecipeRef): boolean {
  return isRecipeRef(actual) && requested.id === actual.id && requested.revision === actual.revision;
}

// Load only exact published references. The supplied reader filters authority at
// every edge. Unknown, private and unavailable references are indistinguishable.
export async function resolveRecipe(
  root: RecipeRef,
  readPublished: (ref: RecipeRef) => Promise<PublishedRecipe | null>,
  registry: StepRegistry,
): Promise<RecipeClosure> {
  const revisions: RecipeRef[] = [];
  const steps: ResolvedRecipeStep[] = [];
  const usedRecipes = new Set<string>(), activeRecipes = new Set<string>(), usedSlots = new Set<string>();
  const enter = async (requested: RecipeRef, approvalBefore: boolean) => {
    if (!isRecipeRef(requested)) throw new RecipeRejection("Choose an exact published recipe revision.");
    if (activeRecipes.has(requested.id)) throw new RecipeRejection("Shared recipes can't include each other in a loop.");
    if (usedRecipes.has(requested.id)) throw new RecipeRejection("A shared recipe appears twice in this composition.");
    const recipe = await readPublished(requested);
    if (!recipe || !sameRef(requested, recipe.ref)) throw new RecipeRejection("A published recipe revision is unavailable.");
    if (!Array.isArray(recipe.slots) || !recipe.slots.length) throw new RecipeRejection("A shared recipe needs at least one step.");
    usedRecipes.add(requested.id);
    activeRecipes.add(requested.id);
    revisions.push({ ...requested });
    return { recipe, approvalBefore, index: 0 };
  };
  const frames = [await enter(root, false)];
  while (frames.length) {
    const frame = frames[frames.length - 1];
    if (frame.index === frame.recipe.slots.length) {
      activeRecipes.delete(frame.recipe.ref.id);
      frames.pop();
      continue;
    }
    const slot = frame.recipe.slots[frame.index++];
    if (!slot || (slot.approvalBefore !== undefined && slot.approvalBefore !== true)) throw new RecipeRejection("Invalid shared recipe slot.");
    const approvalBefore = (frame.index === 1 && frame.approvalBefore) || slot.approvalBefore === true;
    if (slot.use === "include") {
      frames.push(await enter(slot.recipe, approvalBefore));
    } else if (slot.use === "step") {
      const contract = registry.resolve(slot.contract);
      if (!contract) throw new RecipeRejection("A shared recipe uses an unsupported step contract.");
      if (typeof slot.slot !== "string" || !/^[a-z][a-z0-9-]*(?:#[2-9][0-9]*|#[1-9][0-9]+)?$/.test(slot.slot) || usedSlots.has(slot.slot)) {
        throw new RecipeRejection("A shared recipe has a missing or duplicate step slot.");
      }
      usedSlots.add(slot.slot);
      steps.push({ slot: slot.slot, contract: { ...contract.ref }, capabilities: [...contract.capabilities], approvalBefore });
    } else {
      throw new RecipeRejection("Invalid shared recipe slot.");
    }
  }
  return { revisions, steps };
}
