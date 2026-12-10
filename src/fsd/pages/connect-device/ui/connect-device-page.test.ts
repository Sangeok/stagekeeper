import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyLock, visibleText } from "@/fsd/shared/lib/copy-lock";
import { ConnectDevicePage } from "./connect-device-page";

it("titles the page with the locked heading and opens on the code entry", () => {
  const html = renderToStaticMarkup(createElement(ConnectDevicePage, {
    login: "demo",
    find: async () => assert.fail("rendering must not look up a code"),
    decide: async () => assert.fail("rendering must not answer a request"),
  }));

  assert.equal(copyLock("connect-device")[0], "Connect a device");
  assert.match(html, /<h1[^>]*>Connect a device<\/h1>/);
  assert.ok(visibleText(html).includes("Code from your terminal"));
  assert.match(html, /Signed in as <span[^>]*>demo<\/span>/);
  assert.doesNotMatch(visibleText(html), /token/i);
});
