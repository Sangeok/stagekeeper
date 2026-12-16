import assert from "node:assert/strict";
import { it } from "node:test";
import { PIPELINE_EDIT_PLAN_GATE } from "../../../packages/app-core/pipeline/pipeline.mjs";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { sharedRecipeCatalog, previewSharedRecipe } from "../../../src/server/pipeline/api";
import { cleanup, connections, fixture } from "./support";

it("lists summaries for more than a thousand published recipes and reads only the chosen exact closure", async () => {
  const pool = connections(1), [db] = pool.all;
  const f = await fixture(db, { plan: "pro" });
  try {
    await db.sharedPipelineRecipe.createMany({ data: Array.from({ length: 1_100 }, (_, index) => ({
      recipeId: `scale-${f.id}-${index}`, revision: 1, title: `Fixture ${index}`, purpose: "Check metadata projection",
      tags: ["unlisted-field"], slots: [{ use: "step", slot: "qa", contract: { type: "development", revision: 1 } }],
    })) });
    const bodyReads: string[] = [], listReads: boolean[] = [];
    const tracked = db.$extends({ query: { sharedPipelineRecipe: {
      findMany({ args, query }) { listReads.push(args.select?.slots === true); return query(args); },
      findUnique({ args, query }) { bodyReads.push(args.where.recipeId_revision?.recipeId ?? "not an exact lookup"); return query(args); },
    } } }) as unknown as PrismaClient;
    const identity = { projectId: f.projectId, userId: f.userId };
    const list = await sharedRecipeCatalog(tracked, identity);
    assert.ok(list.ok);
    assert.equal(list.item.recipes.filter(row => row.recipeId.startsWith(`scale-${f.id}-`)).length, 1_100);
    assert.deepEqual(listReads, [false]);
    assert.deepEqual(bodyReads, []);
    assert.deepEqual(list.item.discovery, {
      requiredInputs: ["Development repository", "Selected work", "Matching workspace"], previewBlock: null, hasWorkspace: true,
    });
    assert.ok(!list.item.recipes.some(row => "slots" in row));
    const preview = await previewSharedRecipe(tracked, identity, { ref: { id: "review-and-accept-implementation", revision: 1 }, mode: "include" });
    assert.ok(preview.ok);
    assert.deepEqual(preview.item.definition, { steps: ["impl-verify", "qa", "accept"], gates: ["before-accept"] });
    assert.deepEqual(bodyReads, ["review-and-accept-implementation", "implementation-quality-checks"]);
  } finally { try { await cleanup(db, f.userId); } finally { await pool.disconnect(); } }
});

it("reports only the selected project's readiness and keeps preview and Run checks separate", async () => {
  const pool = connections(1), [db] = pool.all;
  const entitled = await fixture(db, { plan: "pro" });
  const readOnly = await fixture(db);
  const review = { ref: { id: "review-and-accept-implementation", revision: 1 }, mode: "include" } as const;
  try {
    await db.workspace.deleteMany({ where: { projectId: entitled.projectId } });
    const list = await sharedRecipeCatalog(db, entitled);
    assert.ok(list.ok);
    assert.deepEqual([list.item.discovery.previewBlock, list.item.discovery.hasWorkspace], [null, false]);
    const preview = await previewSharedRecipe(db, entitled, review);
    assert.ok(preview.ok, JSON.stringify(preview));
    assert.equal(preview.item.inputHint, "Choose work with a completed implementation to check.");
    const free = await sharedRecipeCatalog(db, readOnly);
    assert.ok(free.ok);
    assert.deepEqual([free.item.discovery.previewBlock, free.item.discovery.hasWorkspace], [PIPELINE_EDIT_PLAN_GATE, true]);
    assert.deepEqual(await previewSharedRecipe(db, readOnly, review), { ok: false, reason: PIPELINE_EDIT_PLAN_GATE });
    assert.deepEqual(await sharedRecipeCatalog(db, { projectId: entitled.projectId, userId: readOnly.userId }), { ok: false, reason: "Project not found." });
    assert.equal(await db.pipelineRecipeBinding.count({ where: { pipeline: { projectId: entitled.projectId } } }), 0);
  } finally {
    try { await cleanup(db, entitled.userId); await cleanup(db, readOnly.userId); } finally { await pool.disconnect(); }
  }
});
