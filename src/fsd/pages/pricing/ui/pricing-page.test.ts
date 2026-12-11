import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PLAN_PRICES, planMatrix } from "@/fsd/entities/account-plan";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";

import { PRICING_DESCRIPTION, PRICING_QUESTIONS, PRICING_TITLE } from "../model/pricing-copy";
import { PricingPage } from "./pricing-page";

const render = (signedIn: boolean) => renderToStaticMarkup(createElement(PricingPage, { signedIn, signInAction: async () => {} }));

it("the document title and description are the lines product-copy.md locks", () => {
  assert.deepEqual([PRICING_TITLE, PRICING_DESCRIPTION], copyLock("pricing-meta"));
});

it("shows the plans, prices and buttons product-copy.md locks", () => {
  const html = render(false);
  const missing = missingUnits(copyLock("pricing-plans"), html);
  assert.deepEqual(missing, [], lockFailure("pricing-plans", missing));
});

it("takes the prices from the plan prices, monthly and yearly", () => {
  const text = visibleText(render(false));
  assert.deepEqual(PLAN_PRICES, { free: null, pro: { monthly: 12, yearly: 120 }, max: { monthly: 29, yearly: 290 } });
  for (const price of [PLAN_PRICES.pro, PLAN_PRICES.max]) {
    assert.ok(text.includes(`$${price.monthly} per month`));
    assert.ok(text.includes(`or $${price.yearly} per year`));
  }
});

it("offers no way to buy Pro or Max before checkout exists", () => {
  for (const signedIn of [false, true]) {
    const html = render(signedIn);
    const plans = html.slice(html.indexOf('aria-label="Plans"'), html.indexOf('id="plan-limits-heading"'));
    assert.equal(visibleText(plans).split("Available soon").length - 1, 2);
    const actions = [...plans.matchAll(/<(?:button|a)\b[^>]*>([^<]*)</g)].map(([, label]) => label);
    assert.deepEqual(actions, [signedIn ? "Open projects" : "Start free"]);
    assert.doesNotMatch(html, /checkout\.|polar\.sh|href="\/billing"/i);
  }
});

it("lists every plan limit row in the same order as the plan page", () => {
  const html = render(false);
  const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"));
  const text = visibleText(table);
  const positions = planMatrix().map((row) => text.indexOf(row.label));
  assert.ok(positions.every((at, index) => at >= 0 && (index === 0 || at > positions[index - 1])));
  assert.doesNotMatch(table, /Infinity|\(current\)/);
});

it("answers the four questions, including that Claude usage is not included", () => {
  const text = visibleText(render(false));
  assert.equal(PRICING_QUESTIONS.length, 4);
  for (const entry of PRICING_QUESTIONS) {
    assert.ok(text.includes(entry.question), entry.question);
    assert.ok(text.includes(entry.answer), entry.answer);
  }
  assert.match(text, /Is Claude usage included\?No\./);
  assert.match(text, /within 14 days of a charge/);
});
