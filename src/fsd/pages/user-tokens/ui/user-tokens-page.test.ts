import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement, type ReactElement } from "react";
import { withAppRouterTestContext } from "@/fsd/shared/lib/testing";
import { renderToStaticMarkup as renderRaw } from "react-dom/server";

function renderToStaticMarkup(element: ReactElement): string {

  return renderRaw(withAppRouterTestContext(element));
}
import { SESSION_APPROVALS_PLAN_NOTE } from "@/fsd/features/manage-user-token";
import { UserTokensPage, type UserTokenRow } from "./user-tokens-page";

const props = { rename: async () => ({ success: true as const, data: null }), at: new Date("2026-10-02T06:00:00Z"), issue: async () => ({ success: true as const, data: { token: "unused" } }), revoke: async () => {}, setSessionApprovals: async () => {}, mcpUrl: "http://example.test/api/mcp" };
const base: UserTokenRow = { id: "legacy", label: "laptop", createdAt: new Date(), expiresAt: null, revokedAt: null, lastUsedAt: null, usageTrackingStartedAt: null, sessionApprovals: false };
const tokens: UserTokenRow[] = [base, { ...base, id: "fresh", usageTrackingStartedAt: new Date(), sessionApprovals: true }, { ...base, id: "used", expiresAt: null, revokedAt: new Date(), lastUsedAt: new Date("2026-10-02T03:04:05Z") }];

it("renders account scope, all usage states and seven-column empty layout", () => {
  const html = renderToStaticMarkup(createElement(UserTokensPage, { ...props, approvals: "hidden", tokens }));
  assert.equal((html.match(/<th(?:\s|>)/g) ?? []).length, 14);
  for (const text of [/Unknown/, /Never used/, /2026-10-02 03:04 UTC/, /user:used/, /Revoked/, /Create separate tokens/]) assert.match(html, text);
  assert.equal((html.match(/>Revoke</g) ?? []).length, 2);
  assert.equal((html.match(/<h2 /g) ?? []).length, 2);
  assert.equal((html.match(/>Save name</g) ?? []).length, 3);
  const requiredNames = [...html.matchAll(/<input\b[^>]*>/g)].filter(([input]) => input.includes('name="label"') && input.includes('required=""'));
  assert.equal(requiredNames.length, 3);
  assert.match(html, /Name the device or purpose so you can recognize this token later\./);
  assert.match(html, /name="label"/);
  const issuance = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map(([form]) => form).find(form => form.includes(">Issue token<"));
  assert.ok(issuance);
  assert.doesNotMatch(issuance, /required=""/);
  const empty = renderToStaticMarkup(createElement(UserTokensPage, { ...props, approvals: "hidden", tokens: [] }));
  assert.match(empty, /colSpan="7"|colspan="7"/);
});

it("shows a session approvals switch on each active token only when the plan allows them", () => {
  const allowed = renderToStaticMarkup(createElement(UserTokensPage, { ...props, approvals: "switch", tokens }));
  const switches = [...allowed.matchAll(/<button\b[^>]*role="switch"[^>]*>/g)].map(([button]) => button);
  assert.deepEqual(switches.map(button => button.match(/aria-checked="(\w+)"/)?.[1]), ["false", "true"]);
  assert.match(allowed, /New tokens start with them on/);
  assert.ok(!allowed.includes(SESSION_APPROVALS_PLAN_NOTE));

  const free = renderToStaticMarkup(createElement(UserTokensPage, { ...props, approvals: "hidden", tokens }));
  assert.doesNotMatch(free, /role="switch"/);
  assert.ok(free.includes(SESSION_APPROVALS_PLAN_NOTE));
  assert.equal(SESSION_APPROVALS_PLAN_NOTE, "Session approvals are available on Pro and Max.");
});

it("describes one kind of token", () => {
  for (const approvals of ["switch", "hidden"] as const) {
    const html = renderToStaticMarkup(createElement(UserTokensPage, { ...props, approvals, tokens }));
    assert.doesNotMatch(html, /owner token|project token|hs_|ho_/i, approvals);
  }
});
