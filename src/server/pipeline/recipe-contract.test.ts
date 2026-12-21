import assert from "node:assert/strict";
import { it } from "node:test";
import { createStepRegistry } from "@harness/app-core/pipeline/step-contract";
import { recipeKey, resolveRecipe, type PublishedRecipe, type RecipeRef, type RecipeSlot } from "@harness/app-core/pipeline/recipe-contract";

const ref = (id: string, revision = 1) => ({ id, revision });
const include = (id: string, revision = 1, approvalBefore?: true): RecipeSlot => ({ use: "include", recipe: ref(id, revision), approvalBefore });
const step = (slot: string, type = "transform", revision = 1): RecipeSlot => ({ use: "step", slot, contract: { type, revision } });
const recipe = (id: string, slots: RecipeSlot[], revision = 1): PublishedRecipe => ({ ref: ref(id, revision), title: id, purpose: "purpose", tags: ["course-design"], slots });
const registry = createStepRegistry(["transform", "review"].map(type => ({
  ref: { type, revision: 1 }, capabilities: [type], resumable: type === "review", acceptsInput: () => true, acceptsResult: () => true,
})));
const library = (recipes: PublishedRecipe[]) => {
  const indexed = new Map(recipes.map(row => [recipeKey(row.ref), row]));
  return async (wanted: RecipeRef) => indexed.get(recipeKey(wanted)) ?? null;
};

it("pins the versioned dependency closure and applies a gate to the first expanded step", async () => {
  const reader = library([
    recipe("root", [step("intro"), include("fragment", 1, true)]),
    recipe("fragment", [include("inner")]),
    recipe("inner", [step("approval", "review")]),
    recipe("fragment", [step("different")], 2),
  ]);
  assert.deepEqual(await resolveRecipe(ref("root"), reader, registry), {
    revisions: [ref("root"), ref("fragment"), ref("inner")],
    steps: [
      { slot: "intro", contract: { type: "transform", revision: 1 }, approvalBefore: false, capabilities: ["transform"] },
      { slot: "approval", contract: { type: "review", revision: 1 }, approvalBefore: true, capabilities: ["review"] },
    ],
  });
});

it("will not replace an unavailable exact revision even when another published revision exists", async () => {
  await assert.rejects(resolveRecipe(ref("root"), library([
    recipe("root", [include("fragment")]), recipe("fragment", [step("new")], 2),
  ]), registry), { message: "A published recipe revision is unavailable." });
});

it("refuses cycles, duplicate shared fragments across branches, unavailable nested data and unsupported contracts", async () => {
  const cases: { rows: PublishedRecipe[]; message: string }[] = [
    { rows: [recipe("root", [include("fragment")]), recipe("fragment", [include("root")])], message: "Shared recipes can't include each other in a loop." },
    { rows: [recipe("root", [include("left"), include("right")]), recipe("left", [include("leaf")]), recipe("right", [include("leaf", 2)]), recipe("leaf", [step("once")]), recipe("leaf", [step("twice")], 2)], message: "A shared recipe appears twice in this composition." },
    { rows: [recipe("root", [include("intermediate")]), recipe("intermediate", [include("private-fragment")])], message: "A published recipe revision is unavailable." },
    { rows: [recipe("root", [step("old", "transform", 2)])], message: "A shared recipe uses an unsupported step contract." },
    { rows: [recipe("root", [step("same"), include("fragment")]), recipe("fragment", [step("same")])], message: "A shared recipe has a missing or duplicate step slot." },
  ];
  for (const { rows, message } of cases) await assert.rejects(resolveRecipe(ref("root"), library(rows), registry), { message });
});
