import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppHeader } from "./app-header";
import { BrandHeader } from "./brand-header";

it("links Devices to the Connected devices page", () => {
  const html = renderToStaticMarkup(createElement(AppHeader, { login: "owner" }));

  assert.match(html, /<a[^>]*href="\/settings\/devices"[^>]*>Devices<\/a>/);
  assert.doesNotMatch(html, /settings\/tokens|>Tokens</);
});

it("keeps only the name, linked to the projects list, when no account data can be shown", () => {
  const html = renderToStaticMarkup(createElement(BrandHeader));

  assert.deepEqual([...html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, text]) => [href, text]), [["/projects", "Stagekeeper"]]);
});
