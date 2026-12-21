export type RecipeSummary = { recipeId: string; revision: number; title: string; purpose: string; tags: readonly string[] };
export type SharedRecipeDiscovery = { requiredInputs: readonly string[]; previewBlock: string | null; hasWorkspace: boolean };
export type CatalogAvailability = "all" | "available" | "setup";

export function matchSharedRecipes(recipes: readonly RecipeSummary[], discovery: SharedRecipeDiscovery, query: string, availability: CatalogAvailability) {
  const needsSetup = discovery.previewBlock !== null || !discovery.hasWorkspace;
  if ((availability === "available" && needsSetup) || (availability === "setup" && !needsSetup)) return [];
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return recipes.filter(recipe => {
    const text = [recipe.title, recipe.purpose, ...recipe.tags, ...discovery.requiredInputs].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}
