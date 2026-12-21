import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import type { PublishedRecipe, RecipeSlot } from "../../../packages/app-core/pipeline/recipe-contract";
import { listSharedRecipesIn, materializeSharedRecipeIn, publishCuratedRecipeIn } from "../../../src/server/pipeline/shared-recipes";
import { connections } from "./support";

const slot = (id: string, approvalBefore?: true): RecipeSlot => ({ use: "step", slot: id, contract: { type: "development", revision: 1 }, approvalBefore });
const recipe = (id: string, revision: number, slots: RecipeSlot[]): PublishedRecipe =>
  ({ ref: { id, revision }, title: "Review release notes", purpose: "Review evidence before delivery", tags: ["editorial"], slots });

it("keeps published revisions immutable and distinguishes an independent copy from an exact shared include", async () => {
  const pool = connections(1); const [db] = pool.all;
  const fragmentId = `fragment-${randomUUID()}`, parentId = `parent-${randomUUID()}`;
  const leaf = recipe(fragmentId, 1, [slot("qa", true)]);
  const parent = recipe(parentId, 1, [{ use: "include", recipe: leaf.ref }]);
  try {
    await db.$transaction(async tx => {
      await publishCuratedRecipeIn(tx, leaf);
      await publishCuratedRecipeIn(tx, parent);
      await publishCuratedRecipeIn(tx, recipe(fragmentId, 2, [slot("doc-auditor")]));
    });
    const copy = await db.$transaction(tx => materializeSharedRecipeIn(tx, parent.ref, "pro", "copy"));
    const pinned = await db.$transaction(tx => materializeSharedRecipeIn(tx, parent.ref, "pro", "include"));
    assert.deepEqual(copy, { title: parent.title, definition: { steps: ["qa"], gates: ["before-qa"] }, pin: null });
    assert.deepEqual(pinned, {
      ...copy, pin: { ref: parent.ref, closure: { revisions: [parent.ref, leaf.ref],
        steps: [{ slot: "qa", contract: { type: "development", revision: 1 }, approvalBefore: true, capabilities: ["development-project"] }] } },
    });
    const after = await db.$transaction(tx => materializeSharedRecipeIn(tx, parent.ref, "pro", "include"));
    assert.deepEqual(after, pinned);
    await assert.rejects(db.sharedPipelineRecipe.update({ where: { recipeId_revision: { recipeId: fragmentId, revision: 1 } },
      data: { slots: [{ use: "step", slot: "doc-auditor" }] } }), /cannot be changed/);
  } finally { await pool.disconnect(); }
});

it("keeps hidden revisions resolvable, but a transitive revocation blocks inclusion and further publication", async () => {
  const pool = connections(1); const [db] = pool.all;
  const leaf = recipe(`leaf-${randomUUID()}`, 1, [slot("verify")]);
  const parent = recipe(`root-${randomUUID()}`, 1, [{ use: "include", recipe: leaf.ref }]);
  const where = { recipeId_revision: { recipeId: leaf.ref.id, revision: leaf.ref.revision } };
  try {
    await db.$transaction(async tx => { await publishCuratedRecipeIn(tx, leaf); await publishCuratedRecipeIn(tx, parent); });
    await db.sharedPipelineRecipe.update({ where, data: { hiddenAt: new Date() } });
    const catalog = await db.$transaction(listSharedRecipesIn);
    assert.ok(catalog.some(row => row.recipeId === parent.ref.id));
    assert.ok(!catalog.some(row => row.recipeId === leaf.ref.id));
    assert.deepEqual((await db.$transaction(tx => materializeSharedRecipeIn(tx, parent.ref, "pro", "include"))).definition.steps, ["verify"]);
    await db.sharedPipelineRecipe.update({ where, data: { revokedAt: new Date() } });
    await assert.rejects(db.$transaction(tx => materializeSharedRecipeIn(tx, parent.ref, "pro", "include")), /revision is unavailable/);
    await assert.rejects(db.$transaction(tx => publishCuratedRecipeIn(tx, { ...parent, ref: { ...parent.ref, revision: 2 } })), /revision is unavailable/);
    assert.equal(await db.sharedPipelineRecipe.count({ where: { recipeId: parent.ref.id } }), 1);
  } finally { await pool.disconnect(); }
});
