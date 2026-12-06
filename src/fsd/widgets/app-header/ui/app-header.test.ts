import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppHeader } from "./app-header";

it("links Devices to the Connected devices page", () => {
  const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner" }));

  assert.match(html, /<a[^>]*href="\/settings\/devices"[^>]*>Devices<\/a>/);
  assert.doesNotMatch(html, /settings\/tokens|>Tokens</);
});
