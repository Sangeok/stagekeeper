import assert from "node:assert/strict";
import { withMcpAuth } from "mcp-handler";
import { describe, it } from "node:test";
import { newToken } from "@/server/tokens/api";
import { makeVerifyToken } from "./auth";

const req = () => new Request("http://h.local/api/mcp");
const record = (fields = {}) => ({ id: "root", userId: "user1", revokedAt: null, expiresAt: null, sessionApprovals: true, parentTokenId: null, parent: null, ...fields });
const delegatedRecord = (parent = { revokedAt: null, expiresAt: null }) => record({ id: "runner", parentTokenId: "root", parent });
const retired = (prefix) => prefix + "a".repeat(43);

it("records accepted credentials once against the parent token while retaining AuthInfo and lookup failures", async () => {
  for (const row of [record(), delegatedRecord()]) {
    const token = newToken();
    const calls = [];
    const lookup = async () => row;
    const recorder = async (...args) => { calls.push(args); };
    const info = await makeVerifyToken(lookup, recorder)(req(), token.plain);
    assert.equal(info.token, token.plain); assert.equal(calls.length, 1);
    assert.equal(calls[0].length, 2); assert.equal(calls[0][0], "root"); assert.ok(calls[0][1] instanceof Date);
    const original = console.warn;
    try {
      console.warn = () => { throw new Error("diagnostic failure"); };
      const fail = async () => { throw new Error("recording failed"); };
      assert.deepEqual(await makeVerifyToken(lookup, fail)(req(), token.plain), info);
    } finally { console.warn = original; }
    const unavailable = async () => { throw new Error("credential lookup failed"); };
    await assert.rejects(makeVerifyToken(unavailable, recorder)(req(), token.plain), /credential lookup failed/);
    assert.equal(calls.length, 1);
  }
});

it("refuses missing, malformed and retired project or owner tokens before any lookup", async () => {
  let lookups = 0, writes = 0;
  const verify = makeVerifyToken(async () => { lookups++; return record(); }, async () => { writes++; });
  for (const plain of [undefined, "", "malformed", "hu_short", retired("hs_"), retired("ho_")]) assert.equal(await verify(req(), plain), undefined, String(plain));
  assert.equal(lookups, 0); assert.equal(writes, 0);
});

it("does not accept or record unknown, revoked, expired or orphaned credentials", async () => {
  let writes = 0;
  const past = new Date(Date.now() - 1000);
  for (const row of [null, record({ revokedAt: past }), record({ expiresAt: past }), delegatedRecord({ revokedAt: past, expiresAt: null }),
    delegatedRecord({ revokedAt: null, expiresAt: past }), delegatedRecord(null)]) {
    const verify = makeVerifyToken(async () => row, async () => { writes++; });
    assert.equal(await verify(req(), newToken().plain), undefined, JSON.stringify(row));
  }
  assert.equal(writes, 0);
});

describe("makeVerifyToken", () => {
  const root = newToken(), off = newToken(), runner = newToken();
  const rows = { [root.hash]: record(), [off.hash]: record({ id: "off", sessionApprovals: false }), [runner.hash]: delegatedRecord() };
  const verify = makeVerifyToken(async (h) => rows[h] ?? null);

  it("a root user token carries its user, token and session-approval switch", async () => {
    const info = await verify(req(), root.plain);
    assert.deepEqual(info.scopes, ["agent"]);
    assert.equal(info.clientId, "root");
    assert.deepEqual(info.extra, { userId: "user1", tokenId: "root", credentialId: "root", delegated: false, sessionApprovals: true });
    assert.deepEqual((await verify(req(), off.plain)).extra, { userId: "user1", tokenId: "off", credentialId: "off", delegated: false, sessionApprovals: false });
  });
  it("a delegated credential acts for its parent token and can never approve", async () => {
    const info = await verify(req(), runner.plain);
    assert.equal(info.clientId, "runner");
    assert.deepEqual(info.extra, { userId: "user1", tokenId: "root", credentialId: "runner", delegated: true, sessionApprovals: false });
  });
  it("an unknown user token is refused", async () => {
    assert.equal(await verify(req(), newToken().plain), undefined);
  });
});

it("the installed MCP auth wrapper accepts captured pre-expiry auth, then rechecks the next HTTP request", async () => {
  const NativeDate = globalThis.Date; let clock = 1000;
  globalThis.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  };
  try {
    for (const row of [record({ expiresAt: new Date(1001) }), delegatedRecord({ revokedAt: null, expiresAt: new Date(1001) })]) {
      clock = 1000; let lookedUp = 0, recorded = 0, handled = 0;
      const credential = newToken();
      const find = async () => { lookedUp++; return row; };
      const recordUsage = async (_id, at) => { recorded++; assert.equal(at.getTime(), 1000); clock = 2000; };
      const handler = withMcpAuth(async () => { handled++; return Response.json({ ok: true }); }, makeVerifyToken(find, recordUsage), { required: true });
      const request = () => new Request("https://example.test/api/mcp", { headers: { authorization: `Bearer ${credential.plain}` } });
      assert.equal((await handler(request())).status, 200, row.id);
      assert.equal((await handler(request())).status, 401, row.id);
      assert.equal(lookedUp, 2); assert.equal(recorded, 1); assert.equal(handled, 1);
    }
  } finally { globalThis.Date = NativeDate; }
});

it("credential lookup failures expose neither the original error nor bearer values to MCP logging", async () => {
  const credential = newToken();
  const verify = makeVerifyToken(async () => { throw new Error(`Driver detail: ${credential.plain}`); });
  await assert.rejects(verify(new Request("https://example.test/api/mcp"), credential.plain), (error) => {
    assert.equal(error.message, "Token credential lookup failed"); assert.equal(error.cause, undefined);
    assert.ok(!String(error).includes(credential.plain)); return true;
  });
});
