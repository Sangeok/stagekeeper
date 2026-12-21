import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { matchSharedRecipes } from "../model/shared-recipe-discovery";
import { SharedRecipeLibrary } from "./shared-recipe-library";

const recipes = [
  { recipeId: "exhibit-review", revision: 1, title: "Exhibit review", purpose: "Check the display", tags: ["exhibition"] },
  { recipeId: "package-release", revision: 1, title: "Package release", purpose: "Verify the change", tags: ["development"] },
];
const discovery = { requiredInputs: ["Development repository", "Selected work", "Matching workspace"], previewBlock: null, hasWorkspace: true };
const untouched = async (): Promise<never> => { throw new Error("Rendering must not run a recipe action"); };
const actions = { preview: untouched, import: untouched, previewUpgrade: untouched, upgrade: untouched, revoke: untouched };
const render = (project: Parameters<typeof matchSharedRecipes>[1]) => renderToStaticMarkup(createElement(SharedRecipeLibrary, { recipes, bindings: [], discovery: project, actions }));

it("finds a recipe by purpose, field tag and required input without loading its definition", () => {
  assert.deepEqual(matchSharedRecipes(recipes, discovery, "display EXHIBITION workspace", "available"), [recipes[0]]);
  assert.deepEqual(matchSharedRecipes(recipes, discovery, "exhibition", "all"), [recipes[0]]);
  assert.deepEqual(matchSharedRecipes(recipes, discovery, "display", "all"), [recipes[0]]);
  assert.deepEqual(matchSharedRecipes(recipes, discovery, "matching workspace", "all"), recipes);
  assert.deepEqual(matchSharedRecipes(recipes, discovery, "development repository verify", "all"), [recipes[1]]);
  assert.deepEqual(matchSharedRecipes(recipes, discovery, "display release", "all"), []);
  assert.deepEqual(matchSharedRecipes(recipes, discovery, "exhibit", "setup"), []);
});

it("shows curated metadata to a reader and only offers explicit previews to an editor", () => {
  const blocked = { ...discovery, previewBlock: "Upgrade to edit pipelines." };
  const needsWorkspace = { ...discovery, hasWorkspace: false };
  assert.deepEqual(matchSharedRecipes(recipes, blocked, "exhibit", "setup"), [recipes[0]]);
  assert.deepEqual(matchSharedRecipes(recipes, blocked, "exhibit", "available"), []);
  assert.deepEqual(matchSharedRecipes(recipes, needsWorkspace, "exhibit", "setup"), [recipes[0]]);
  assert.deepEqual(matchSharedRecipes(recipes, needsWorkspace, "exhibit", "available"), []);
  for (const project of [discovery, needsWorkspace, blocked]) {
    const html = render(project);
    assert.match(html, /Shared recipe library/);
    assert.match(html, /Exhibit review/);
    assert.match(html, /Check the display/);
    assert.match(html, /exhibition/);
    assert.match(html, /Required inputs/);
    assert.match(html, /Matching workspace/);
    assert.match(html, /Search by name, purpose, domain tag, or required input/);
    assert.match(html, /Choose work to verify its inputs and workspace permissions in Run/);
    assert.equal(html.includes("Preview copy"), project.previewBlock === null);
    assert.equal(html.includes("Preview link"), project.previewBlock === null);
    assert.doesNotMatch(html, /Add to project|Start run|Ready to run/);
  }
  assert.match(render(blocked), /Upgrade to edit pipelines/);
  assert.match(render(needsWorkspace), /Connect a workspace before Run. You can still preview and add a recipe/);
});
