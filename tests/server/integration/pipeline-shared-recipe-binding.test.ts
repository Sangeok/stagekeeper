import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import type { PublishedRecipe, RecipeSlot } from "../../../packages/app-core/pipeline/recipe-contract";
import {
  archivePipeline, createBoardService, importSharedRecipe, nextFor, preparePipelineRun, previewSharedRecipe, previewSharedRecipeUpgrade,
  revokeSharedRecipeBinding, savePipelineDefinition, setDefaultPipeline, sharedRecipeCatalog, upgradeSharedRecipe,
} from "../../../src/server/pipeline/api";
import { createToolDeps } from "../../../src/server/mcp/deps";
import { publishCuratedRecipeIn } from "../../../src/server/pipeline/shared-recipes";
import { cleanup, connections, fixture } from "./support";

const stage = (slot: string, approvalBefore?: true): RecipeSlot => ({ use: "step", slot, contract: { type: "development", revision: 1 }, approvalBefore });
const revision = (id: string, version: number, slots: RecipeSlot[]): PublishedRecipe => ({ ref: { id, revision: version }, title: "Delivery", purpose: "Review approved changes", tags: ["editorial"], slots });

it("imports explicitly without routing, rejects stale preview, and preserves the exact old assigned run after upgrade", async () => {
  const pool = connections(1), [db] = pool.all;
  const f = await fixture(db, { plan: "pro", status: "proposed" });
  const other = await fixture(db, { plan: "pro", status: "proposed" });
  const identity = { projectId: f.projectId, userId: f.userId };
  try {
    const recipeId = `delivery-${randomUUID()}`;
    const v1 = revision(recipeId, 1, [stage("plan", true), stage("implement"), stage("accept")]);
    const v2 = revision(recipeId, 2, [stage("plan"), stage("implement", true), stage("accept")]);
    await db.$transaction(async tx => { await publishCuratedRecipeIn(tx, v1); await publishCuratedRecipeIn(tx, v2); });
    const choice = { ref: v1.ref, mode: "include" } as const;
    const foreign = await previewSharedRecipe(db, { projectId: f.projectId, userId: other.userId }, choice);
    assert.deepEqual(foreign, { ok: false, reason: "Project not found." });
    const state = () => db.project.findUniqueOrThrow({ where: { id: f.projectId },
      select: { defaultPipelineId: true, workPipelineId: true, workAutomationPaused: true, _count: { select: { pipelineRules: true, workRuns: true } } } });
    const before = await state();
    const preview = await previewSharedRecipe(db, identity, choice);
    assert.ok(preview.ok);
    assert.deepEqual(preview.item.definition.gates, ["before-plan"]);
    assert.deepEqual(await importSharedRecipe(db, identity, choice, "old", "Linked delivery"),
      { ok: false, reason: "The recipe or project changed. Open the preview again." });
    assert.equal(await db.pipelineRecipeBinding.count({ where: { pipeline: { projectId: f.projectId } } }), 0);
    const added = await importSharedRecipe(db, identity, choice, preview.item.key, "Linked delivery");
    assert.ok(added.ok);
    assert.deepEqual(await state(), before);
    assert.deepEqual(await setDefaultPipeline(db, { ...identity, pipelineId: added.item.id }), {
      ok: false, reason: "A linked shared recipe must be started explicitly in Run.",
    });
    const edit = await savePipelineDefinition(db, { ...identity, pipelineId: added.item.id, expectedVersion: 1, definition: { steps: ["qa"], gates: [] } });
    assert.deepEqual(edit, { status: "error", reason: "A linked shared recipe is read-only. Copy it to edit." });
    const prepared = await preparePipelineRun(db, f.projectId, f.userId, added.item.id);
    assert.ok(prepared.ok);
    assert.deepEqual(prepared.item.sharedRevisions, [v1.ref]);
    assert.equal(prepared.item.canStartWithoutWork, false);
    const request = { pipelineId: added.item.id, graphKey: prepared.item.graphKey, targetId: f.boardItemId,
      targetKind: "board", agent: "dev", expectedUpdatedAt: f.updatedAt.toISOString() } as const;
    await db.workspace.deleteMany({ where: { projectId: f.projectId } });
    const missing = await preparePipelineRun(db, f.projectId, f.userId, added.item.id);
    assert.ok(missing.ok);
    assert.equal(missing.item.targets.find(target => target.id === f.boardItemId)?.reason, "Connect a workspace for this work in the current project.");
    assert.deepEqual(await createBoardService(db).startPipeline(f.projectId, f.userId, request),
      { ok: false, reason: "Connect a workspace for this work in the current project." });
    assert.equal(await db.pipelineRun.count({ where: { boardItemId: f.boardItemId } }), 0);
    await db.workspace.create({ data: { projectId: f.projectId, wsId: "app", path: ".", agent: "dev", verify: [], readOnly: [] } });
    const start = await createBoardService(db).startPipeline(f.projectId, f.userId, request);
    assert.ok(start.ok);
    const savedRun = await db.pipelineRun.findUniqueOrThrow({ where: { id: start.item.runId }, include: { version: true } });
    assert.equal(savedRun.node, "before-plan");
    assert.deepEqual(savedRun.version.gates, ["before-plan"]);
    const upgrade = { pipelineId: added.item.id, revision: 2 };
    const upgradePreview = await previewSharedRecipeUpgrade(db, identity, upgrade);
    assert.ok(upgradePreview.ok);
    assert.deepEqual(upgradePreview.item.current.gates, ["before-plan"]);
    assert.deepEqual(upgradePreview.item.target.definition.gates, ["before-implement"]);
    assert.ok((await upgradeSharedRecipe(db, identity, upgrade, upgradePreview.item.key)).ok);
    assert.deepEqual(await db.pipelineRun.findUniqueOrThrow({ where: { id: start.item.runId }, include: { version: true } }), savedRun);
    assert.equal((await nextFor(db, f.projectId, f.key)).action, "wait");
    const current = await preparePipelineRun(db, f.projectId, f.userId, added.item.id);
    assert.ok(current.ok);
    assert.deepEqual(current.item.sharedRevisions, [v2.ref]);
    assert.notEqual(current.item.graphKey, prepared.item.graphKey);
    assert.deepEqual(await createBoardService(db).startPipeline(f.projectId, f.userId, { pipelineId: added.item.id, graphKey: prepared.item.graphKey,
      targetId: f.boardItemId, targetKind: "board", agent: "dev", expectedUpdatedAt: f.updatedAt.toISOString() }),
      { ok: false, reason: "The pipeline changed. Reopen Run to review the latest steps." });
  } finally { try { await cleanup(db, f.userId); await cleanup(db, other.userId); } finally { await pool.disconnect(); } }
});

