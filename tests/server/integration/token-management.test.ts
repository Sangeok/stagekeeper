import assert from "node:assert/strict";
import { it } from "node:test";
import { renameUserToken } from "../../../src/server/tokens/api";
import { makeRecordTokenUsage } from "../../../src/server/tokens/usage-recorder";
import { cleanup, connections, fixture } from "./support";

it("rename changes only labels, preserves ended credentials and cannot cross a user scope", async () => {
  const pool = connections(1); const [db] = pool.all; let userId: string | undefined; let otherUserId: string | undefined;
  try {
    const f = await fixture(db, { plan: "pro" }); userId = f.userId;
    const other = await fixture(db); otherUserId = other.userId;
    const metadata = { label: "old", expiresAt: new Date(0), revokedAt: new Date(1), usageTrackingStartedAt: new Date(2), lastUsedAt: new Date(3) };
    const user = await db.userToken.create({ data: { ...metadata, userId, hash: `u-${f.id}` } });
    assert.equal((await renameUserToken(db, { userId: other.userId, tokenId: user.id, label: "foreign" })).ok, false);
    assert.equal((await renameUserToken(db, { userId, tokenId: user.id, label: " " })).ok, false);
    assert.deepEqual(await renameUserToken(db, { userId, tokenId: user.id, label: " renamed " }), { ok: true, item: null });
    assert.deepEqual(await db.userToken.findUniqueOrThrow({ where: { id: user.id } }), { ...user, label: "renamed" });
    await db.subscription.update({ where: { userId }, data: { plan: "free" } });
    await db.project.update({ where: { id: f.projectId }, data: { available: false } });
    assert.deepEqual(await renameUserToken(db, { userId, tokenId: user.id, label: "Free rename" }), { ok: true, item: null });
    assert.equal((await db.userToken.findUniqueOrThrow({ where: { id: user.id } })).label, "Free rename");
  } finally { try { await cleanup(db, userId); await cleanup(db, otherUserId); } finally { await pool.disconnect(); } }
});

it("the token recorder accepts the captured pre-expiry time but never updates on or after expiry", async () => {
  const pool = connections(1); const [db] = pool.all; let userId: string | undefined;
  try {
    const f = await fixture(db); userId = f.userId;
    const expiry = new Date("2026-10-02T00:00:00.001Z");
    const row = await db.userToken.create({ data: { userId, hash: `u-${f.id}`, label: "user", expiresAt: expiry } });
    const record = makeRecordTokenUsage(db);
    const before = new Date(expiry.getTime() - 1);
    await record(row.id, expiry); await record(row.id, new Date(expiry.getTime() + 60_000));
    const read = () => db.userToken.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal((await read()).lastUsedAt, null);
    await record(row.id, before); assert.equal((await read()).lastUsedAt?.getTime(), before.getTime());
  } finally { try { await cleanup(db, userId); } finally { await pool.disconnect(); } }
});
