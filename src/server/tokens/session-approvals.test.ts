import assert from "node:assert/strict";
import { it } from "node:test";

import { setUserTokenSessionApprovals } from "./session-approvals";

type Row = { id: string; userId: string; parentTokenId: string | null; revokedAt: Date | null; sessionApprovals: boolean };
type Update = { where: { id: string; userId: string; parentTokenId: null; revokedAt: null }; data: { sessionApprovals: boolean } };

function tokenStore() {
  const rows: Row[] = [
    { id: "mine", userId: "user-1", parentTokenId: null, revokedAt: null, sessionApprovals: false },
    { id: "runner", userId: "user-1", parentTokenId: "mine", revokedAt: null, sessionApprovals: false },
    { id: "revoked", userId: "user-1", parentTokenId: null, revokedAt: new Date("2026-12-01T00:00:00.000Z"), sessionApprovals: false },
    { id: "theirs", userId: "user-2", parentTokenId: null, revokedAt: null, sessionApprovals: false },
  ];
  const db = { userToken: { updateMany: async ({ where, data }: Update) => {
    const matched = rows.filter((row) => row.id === where.id && row.userId === where.userId
      && row.parentTokenId === where.parentTokenId && row.revokedAt === where.revokedAt);
    for (const row of matched) row.sessionApprovals = data.sessionApprovals;
    return { count: matched.length };
  } } };
  return { db, rows };
}

it("switches session approvals on and off for the caller's own active root token only", async () => {
  for (const enabled of [true, false]) {
    const { db, rows } = tokenStore();
    const others = structuredClone(rows.slice(1));

    assert.deepEqual(await setUserTokenSessionApprovals(db, { userId: "user-1", tokenId: "mine", enabled }), { ok: true, item: null });

    assert.equal(rows[0].sessionApprovals, enabled);
    assert.deepEqual(rows.slice(1), others);
  }
});

it("refuses a runner credential, a revoked token, another user's token and an unknown id without changing any row", async () => {
  for (const tokenId of ["runner", "revoked", "theirs", "missing"]) {
    const { db, rows } = tokenStore();
    const before = structuredClone(rows);

    assert.deepEqual(await setUserTokenSessionApprovals(db, { userId: "user-1", tokenId, enabled: true }), { ok: false, reason: "Token not found." }, tokenId);

    assert.deepEqual(rows, before, tokenId);
  }
});

it("rejects a malformed request before touching the store", async () => {
  const db = { userToken: { updateMany: async (): Promise<{ count: number }> => assert.fail("store must not be touched") } };
  for (const input of [
    { userId: "user-1", tokenId: "", enabled: true },
    { userId: "user-1", tokenId: "  ", enabled: true },
    { userId: "user-1", tokenId: 7, enabled: true },
    { userId: "user-1", tokenId: "mine", enabled: "true" },
    { userId: "user-1", tokenId: "mine", enabled: null },
  ]) {
    const result = await setUserTokenSessionApprovals(db, input as unknown as Parameters<typeof setUserTokenSessionApprovals>[1]);
    assert.equal(result.ok, false, JSON.stringify(input));
  }
});