it("checks scoped bindings, stops new and active linked work on revocation, and leaves independent copies usable", async () => {
  const pool = connections(1), [db] = pool.all;
  const f = await fixture(db, { plan: "pro", status: "proposed" });
  const identity = { projectId: f.projectId, userId: f.userId };
  try {
    const other = await db.project.create({ data: { ownerUserId: f.userId, slug: `other-${f.id}`, name: "Another project",
      repoOwner: f.id, repo: "another-project", branch: "main" } });
    const recipe = revision(`revokable-${randomUUID()}`, 1, [stage("plan", true), stage("implement"), stage("accept")]);
    await db.$transaction(tx => publishCuratedRecipeIn(tx, recipe));
    const include = { ref: recipe.ref, mode: "include" } as const, copy = { ref: recipe.ref, mode: "copy" } as const;
    const includePreview = await previewSharedRecipe(db, identity, include), copyPreview = await previewSharedRecipe(db, identity, copy);
    assert.ok(includePreview.ok && copyPreview.ok);
    const link = await importSharedRecipe(db, identity, include, includePreview.item.key, "Link");
    const copied = await importSharedRecipe(db, identity, copy, copyPreview.item.key, "Independent");
    assert.ok(link.ok && copied.ok);
    assert.deepEqual(await preparePipelineRun(db, other.id, f.userId, link.item.id), { ok: false, reason: "Pipeline not found." });
    const catalog = await sharedRecipeCatalog(db, { projectId: other.id, userId: f.userId });
    assert.ok(catalog.ok);
    assert.deepEqual(catalog.item.bindings, []);
    const prepared = await preparePipelineRun(db, f.projectId, f.userId, link.item.id);
    assert.ok(prepared.ok);
    const started = await createBoardService(db).startPipeline(f.projectId, f.userId, { pipelineId: link.item.id, graphKey: prepared.item.graphKey,
      targetId: f.boardItemId, targetKind: "board", agent: "dev", expectedUpdatedAt: f.updatedAt.toISOString() });
    assert.ok(started.ok);
    const runBefore = await db.pipelineRun.findUniqueOrThrow({ where: { id: started.item.runId }, include: { version: true } });
    const eventsBefore = await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } });
    assert.deepEqual(await revokeSharedRecipeBinding(db, { projectId: other.id, userId: f.userId }, link.item.id),
      { ok: false, reason: "A shared recipe revision or project binding is no longer available." });
    await db.workspace.deleteMany({ where: { projectId: f.projectId } });
    await assert.rejects(nextFor(db, f.projectId, f.key), /Connect a workspace/);
    assert.deepEqual(await db.pipelineRun.findUniqueOrThrow({ where: { id: started.item.runId }, include: { version: true } }), runBefore);
    await db.workspace.create({ data: { projectId: f.projectId, wsId: "app", path: ".", agent: "dev", verify: [], readOnly: [] } });
    assert.ok((await archivePipeline(db, { ...identity, pipelineId: link.item.id })).ok);
    assert.deepEqual(await preparePipelineRun(db, f.projectId, f.userId, link.item.id), { ok: false, reason: "Pipeline not found." });
    assert.equal((await nextFor(db, f.projectId, f.key)).action, "wait", "archival keeps already pinned work valid");
    assert.ok((await revokeSharedRecipeBinding(db, identity, link.item.id)).ok);
    await assert.rejects(nextFor(db, f.projectId, f.key), /binding is no longer available/);
    assert.deepEqual(await db.pipelineRun.findUniqueOrThrow({ where: { id: started.item.runId }, include: { version: true } }), runBefore);
    assert.equal(await db.transitionEvent.count({ where: { boardItemId: f.boardItemId } }), eventsBefore);
    const copyRun = await preparePipelineRun(db, f.projectId, f.userId, copied.item.id);
    assert.ok(copyRun.ok);
    assert.equal(copyRun.item.sharedRevisions, undefined);
  } finally { try { await cleanup(db, f.userId); } finally { await pool.disconnect(); } }
});

