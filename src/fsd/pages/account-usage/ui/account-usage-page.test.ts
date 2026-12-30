import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { visibleText } from "@/fsd/shared/lib/copy-lock";
import { AccountUsagePage } from "./account-usage-page";

const resetAt = "2026-10-02T14:10:00.000Z";
const render = (usage: Parameters<typeof AccountUsagePage>[0]["usage"]) =>
  renderToStaticMarkup(createElement(AccountUsagePage, {
    plan: usage.kind === "unlimited" ? "max" : "pro", usage, resetVersion: 0,
    passes: [{ passId: "signup", count: 1, expiresAt: null }], reset: async () => assert.fail("render must not reset usage"),
  }));

it("renders usage only as percent with an accessible bar and a recovery time throughout the active window", () => {
  const cases = [
    { percent: 0, resetAt: null, message: "Your next new run starts a 5-hour window." },
    { percent: 37, resetAt, message: "Resets at 2026-10-02 14:10 UTC." },
    { percent: 100, resetAt, message: "New runs available at 2026-10-02 14:10 UTC." },
  ];
  for (const { percent, resetAt, message } of cases) {
    const html = render({ kind: "limited", percent, resetAt });
    const text = visibleText(html);
    assert.ok(text.includes("Your Pro plan covers all your projects and devices."));
    assert.ok(text.includes("Each new agent run counts toward the same 5-hour limit."));
    assert.ok(text.includes("Usage is shown as of when this page opened."));
    assert.ok(text.includes(percent + "% used"));
    assert.ok(text.includes("Reset passes 1"));
    assert.equal(/<button[^>]* disabled=""[^>]*>Reset usage<\/button>/.test(html), percent === 0);
    assert.doesNotMatch(html, /signup|first_payment|compensation|<dialog/);
    assert.match(html, new RegExp('<div role="progressbar" aria-label="Account usage" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + percent + '"[^>]*><div[^>]*style="width:' + percent + '%"'));
    assert.doesNotMatch(html, /<progress|text-risk|bg-risk|accent-|runs used|100 runs|used\s*\/|Infinity|token/i);
    assert.equal(html.match(/<time dateTime="([^"]+)"/)?.[1] ?? null, resetAt);
    assert.ok(text.includes(message));
    assert.equal(text.match(/Your next new run|Resets at|New runs available at/g)?.length, 1);
  }
});

it("distinguishes unlimited and unavailable from a zero-percent snapshot", () => {
  for (const kind of ["unlimited", "unavailable"] as const) {
    const html = render({ kind });
    assert.match(html, kind === "unlimited" ? /Unlimited/ : /Usage unavailable\. Refresh to try again\./);
    assert.equal(html.includes("Reset passes"), kind === "unlimited");
    assert.doesNotMatch(html, />Reset usage<\/button>/);
    assert.doesNotMatch(html, /0% used|<progress|role="progressbar"|<time|5-hour/);
  }
});
