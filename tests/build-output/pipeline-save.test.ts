import assert from "node:assert/strict";
import { it } from "node:test";
import { assertActions, manifestEntries } from "./fixtures/action-manifest";

it("fresh build exposes the live pipeline Actions without legacy automation or private draft exports", () => {
  const actions = {
    "edit-pipeline.server.ts": ["savePipeline", "loadPipelineEditorAction"],
    "shared-recipes.server.ts": ["previewSharedRecipeAction", "importSharedRecipeAction", "previewSharedRecipeUpgradeAction", "upgradeSharedRecipeAction", "revokeSharedRecipeBindingAction"],
    "pipeline-settings.server.ts": ["archivePipelineAction", "renamePipelineAction", "setDefaultPipelineAction", "setPipelineRuleAction", "saveProjectModelsAction"],
    "run-pipeline.server.ts": ["prepareRunAction", "startRunAction", "startProjectRunAction", "stopProjectRunAction", "approveProjectGateAction"],
  };
  for (const [file, names] of Object.entries(actions)) assertActions(`src/fsd/features/edit-pipeline/api/${file}`, names);
  const entries = manifestEntries().filter(entry => entry.filename?.replaceAll("\\", "/").includes("src/fsd/features/edit-pipeline/"));
  for (const entry of entries) {
    const owner = Object.entries(actions).find(([file]) => entry.filename?.replaceAll("\\", "/").endsWith(`src/fsd/features/edit-pipeline/api/${file}`));
    assert.ok(owner && entry.exportedName && owner[1].includes(entry.exportedName), "only live Action owners may be registered");
  }
  assert.deepEqual([...new Set(entries.map(entry => entry.exportedName))].sort(), Object.values(actions).flat().sort());
});
