import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SharedRecipeLibrary } from "./shared-recipe-library";

it("shows curated metadata to a reader and only offers explicit previews to an editor", () => {
  const untouched = async (): Promise<never> => { throw new Error("Rendering must not run a recipe action"); };
  for (const editable of [false, true]) {
    const html = renderToStaticMarkup(createElement(SharedRecipeLibrary, {
      recipes: [{ recipeId: "exhibit-review", revision: 1, title: "Exhibit review", purpose: "Check the display", tags: ["exhibition"] }],
      bindings: [], editable, actions: { preview: untouched, import: untouched, previewUpgrade: untouched, upgrade: untouched, revoke: untouched },
    }));
    assert.match(html, /Shared recipe library/);
    assert.match(html, /Exhibit review/);
    assert.match(html, /Check the display/);
    assert.match(html, /exhibition/);
    assert.equal(html.includes("Preview copy"), editable);
    assert.equal(html.includes("Preview link"), editable);
    assert.doesNotMatch(html, /Add to project|Start run/);
  }
});
