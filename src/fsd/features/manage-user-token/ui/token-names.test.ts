import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import { renderToStaticMarkup } from "react-dom/server";
import { NewTokenForm } from "./new-token-form";

it("explains the optional management name without changing the input contract", () => {
  const issue = async () => ({ success: true as const, data: { token: "unused" } });
  const html = renderToStaticMarkup(withAppRouterTestContext(createElement(NewTokenForm, { issue, mcpUrl: "http://example.test/api/mcp" })));
  assert.match(html, /Token name/); assert.match(html, /Name the device or purpose so you can recognize this token later\./);
  assert.match(html, /name="label"/); assert.doesNotMatch(html, /required=""/);
});
