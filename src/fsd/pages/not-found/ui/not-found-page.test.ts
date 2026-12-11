import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { visibleText } from "@/fsd/shared/lib/copy-lock";

import { NotFoundPage } from "./not-found-page";

it("names the missing page and gives one way back under the product name", () => {
  const html = renderToStaticMarkup(createElement(NotFoundPage));

  assert.match(html, /<header[\s\S]*Stagekeeper[\s\S]*<\/header><main/);
  assert.match(html, /<h1[^>]*>Not found\.<\/h1>/);
  assert.ok(visibleText(html).includes("This page doesn't exist, or it moved."));
  assert.match(html, /<main[\s\S]*<a[^>]*href="\/projects"[^>]*>Go to Stagekeeper<\/a>/);
});
