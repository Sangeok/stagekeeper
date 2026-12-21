import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import { SUPPORT_EMAIL } from "@/fsd/shared/config/operator";
import { inProgressNote } from "../model/copy";
import { AccountSettingsPage } from "./account-settings-page";

const actions = {
  signOut: async () => assert.fail("rendering must not sign out"),
  deleteAccount: async () => assert.fail("rendering must not delete"),
};
const page = (inProgress: number, subscription: string | null = null) =>
  renderToStaticMarkup(createElement(AccountSettingsPage, { ...actions, login: "octo-owner", inProgress, subscription }));

it("renders every locked Account line", () => {
  const missing = missingUnits(copyLock("account-settings"), page(2));

  assert.deepEqual(missing, [], lockFailure("account-settings", missing));
});

it("gives restricted members the account and support options without telling them devices keep working", () => {
  const html = renderToStaticMarkup(createElement(AccountSettingsPage, {
    ...actions, login: "octo-owner", inProgress: 0, subscription: null, restricted: true,
  }));
  const text = visibleText(html);
  assert.ok(text.includes("Account access restricted"));
  assert.ok(text.includes(`You can still manage your plan, sign out, or delete your account. For help, contact ${SUPPORT_EMAIL}.`));
  assert.ok(text.includes("Ends the session in this browser."));
  assert.doesNotMatch(text, /Connected devices keep working/);
  assert.match(html, />Sign out<\/button>/);
  assert.match(html, />Delete account<\/button>/);
});

it("shows the username to type and keeps the delete button off until it is typed", () => {
  const html = page(0);

  assert.match(visibleText(html), /Type octo-owner to confirm/);
  assert.match(html, /<button[^>]*type="submit"[^>]*disabled=""[^>]*>Delete account<\/button>/);
  assert.match(html, /<button[^>]*type="submit"[^>]*>Sign out<\/button>/);
});

it("counts work in progress only when there is some", () => {
  assert.ok(!visibleText(page(0)).includes("in progress"));
  assert.ok(visibleText(page(1)).includes(inProgressNote(1)));
  assert.equal(inProgressNote(1), "1 item is in progress. Deleting the account stops it.");
  assert.ok(visibleText(page(3)).includes("3 items are in progress. Deleting the account stops them."));
});

it("says that deleting ends a paid subscription without a refund, only when there is one", () => {
  const [ends, refundFirst] = copyLock("account-subscription");
  assert.ok(!visibleText(page(0)).includes("subscription"));
  const text = visibleText(page(0, "Pro"));
  assert.ok(text.includes(ends), ends);
  assert.ok(text.includes(refundFirst), refundFirst);
  assert.ok(visibleText(page(0, "Max")).includes("Your Max subscription ends now."));
});
