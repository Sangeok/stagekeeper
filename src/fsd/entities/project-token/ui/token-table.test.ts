import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TokenRow } from "../model/token-row";
import { TokenTable } from "./token-table";

const at = new Date("2026-10-04T12:00:00Z");
const row = (id: string, fields: Partial<TokenRow> = {}): TokenRow => ({ id, label: id, createdAt: new Date("2026-10-03T23:00:00-02:00"), revokedAt: null, expiresAt: null, lastUsedAt: null, usageTrackingStartedAt: null, sessionApprovals: false, ...fields });
const setSessionApprovals = async () => {};
const render = (tokens: TokenRow[], approvals: "switch" | "hidden", empty = "scope empty") => renderToStaticMarkup(createElement(TokenTable, {
  tokens, at, headingLevel: 2, empty, approvals, setSessionApprovals,
  renderName: token => `name:${token.label}`, renderRevoke: () => "Revoke",
}));
const switches = (html: string) => [...html.matchAll(/<button\b[^>]*role="switch"[^>]*>/g)].map(([button]) => button);

it("keeps UTC columns, ended classification and user references while only revoked skips the revoke slot", () => {
  const tokens = [row("unknown"), row("never", { usageTrackingStartedAt: at }), row("expired", { expiresAt: new Date(at.getTime() - 1) }), row("revoked", { revokedAt: at, lastUsedAt: at })];
  const before = structuredClone(tokens);
  const revoked: string[] = [];
  const html = renderToStaticMarkup(createElement(TokenTable, { tokens, at, headingLevel: 2, empty: "scope empty", approvals: "hidden", setSessionApprovals,
    renderName: token => `name:${token.label}`, renderRevoke: token => { revoked.push(token.id); return "Revoke"; } }));
  assert.equal((html.match(/<th(?:\s|>)/g) ?? []).length, 14);
  assert.equal((html.match(/<h2 /g) ?? []).length, 2);
  for (const label of ["2026-10-04", "Unknown", "Never used", "Expired", "Revoked", "user:revoked"]) assert.ok(html.includes(label), label);
  assert.deepEqual(revoked, ["unknown", "never", "expired"]);
  assert.deepEqual(tokens, before);
});

it("puts a Session approvals switch on every active row that shows and submits the opposite of its saved value", () => {
  const html = render([row("on", { sessionApprovals: true }), row("off"), row("ended", { revokedAt: at, sessionApprovals: true })], "switch");
  assert.match(html, /<th[^>]*>Session approvals<\/th>/);
  assert.equal((html.match(/<th(?:\s|>)/g) ?? []).length, 16);
  const [on, off, ...rest] = switches(html);
  assert.deepEqual(rest, []);
  assert.match(on!, /aria-checked="true"/); assert.match(on!, /aria-label="Session approvals for on"/);
  assert.match(off!, /aria-checked="false"/); assert.match(off!, /aria-label="Session approvals for off"/);
  const forms = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map(([form]) => form);
  assert.equal(forms.length, 2);
  assert.match(forms[0]!, /name="tokenId" value="on"/); assert.match(forms[0]!, /name="enabled" value="false"/); assert.match(forms[0]!, />On</);
  assert.match(forms[1]!, /name="tokenId" value="off"/); assert.match(forms[1]!, /name="enabled" value="true"/); assert.match(forms[1]!, />Off</);
});

it("hides the switch and its column when session approvals are not available", () => {
  const html = render([row("on", { sessionApprovals: true }), row("off")], "hidden");
  assert.deepEqual(switches(html), []);
  assert.doesNotMatch(html, /Session approvals/);
});

it("empty tables retain the supplied copy and span every column", () => {
  for (const [approvals, columns] of [["hidden", 7], ["switch", 8]] as const) {
    const html = render([], approvals, "No tokens yet.");
    assert.ok(html.includes("No tokens yet."));
    assert.ok(html.includes("No ended tokens."));
    assert.equal((html.match(new RegExp(`col[Ss]pan="${columns}"`, "g")) ?? []).length, 2, approvals);
  }
});
