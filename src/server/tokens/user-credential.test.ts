import assert from "node:assert/strict";
import { it } from "node:test";

import { activeUserCredential, type UserTokenRecord } from "./user-credential";

const at = new Date("2026-12-05T09:00:00.000Z");
const past = new Date("2026-12-05T08:59:59.999Z");
const future = new Date("2026-12-06T09:00:00.000Z");

const root = (fields: Partial<UserTokenRecord> = {}): UserTokenRecord => ({
  id: "root", userId: "user-1", revokedAt: null, expiresAt: null, sessionApprovals: true, parentTokenId: null, parent: null, ...fields,
});
const delegated = (parent: UserTokenRecord["parent"], fields: Partial<UserTokenRecord> = {}): UserTokenRecord =>
  root({ id: "runner", sessionApprovals: true, parentTokenId: "root", parent, expiresAt: future, ...fields });
const activeParent = { revokedAt: null, expiresAt: null };

it("an active root token is its own credential and carries its session-approval switch", () => {
  for (const sessionApprovals of [true, false]) {
    for (const expiresAt of [null, future]) {
      assert.deepEqual(activeUserCredential(root({ sessionApprovals, expiresAt }), at),
        { userId: "user-1", tokenId: "root", credentialId: "root", delegated: false, sessionApprovals });
    }
  }
});

it("a delegated credential acts for its parent token and never carries session approvals", () => {
  for (const parent of [activeParent, { revokedAt: null, expiresAt: future }]) {
    assert.deepEqual(activeUserCredential(delegated(parent), at),
      { userId: "user-1", tokenId: "root", credentialId: "runner", delegated: true, sessionApprovals: false });
  }
});

it("delegated credential dies with its parent", () => {
  for (const parent of [{ revokedAt: past, expiresAt: null }, { revokedAt: null, expiresAt: past }, { revokedAt: null, expiresAt: at }, null]) {
    assert.equal(activeUserCredential(delegated(parent), at), null, JSON.stringify(parent));
  }
});

it("a missing, revoked or expired row is no credential", () => {
  assert.equal(activeUserCredential(null, at), null);
  for (const fields of [{ revokedAt: past }, { expiresAt: past }, { expiresAt: at }]) {
    assert.equal(activeUserCredential(root(fields), at), null, JSON.stringify(fields));
    assert.equal(activeUserCredential(delegated(activeParent, fields), at), null, JSON.stringify(fields));
  }
});
