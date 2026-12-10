import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingPage } from "./billing-page";
import { planMatrix } from "@/fsd/entities/account-plan";
import { BILLING_NOTE } from "../model/billing-note";

it("renders the Billing-owned matrix in order with its existing note", () => {
  const html = renderToStaticMarkup(createElement(BillingPage, { plan: "pro", usage: { kind: "unavailable" } }));
  const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"));
  const positions = planMatrix().map(row => table.indexOf(row.label));
  assert.equal(positions.length, 9);
  assert.ok(table.includes("Background runner"));
  assert.ok(positions.every((at, index) => at >= 0 && (index === 0 || at > positions[index - 1])));
  assert.ok(html.includes(BILLING_NOTE));
  assert.doesNotMatch(table, /Infinity/);
  assert.ok(html.includes("Shared across your projects and devices. A 5-hour window starts with the first new run. Usage is shown as of this page load."));
  assert.doesNotMatch(html, /token/i);
});

it("renders usage only as percent with an accessible bar filled to that percent and a recovery time at cap", () => {
  for (const percent of [0, 37, 100]) {
    const html = renderToStaticMarkup(createElement(BillingPage, { plan: "pro", usage: { kind: "limited", percent, resetAt: "2026-10-02T14:10:00.000Z" } }));
    const section = html.split('id="account-usage-heading"')[1].split("</section>")[0];
    assert.match(section, new RegExp(`${percent}% used`));
    assert.match(section, new RegExp(`<div role="progressbar" aria-label="Account usage" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"[^>]*><div[^>]*style="width:${percent}%"`));
    assert.doesNotMatch(section, /<progress|text-risk|bg-risk|accent-/);
    assert.doesNotMatch(section, /runs used|100 runs|used\s*\/|Infinity/);
    assert.equal(section.includes('dateTime="2026-10-02T14:10:00.000Z"'), percent === 100);
  }
});
it("distinguishes unlimited and unavailable from a zero-percent snapshot", () => {
  for (const kind of ["unlimited", "unavailable"] as const) {
    const html = renderToStaticMarkup(createElement(BillingPage, { plan: "max", usage: { kind } }));
    assert.match(html, kind === "unlimited" ? /Unlimited/ : /Usage unavailable/);
    assert.doesNotMatch(html, /0% used|<progress|role="progressbar"/);
  }
});

it("shades the current plan's column and no other", () => {
  for (const [plan, label] of [["free", "Free"], ["pro", "Pro"], ["max", "Max"]] as const) {
    const html = renderToStaticMarkup(createElement(BillingPage, { plan, usage: { kind: "unlimited" } }));
    const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"));
    const shadedHeads = [...table.matchAll(/<th scope="col" class="[^"]*\bbg-field\b[^"]*">([^<]*)/g)].map(([, text]) => text);
    assert.deepEqual(shadedHeads, [label]);
    assert.equal([...table.matchAll(/<td class="[^"]*\bbg-field\b/g)].length, planMatrix().length);
    assert.match(table, new RegExp(`${label}<span[^>]*>\\(current\\)</span>`));
  }
});
