import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { visibleText } from "@/fsd/shared/lib/copy-lock";

import { LoginPage } from "./login-page";

const render = (failed: boolean) => renderToStaticMarkup(createElement(LoginPage, { failed, action: async () => {} }));

it("says a sign-in did not finish only after one failed, above the button", () => {
  const failed = render(true);

  assert.match(failed, /<p role="alert"[^>]*>[^<]*<\/p><button[^>]*type="submit"[^>]*>Continue with GitHub<\/button>/);
  assert.ok(visibleText(failed).includes("Sign-in didn't finish. Try again."));
  assert.doesNotMatch(render(false), /role="alert"|didn/);
});
