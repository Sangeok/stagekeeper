import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SUPPORT_EMAIL } from "@/fsd/shared/config/operator";
import { copyLock, lockFailure, missingUnits } from "@/fsd/shared/lib/copy-lock";

import { SiteFooter } from "./site-footer";

it("links the public pages and the contact address with the names product-copy.md locks", () => {
  const html = renderToStaticMarkup(createElement(SiteFooter, { width: "marketing" }));
  const missing = missingUnits(copyLock("site-footer"), html);
  assert.deepEqual(missing, [], lockFailure("site-footer", missing));
  for (const [label, href] of [["Docs", "/docs"], ["Pricing", "/pricing"], ["Privacy", "/privacy"], ["Terms", "/terms"]]) {
    assert.match(html, new RegExp(`<a\\b[^>]*href="${href}"[^>]*>${label}</a>`));
  }
  assert.match(html, new RegExp(`<a\\b[^>]*href="mailto:${SUPPORT_EMAIL}"[^>]*>Contact</a>`));
  assert.match(html, /<a\b[^>]*href="\/"[^>]*>Stagekeeper<\/a>/);
});
