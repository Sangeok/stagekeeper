import assert from "node:assert/strict";
import { it } from "node:test";
import { accountDeletedPath, accountPath } from "./account";

it("keeps the account paths and marks an unconfirmed GitHub revocation", () => {
  assert.equal(accountPath(), "/settings/account");
  assert.equal(accountDeletedPath(), "/account-deleted");
  assert.equal(accountDeletedPath(false), "/account-deleted?github=check");
});