it("keeps other work and the head in the overview when one item's shared recipe was revoked, and refuses only that item by key", async () => {
  const pool = connections(1), [db] = pool.all;
  const f = await fixture(db, { plan: "pro", status: "proposed" });
  const identity = { projectId: f.projectId, userId: f.userId };
  try {
    const recipe = revision(`overview-${randomUUID()}`, 1, [stage("plan", true), stage("implement"), stage("accept")]);
    await db.$transaction(tx => publishCuratedRecipeIn(tx, recipe));
    const include = { ref: recipe.ref, mode: "include" } as const;
    const preview = await previewSharedRecipe(db, identity, include);
    assert.ok(preview.ok);
    const link = await importSharedRecipe(db, identity, include, preview.item.key, "Link");
    assert.ok(link.ok);
    const prepared = await preparePipelineRun(db, f.projectId, f.userId, link.item.id);
    assert.ok(prepared.ok);
    const board = createBoardService(db);
    assert.ok((await board.startPipeline(f.projectId, f.userId, { pipelineId: link.item.id, graphKey: prepared.item.graphKey,
      targetId: f.boardItemId, targetKind: "board", agent: "dev", expectedUpdatedAt: f.updatedAt.toISOString() })).ok);
    await db.backlogItem.create({ data: { projectId: f.projectId, key: "K-2", title: "Form", area: "web", source: "Issue #20" } });
    assert.ok((await board.propose(f.projectId, { key: "K-2", agent: "dev", reason: "Issue #20" }, { actor: "human", actorRef: f.userId, channel: "web" })).ok);
    assert.ok((await revokeSharedRecipeBinding(db, identity, link.item.id)).ok);

    const tools = createToolDeps(db);
    const overview = await tools.pipelineNext(f.projectId, undefined);

    assert.ok(overview.ok, JSON.stringify(overview));
    const { head, items } = overview.item as { head: { action: string }; items: { key: string }[] };
    assert.deepEqual(items.map(item => item.key), ["K-2"]);
    assert.equal(head.action, "none");
    assert.deepEqual(await tools.pipelineNext(f.projectId, f.key), { ok: false, reason: "A shared recipe revision or project binding is no longer available." });
  } finally { try { await cleanup(db, f.userId); } finally { await pool.disconnect(); } }
});
