import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingPage } from "./billing-page";
import { planMatrix } from "@/fsd/entities/account-plan";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import { SUPPORT_EMAIL } from "@/fsd/shared/config/operator";
import { BILLING_NOTE, UNAVAILABLE_NOTICE } from "../model/billing-note";

type PageProps = Parameters<typeof BillingPage>[0];
const actions = {
  getPro: async () => assert.fail("rendering must not start a checkout"),
  getMax: async () => assert.fail("rendering must not start a checkout"),
  manageSubscription: async () => assert.fail("rendering must not open the portal"),
};
const closed = { billing: { kind: "closed" }, notice: null, actions } as const;
const render = (billing: PageProps["billing"], notice: PageProps["notice"] = null, plan: PageProps["plan"] = "free") =>
  renderToStaticMarkup(createElement(BillingPage, { ...closed, plan, usage: { kind: "unlimited" }, billing, notice, actions }));
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)</g)].map(([, label]) => label);

it("shows only existing subscription management and keeps help visible in restricted Plan error states", () => {
  const subscribed: PageProps["billing"] = { kind: "subscribed", plan: "pro", state: "renews", date: "2027-01-21T00:00:00.000Z" };
  for (const [billing, notice] of [[subscribed, "unavailable"], [{ kind: "closed" }, "unavailable"], [{ kind: "closed" }, null], [{ kind: "available" }, null]] as const) {
    const html = renderToStaticMarkup(createElement(BillingPage, {
      ...closed, plan: "pro", usage: { kind: "unlimited" }, billing, notice, restricted: true,
    }));
    const text = visibleText(html);
    assert.ok(text.includes("You can’t start a new subscription while your account is restricted."));
    assert.ok(text.includes(`For help with an existing subscription, contact ${SUPPORT_EMAIL}.`));
    assert.equal(text.includes(UNAVAILABLE_NOTICE), notice === "unavailable");
    assert.deepEqual(buttons(html), billing.kind === "subscribed" ? ["Manage subscription"] : []);
    assert.doesNotMatch(text, /Account usage|Get Pro|Get Max/);
  }
});

it("renders the Billing-owned matrix in order with its existing note", () => {
  const html = renderToStaticMarkup(createElement(BillingPage, { ...closed, plan: "pro", usage: { kind: "unavailable" } }));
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
    const html = renderToStaticMarkup(createElement(BillingPage, { ...closed, plan: "pro", usage: { kind: "limited", percent, resetAt: "2026-10-02T14:10:00.000Z" } }));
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
    const html = renderToStaticMarkup(createElement(BillingPage, { ...closed, plan: "max", usage: { kind } }));
    assert.match(html, kind === "unlimited" ? /Unlimited/ : /Usage unavailable/);
    assert.doesNotMatch(html, /0% used|<progress|role="progressbar"/);
  }
});

it("shades the current plan's column and no other", () => {
  for (const [plan, label] of [["free", "Free"], ["pro", "Pro"], ["max", "Max"]] as const) {
    const html = renderToStaticMarkup(createElement(BillingPage, { ...closed, plan, usage: { kind: "unlimited" } }));
    const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"));
    const shadedHeads = [...table.matchAll(/<th scope="col" class="[^"]*\bbg-field\b[^"]*">([^<]*)/g)].map(([, text]) => text);
    assert.deepEqual(shadedHeads, [label]);
    assert.equal([...table.matchAll(/<td class="[^"]*\bbg-field\b/g)].length, planMatrix().length);
    assert.match(table, new RegExp(`${label}<span[^>]*>\\(current\\)</span>`));
  }
});

it("offers no way to pay while checkout is closed or the plan was set by hand", () => {
  const before = render({ kind: "closed" });
  assert.deepEqual(buttons(before), []);
  assert.ok(before.includes(BILLING_NOTE));
  const manual = render({ kind: "manual" }, null, "max");
  assert.deepEqual(buttons(manual), []);
  assert.ok(!manual.includes(BILLING_NOTE));
  assert.match(visibleText(manual), /This plan was set by hand and has no subscription\./);
});

it("offers Pro and Max with their prices to a Free account when checkout is open", () => {
  const html = render({ kind: "available" });
  const missing = missingUnits(copyLock("billing-checkout"), html);
  assert.deepEqual(missing, [], lockFailure("billing-checkout", missing));
  assert.deepEqual(buttons(html), ["Get Pro", "Get Max"]);
  assert.ok(!html.includes(BILLING_NOTE));
  const text = visibleText(html);
  assert.match(text, /\$12 per month or \$120 per year/);
  assert.match(text, /\$29 per month or \$290 per year/);
});

it("shows a subscription's next date and one way to manage it", () => {
  const date = "2027-01-21T00:00:00.000Z";
  const renews = render({ kind: "subscribed", plan: "pro", state: "renews", date }, null, "pro");
  const missing = missingUnits(copyLock("billing-subscription"), renews);
  assert.deepEqual(missing, [], lockFailure("billing-subscription", missing));
  assert.deepEqual(buttons(renews), ["Manage subscription"]);
  assert.ok(visibleText(renews).includes("Renews on January 21, 2027."));
  const ends = visibleText(render({ kind: "subscribed", plan: "max", state: "ends", date }, null, "max"));
  assert.ok(ends.includes("Ends on January 21, 2027. You keep Max until then."));
  const failed = render({ kind: "subscribed", plan: "pro", state: "past_due", date }, null, "pro");
  assert.match(failed, /<p class="[^"]*text-risk[^"]*">The last payment failed\. Update your card to keep Pro\.<\/p>/);
  assert.ok(!visibleText(failed).includes("Renews on"));
  assert.deepEqual(buttons(failed), ["Manage subscription"]);
});

it("announces a payment still being confirmed and a payment service that could not be reached", () => {
  const [confirming, unavailable] = copyLock("billing-notices");
  assert.match(render({ kind: "available" }, "confirming"), new RegExp(`<p role="status"[^>]*>${confirming.replace(/[.]/g, "\\.")}</p>`));
  assert.ok(visibleText(render({ kind: "available" }, "unavailable")).includes(unavailable));
  assert.doesNotMatch(render({ kind: "available" }), /role="status"/);
});
