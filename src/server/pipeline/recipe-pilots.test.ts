import assert from "node:assert/strict";
import { it } from "node:test";
import { createStepRegistry } from "@harness/app-core/pipeline/step-contract";
import { recipeKey, resolveRecipe, type PublishedRecipe, type RecipeRef } from "@harness/app-core/pipeline/recipe-contract";
import { executeStep } from "./step-execution";

const identify = (id: string, revision = 1) => ({ id, revision });
const transform = { type: "normalize-copy", revision: 1 };
const designReview = { type: "design-review", revision: 1 };
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const revisioned = (value: unknown): value is { revision: string } => !!value && typeof value === "object" && "revision" in value && text(value.revision);
const registry = createStepRegistry([
  { ref: transform, capabilities: [], resumable: false, acceptsInput: text, acceptsResult: (result, input) => text(input) && result === input.trim() },
  { ref: designReview, capabilities: ["design-review"], resumable: true,
    acceptsInput: revisioned, acceptsResult: (result, input) => revisioned(result) && revisioned(input) && result.revision === input.revision },
]);

it("prepares an editorial text recipe without repo or model permissions and reads only its selected dependencies", async () => {
  const block: PublishedRecipe = { ref: identify("normalize"), title: "Normalize", purpose: "Prepare copy", tags: [], slots: [
    { use: "step", slot: "normalize-copy", contract: transform },
  ] };
  const editorial: PublishedRecipe = { ref: identify("press-note"), title: "Press note", purpose: "Prepare editorial copy", tags: ["marketing"],
    slots: [{ use: "include", recipe: block.ref }] };
  const catalog = new Map<string, PublishedRecipe>([block, editorial].map(row => [recipeKey(row.ref), row]));
  for (let index = 0; index < 1_100; index++) {
    const ref = identify(`unrelated-${index}`);
    catalog.set(recipeKey(ref), { ...editorial, ref, title: "Unrelated" });
  }
  const reads: RecipeRef[] = [];
  const snapshot = await resolveRecipe(editorial.ref, async ref => { reads.push(ref); return catalog.get(recipeKey(ref)) ?? null; }, registry);
  assert.deepEqual(reads, [editorial.ref, block.ref]);
  assert.deepEqual(snapshot.steps, [{ slot: "normalize-copy", approvalBefore: false, capabilities: [], contract: transform }]);
  const entry = { runId: "editorial-run", entryId: "first", receipt: 1, inputRevision: null };
  const written: unknown[] = [];
  const result = await executeStep(registry, {
    read: async () => ({ entry, step: snapshot.steps[0].contract, phase: "ready", input: "  Release notes ", currentInputRevision: null }),
    allows: async (_, grants) => grants.length === 0,
    perform: async () => ({ status: "completed", result: "Release notes" }),
    record: async (_, grants, output) => { written.push({ grants, output }); return "recorded"; },
  }, entry);
  assert.deepEqual(result, { status: "recorded", outcome: { status: "completed", result: "Release notes" } });
  assert.deepEqual(written, [{ grants: [], output: result.status === "recorded" ? result.outcome : null }]);
});

it("prepares a review from an unenumerated field and requires an approved current artifact to resume", async () => {
  const recipe: PublishedRecipe = { ref: identify("exhibit-review"), title: "Exhibit handoff", purpose: "Approve a revisioned design",
    tags: ["museum-exhibition"], slots: [{ use: "step", slot: "approval", contract: designReview, approvalBefore: true }] };
  const ready = await resolveRecipe(recipe.ref, async wanted => recipeKey(wanted) === recipeKey(recipe.ref) ? recipe : null, registry);
  assert.equal(ready.steps[0].approvalBefore, true);
  const entry = { runId: "immersive-exhibit", entryId: "owner-approval", receipt: 1, inputRevision: "art-v7" };
  let currentVersion = "art-v7", roleApproved = false, ownerApproved = false, hasProjectBinding = false, calls = 0;
  const service: Parameters<typeof executeStep>[1] = {
    read: async () => ({ entry, step: ready.steps[0].contract, phase: "waiting", input: { revision: entry.inputRevision }, currentInputRevision: currentVersion }),
    allows: async (_, grants) => hasProjectBinding && grants[0] === "design-review",
    perform: async () => { calls++; return roleApproved ? { status: "completed", result: { revision: entry.inputRevision } } : { status: "waiting", reason: "Review pending." }; },
    record: async (_, __, output) => output.status === "completed" && !ownerApproved ? "decision-required" : "recorded",
  };
  assert.deepEqual(await executeStep(registry, service, entry), { status: "rejected", reason: "permission-denied" });
  assert.equal(calls, 0);
  hasProjectBinding = true;
  assert.deepEqual(await executeStep(registry, service, entry), { status: "recorded", outcome: { status: "waiting", reason: "Review pending." } });
  roleApproved = true;
  assert.deepEqual(await executeStep(registry, service, entry), { status: "rejected", reason: "decision-required" });
  ownerApproved = true;
  currentVersion = "art-v8";
  assert.deepEqual(await executeStep(registry, service, entry), { status: "rejected", reason: "stale-input" });
  assert.equal(calls, 2);
  currentVersion = "art-v7";
  assert.deepEqual(await executeStep(registry, service, entry), { status: "recorded", outcome: { status: "completed", result: { revision: "art-v7" } } });
});
