import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import { buttonClass } from "@/fsd/shared/ui/button";
import { InboxEmpty } from "./inbox-empty";

it("answers an empty Inbox in body text and offers the board", () => {
  const html = renderToStaticMarkup(withAppRouterTestContext(createElement(InboxEmpty, { slug: "alpha" })));
  assert.match(html, /<p>Nothing to decide\.<\/p>/);
  assert.ok(html.includes(`<a class="${buttonClass("quiet")}" href="/p/alpha">Open board</a>`));
});
