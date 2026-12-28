import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { OPERATOR, SUPPORT_EMAIL } from "@/fsd/shared/config/operator";
import { copyLock, visibleText } from "@/fsd/shared/lib/copy-lock";

import { LEGAL_PAGES } from "../model/legal-pages";
import { GOVERNING_LAW, REFUND_TERMS } from "../model/terms-sections";
import { PrivacyPage, TermsPage } from "./legal-page";

const OPENED_ON = "2026-12-20";
const PRIVACY_DATE = "Effective December 26, 2026";
const TERMS_DATE = "Effective December 11, 2026";
const privacy = (checkoutOpenedOn: string | null = null) => visibleText(renderToStaticMarkup(createElement(PrivacyPage, { checkoutOpenedOn })));
const terms = (checkoutOpenedOn: string | null = null) => visibleText(renderToStaticMarkup(createElement(TermsPage, { checkoutOpenedOn })));

it("the titles and descriptions are the lines product-copy.md locks", () => {
  assert.deepEqual(
    [LEGAL_PAGES.privacy.title, LEGAL_PAGES.privacy.description, LEGAL_PAGES.terms.title, LEGAL_PAGES.terms.description],
    copyLock("legal-meta"),
  );
});

it("both documents name the operator, the contact address and the effective date", () => {
  for (const [text, date] of [[privacy(), PRIVACY_DATE], [terms(), TERMS_DATE]]) {
    assert.ok(text.includes(OPERATOR));
    assert.ok(text.includes(SUPPORT_EMAIL));
    assert.ok(text.includes(date), date);
  }
});

it("the privacy policy names what is stored, who processes it, where, and how to delete it", () => {
  const text = privacy();
  for (const fact of [
    "GitHub numeric ID and username",
    "does not store your email address",
    "does not store your source code",
    "one-way hash of its IP address",
    "one sign-in session cookie, which expires after 8 hours without use",
    "no analytics or advertising cookies",
    "Vercel",
    "Neon",
    "GitHub",
    "United States",
    "delete your account yourself in Settings → Account",
    "deleted within 30 days",
    "one-way hash of the GitHub numeric ID for one year",
    "under 16",
  ]) assert.ok(text.includes(fact), fact);
});

it("names the announcement inputs, revisions and recorded decisions whether checkout is open or closed", () => {
  for (const text of [privacy(), privacy(OPENED_ON)]) {
    for (const fact of [
      "approved changes, sources and approval evidence you enter",
      "the intended audience, and your brand guidance and its version",
      "draft text and its revisions, review and approval decisions and notes",
      "the account and time of each review or decision",
    ]) assert.ok(text.includes(fact), fact);
  }
});

it("the terms carry the decided refund rule and governing law word for word", () => {
  const text = terms();
  const [refund, law] = copyLock("legal-terms");
  assert.equal(REFUND_TERMS, refund);
  assert.equal(GOVERNING_LAW, law);
  assert.ok(text.includes(REFUND_TERMS));
  assert.ok(text.includes(GOVERNING_LAW));
  assert.ok(text.includes("merchant of record"));
  assert.ok(text.includes("does not provide, bill for or resell Claude usage"));
});

it("before checkout opens, both documents keep their date and speak of Polar in the future", () => {
  assert.ok(terms().includes("Paid plans can be bought once checkout opens."));
  assert.ok(privacy().includes("Paid plans are not sold yet."));
  for (const [text, date] of [[privacy(), PRIVACY_DATE], [terms(), TERMS_DATE]]) {
    assert.ok(text.includes(date), date);
    assert.ok(!text.includes("Manage subscription"));
  }
  assert.ok(!privacy().includes("Polar subscription ID"));
});

it("a document changed after checkout opened keeps its own later date, and a later opening moves both dates", () => {
  assert.ok(privacy(OPENED_ON).includes(PRIVACY_DATE));
  for (const text of [privacy("2027-01-10"), terms("2027-01-10")]) assert.ok(text.includes("Effective January 10, 2027"));
});

it("once checkout is open, both documents take the opening date and describe what happens now", () => {
  for (const [text, date] of [[privacy(OPENED_ON), PRIVACY_DATE], [terms(OPENED_ON), "Effective December 20, 2026"]]) {
    assert.ok(text.includes(date), date);
    assert.ok(!text.includes(TERMS_DATE));
    assert.doesNotMatch(text, /once checkout opens|not sold yet|When checkout opens/);
  }
  const opened = terms(OPENED_ON);
  for (const fact of [
    "Paid plans are bought on the Plan page.", "Polar as the merchant of record", "under Manage subscription on the Plan page",
    "Deleting your account ends a paid subscription at once. The rest of the paid period is not refunded.", REFUND_TERMS, GOVERNING_LAW,
  ]) assert.ok(opened.includes(fact), fact);
  const policy = privacy(OPENED_ON);
  for (const fact of [
    "Polar: sells paid plans as the merchant of record.", "your internal account ID and the IP address of the request that starts a checkout",
    "email address, name, billing address and payment method; they do not reach Stagekeeper",
    "the Polar subscription ID, its status, whether it is billed monthly or yearly, and when the current period ends",
    "asks Polar to delete your customer record", "anonymized order records",
  ]) assert.ok(policy.includes(fact), fact);
});
