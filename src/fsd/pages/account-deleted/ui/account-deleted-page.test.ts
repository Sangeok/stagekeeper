import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import { AccountDeletedPage } from "./account-deleted-page";

const page = (githubAccessUnconfirmed: boolean) => renderToStaticMarkup(createElement(AccountDeletedPage, { githubAccessUnconfirmed }));

it("renders every locked line and points to the GitHub App settings", () => {
  const html = page(false);
  const missing = missingUnits(copyLock("account-deleted"), html);

  assert.deepEqual(missing, [], lockFailure("account-deleted", missing));
  assert.match(html, /href="https:\/\/github\.com\/settings\/installations"/);
  assert.ok(!visibleText(html).includes("could not confirm"));
});

it("says what to revoke when GitHub did not confirm the revocation", () => {
  const html = page(true);
  const missing = missingUnits(copyLock("account-deleted-unconfirmed"), html);

  assert.deepEqual(missing, [], lockFailure("account-deleted-unconfirmed", missing));
  assert.match(html, /href="https:\/\/github\.com\/settings\/apps\/authorizations"/);
});
