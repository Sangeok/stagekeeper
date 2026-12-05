import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { newToken } from "@/server/tokens/api";
import type { UserTokenRecord } from "@/server/tokens/contracts";
import { resolveRestScope, resolveUserScope } from "./scope";
import { NOT_YOURS, PROJECT_REQUIRED } from "../projects/api";

const record = (fields: Partial<UserTokenRecord> = {}): UserTokenRecord => ({
  id: "user-id", userId: "u", revokedAt: null, expiresAt: null, sessionApprovals: true, parentTokenId: null, parent: null, ...fields,
});
const delegatedRecord = (parent: UserTokenRecord["parent"] = { revokedAt: null, expiresAt: null }) => record({ id: "runner-id", parentTokenId: "user-id", parent });
const retired = (prefix: string) => `Bearer ${prefix}${"a".repeat(43)}`;

it("refuses retired project and owner tokens as a missing bearer token, before any lookup", async () => {
  const seen: string[] = [];
  const deps = {
    findUserTokenByHash: async () => { seen.push("lookup"); return record(); },
    projectFor: async () => { seen.push("ownership"); return "p"; },
    recordTokenUsage: async () => { seen.push("usage"); },
  };
  for (const header of [retired("hs_"), retired("ho_")]) {
    assert.deepEqual(await resolveRestScope(deps, header, "mine"), { ok: false, status: 401, reason: "bearer token required" });
    assert.deepEqual(await resolveRestScope(deps, header, null), { ok: false, status: 401, reason: "bearer token required" });
    assert.deepEqual(await resolveUserScope(deps.findUserTokenByHash, header, deps.recordTokenUsage), { ok: false, status: 401, reason: "user token required" });
  }
  assert.deepEqual(seen, []);
});

it("records REST credentials before missing-slug and ownership refusals, without altering results", async () => {
  const calls: string[] = [];
  const deps = {
    findUserTokenByHash: async () => record(),
    projectFor: async (slug: string, userId: string) => { calls.push(`ownership:${slug}:${userId}`); return slug === "mine" ? "p" : null; },
    recordTokenUsage: async (id: string, at: Date) => { assert.ok(at instanceof Date); calls.push(`usage:${id}`); },
  };
  const header = `Bearer ${newToken().plain}`;
  assert.deepEqual(await resolveRestScope(deps, header, null), { ok: false, status: 401, reason: PROJECT_REQUIRED });
  assert.deepEqual(calls.splice(0), ["usage:user-id"]);
  assert.deepEqual(await resolveRestScope(deps, header, "foreign"), { ok: false, status: 403, reason: NOT_YOURS });
  assert.deepEqual(calls.splice(0), ["usage:user-id", "ownership:foreign:u"]);
  assert.deepEqual(await resolveRestScope(deps, header, "mine"), { ok: true, projectId: "p", tokenId: "user-id" });
  assert.deepEqual(calls.splice(0), ["usage:user-id", "ownership:mine:u"]);
  assert.deepEqual(await resolveUserScope(deps.findUserTokenByHash, header, deps.recordTokenUsage),
    { ok: true, userId: "u", tokenId: "user-id", credentialId: "user-id", delegated: false, sessionApprovals: true });
  assert.deepEqual(calls, ["usage:user-id"]);
});

it("scopes and records a delegated credential as its parent token", async () => {
  const calls: string[] = [];
  const deps = {
    findUserTokenByHash: async () => delegatedRecord(),
    projectFor: async () => "p",
    recordTokenUsage: async (id: string) => { calls.push(id); },
  };
  const header = `Bearer ${newToken().plain}`;
  assert.deepEqual(await resolveRestScope(deps, header, "mine"), { ok: true, projectId: "p", tokenId: "user-id" });
  assert.deepEqual(await resolveUserScope(deps.findUserTokenByHash, header, deps.recordTokenUsage),
    { ok: true, userId: "u", tokenId: "user-id", credentialId: "runner-id", delegated: true, sessionApprovals: false });
  assert.deepEqual(calls, ["user-id", "user-id"]);
});

it("never records rejected REST credentials and preserves original lookup failures", async () => {
  let writes = 0;
  const recordTokenUsage = async () => { writes++; };
  const past = new Date(Date.now() - 1000);
  for (const row of [null, record({ revokedAt: past }), record({ expiresAt: past }), delegatedRecord({ revokedAt: past, expiresAt: null }), delegatedRecord(null)]) {
    const find = async () => row;
    const deps = { findUserTokenByHash: find, projectFor: async () => "p", recordTokenUsage };
    for (const header of [null, "Bearer malformed", `Bearer ${newToken().plain}`, retired("hs_"), retired("ho_")]) {
      assert.equal((await resolveRestScope(deps, header, "p")).ok, false);
      assert.equal((await resolveUserScope(find, header, recordTokenUsage)).ok, false);
    }
  }
  const broken = async () => { throw new Error("lookup unavailable"); };
  await assert.rejects(resolveRestScope({ findUserTokenByHash: broken, projectFor: async () => "p", recordTokenUsage }, `Bearer ${newToken().plain}`, null), /lookup unavailable/);
  await assert.rejects(resolveUserScope(broken, `Bearer ${newToken().plain}`, recordTokenUsage), /lookup unavailable/);
  assert.equal(writes, 0);
});

describe("resolveUserScope", () => {
  const user = newToken();
  const rows: Record<string, UserTokenRecord> = { [user.hash]: record({ id: "user-token", userId: "user-1", sessionApprovals: false }) };

  function setup(lookup?: (hash: string) => Promise<UserTokenRecord | null>) {
    const seen: string[] = [];
    const find = lookup ?? (async (hash: string) => { seen.push(hash); return rows[hash] ?? null; });
    return { seen, resolve: (header: string | null) => resolveUserScope(find, header) };
  }

  it("accepts a valid user token and yields its credential", async () => {
    const { resolve } = setup();
    assert.deepEqual(await resolve(`Bearer ${user.plain}`),
      { ok: true, userId: "user-1", tokenId: "user-token", credentialId: "user-token", delegated: false, sessionApprovals: false });
  });

  it("refuses retired tokens, a malformed token, and a missing header before any lookup", async () => {
    const { resolve, seen } = setup();
    for (const header of [null, "", "Bearer nope", "Basic abc", retired("hs_"), retired("ho_")]) {
      assert.deepEqual(await resolve(header), { ok: false, status: 401, reason: "user token required" });
    }
    assert.deepEqual(seen, [], "parse failures must not touch the database");
  });

  it("refuses an unknown or revoked user token after looking it up", async () => {
    const { resolve, seen } = setup();
    assert.deepEqual(await resolve(`Bearer ${newToken().plain}`), { ok: false, status: 401, reason: "invalid or revoked token" });
    assert.equal(seen.length, 1, "an unknown token is a lookup miss, not a parse failure");

    const revoked = setup(async () => record({ revokedAt: new Date() }));
    assert.deepEqual(await revoked.resolve(`Bearer ${user.plain}`), { ok: false, status: 401, reason: "invalid or revoked token" });
  });

  it("refuses a delegated credential whose parent token was revoked", async () => {
    const orphan = setup(async () => delegatedRecord({ revokedAt: new Date(), expiresAt: null }));
    assert.deepEqual(await orphan.resolve(`Bearer ${user.plain}`), { ok: false, status: 401, reason: "invalid or revoked token" });
  });
});
