import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { OPERATOR, SUPPORT_EMAIL } from "@/fsd/shared/config/operator";
import { copyLock, visibleText } from "@/fsd/shared/lib/copy-lock";

import { EFFECTIVE_DATE, LEGAL_PAGES } from "../model/legal-pages";
import { GOVERNING_LAW, REFUND_TERMS } from "../model/terms-sections";
import { PrivacyPage, TermsPage } from "./legal-page";

const privacy = () => visibleText(renderToStaticMarkup(createElement(PrivacyPage)));
const terms = () => visibleText(renderToStaticMarkup(createElement(TermsPage)));

it("the titles and descriptions are the lines product-copy.md locks", () => {
  assert.deepEqual(
    [LEGAL_PAGES.privacy.title, LEGAL_PAGES.privacy.description, LEGAL_PAGES.terms.title, LEGAL_PAGES.terms.description],
    copyLock("legal-meta"),
  );
});

it("both documents name the operator, the contact address and the effective date", () => {
  for (const text of [privacy(), terms()]) {
    assert.ok(text.includes(OPERATOR));
    assert.ok(text.includes(SUPPORT_EMAIL));
    assert.ok(text.includes(`Effective ${EFFECTIVE_DATE}`));
  }
});

it("the privacy policy names what is stored, who processes it, where, and how to delete it", () => {
  const text = privacy();
  for (const fact of [
    "GitHub numeric ID and username",
    "does not store your email address",
    "does not store your source code",
    "one-way hash of its IP address",
    "one sign-in session cookie",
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
