import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { findUserTokenByHash, issueRunnerCredential, newToken } from "../../../src/server/tokens/api";
import { makeVerifyToken } from "../../../src/server/mcp/auth";
import { makeRecordTokenUsage } from "../../../src/server/tokens/usage-recorder";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { cleanup, connections, checkpoint, waitForDatabaseLock } from "./support";

it("the real user token table preserves legacy nulls, throttle boundaries and concurrent monotonicity", async () => {
  const { all: [a, b], disconnect } = connections(); let userId: string | undefined;
  try {
    const key = randomUUID(); const user = await a.user.create({ data: { login: key, githubId: -Math.floor(Math.random() * 2_000_000_000) } }); userId = user.id;
    const legacy = await a.userToken.create({ data: { userId: user.id, hash: randomUUID(), label: "legacy" } });
    assert.equal(legacy.lastUsedAt, null); assert.equal(legacy.usageTrackingStartedAt, null);
    const initial = new Date("2026-10-02T03:00:00Z");
    const id = (await a.userToken.create({ data: { userId: user.id, hash: randomUUID(), label: "user", usageTrackingStartedAt: initial } })).id;
    const recordA = makeRecordTokenUsage(a); const recordB = makeRecordTokenUsage(b);
    const read = () => a.userToken.findUniqueOrThrow({ where: { id } });
    assert.equal((await read()).lastUsedAt, null);
    await recordA(id, initial); assert.equal((await read()).lastUsedAt?.getTime(), initial.getTime());
    await recordB(id, new Date(initial.getTime() + 59_999)); assert.equal((await read()).lastUsedAt?.getTime(), initial.getTime());
    await recordB(id, new Date(initial.getTime() + 60_000)); assert.equal((await read()).lastUsedAt?.getTime(), initial.getTime() + 60_000);
    await recordA(id, initial); assert.equal((await read()).lastUsedAt?.getTime(), initial.getTime() + 60_000);
    await Promise.all([recordA(id, new Date(initial.getTime() + 180_000)), recordB(id, new Date(initial.getTime() + 120_000))]);
    assert.equal((await read()).lastUsedAt?.getTime(), initial.getTime() + 180_000);
    assert.equal((await read()).usageTrackingStartedAt?.getTime(), initial.getTime());
    await recordA(legacy.id, initial);
    assert.equal((await a.userToken.findUniqueOrThrow({ where: { id: legacy.id } })).usageTrackingStartedAt, null, "legacy history is not backfilled");
  } finally { try { await cleanup(a, userId); } finally { await disconnect(); } }
});

it("real row locks order both revocation races and keep authentication after delayed recording", async () => {
  const { all: [a, b], disconnect } = connections(); let userId: string | undefined;
  try {
    const key = randomUUID(); const user = await a.user.create({ data: { login: key, githubId: -Math.floor(Math.random() * 2_000_000_000) } }); userId = user.id;
    const row = await a.userToken.create({ data: { userId: user.id, hash: newToken().hash, label: key } });
    const read = () => a.userToken.findUniqueOrThrow({ where: { id: row.id } });
    const at = new Date("2026-10-02T03:00:00Z");
    for (const revokeFirst of [false, true]) {
      await a.userToken.updateMany({ where: { id: row.id }, data: { lastUsedAt: null, revokedAt: null } });
      const gate = checkpoint(); const arrived = checkpoint(); let pending: Promise<unknown> | undefined; let holding: Promise<unknown> | undefined;
      let resultCount: number | undefined; let attempts = 0;
      const observed = b.$extends({ query: { userToken: { async updateMany({ query, args }) {
        attempts++; arrived.release(); await arrived.hook(); const result = await query(args); resultCount = result.count; return result;
      } } } });
      let settled = false;
      try {
        holding = a.$transaction(async (tx) => {
          if (revokeFirst) await tx.userToken.updateMany({ where: { id: row.id }, data: { lastUsedAt: null, revokedAt: at } });
          else await makeRecordTokenUsage(tx)(row.id, at);
          await gate.hook();
        }, { timeout: 10_000 });
        await gate.entered();
        pending = revokeFirst
          ? makeRecordTokenUsage(observed)(row.id, new Date(at.getTime() + 120_000))
          : b.userToken.updateMany({ where: { id: row.id }, data: { revokedAt: at } });
        const done = pending.then(() => { settled = true; });
        if (revokeFirst) await arrived.entered();
        await waitForDatabaseLock(a); assert.equal(settled, false);
        gate.release(); await holding; await done;
        const saved = await read(); assert.ok(saved.revokedAt);
        assert.equal(saved.lastUsedAt?.getTime() ?? null, revokeFirst ? null : at.getTime());
        if (revokeFirst) { assert.equal(attempts, 1); assert.equal(resultCount, 0); }
      } finally { gate.release(); arrived.release(); await Promise.allSettled([holding, pending].filter((value) => value !== undefined)); }
    }

    const credential = newToken(); const token = await a.userToken.create({ data: { userId: user.id, hash: credential.hash, label: "latency" } });
    const gate = checkpoint(); let holding: Promise<unknown> | undefined; let pending: Promise<unknown> | undefined;
    let queries = 0; const counts: number[] = [];
    const observed = b.$extends({ query: { userToken: { async updateMany({ args, query }) { queries++; const result = await query(args); counts.push(result.count); return result; } } } });
    const verify = makeVerifyToken((hash) => findUserTokenByHash(hash, b), makeRecordTokenUsage(observed));
    try {
      holding = a.$transaction(async (tx) => { await tx.userToken.updateMany({ where: { id: token.id }, data: { lastUsedAt: null } }); await gate.hook(); }, { timeout: 10_000 });
      await gate.entered(); let settled = false;
      pending = verify(new Request("http://example.test/api/mcp"), credential.plain).then((info) => { settled = true; assert.equal(info?.extra?.tokenId, token.id); });
      await waitForDatabaseLock(a); assert.equal(settled, false);
      gate.release(); await holding; await pending;
      await verify(new Request("http://example.test/api/mcp"), credential.plain);
      assert.equal(queries, 2); assert.deepEqual(counts, [1, 0]);
    } finally { gate.release(); await Promise.allSettled([holding, pending].filter((value) => value !== undefined)); }

    const original = console.warn;
    try {
      console.warn = () => {};
      const failed = makeRecordTokenUsage(b.$extends({ query: { userToken: { updateMany: () => { throw new Error("record write rejected"); } } } }));
      const owner = newToken(); const stored = await b.userToken.create({ data: { userId: user.id, hash: owner.hash, label: "failure" } });
      const verifyOwner = makeVerifyToken((hash) => findUserTokenByHash(hash, b), failed);
      assert.equal((await verifyOwner(new Request("http://example.test/api/mcp/owner"), owner.plain))?.extra?.tokenId, stored.id);
    } finally { console.warn = original; }
  } finally { try { await cleanup(a, userId); } finally { await disconnect(); } }
});

it("a runner credential records usage on its parent and stops with it", async () => {
  const { all: [db], disconnect } = connections(1); let userId: string | undefined;
  try {
    const key = randomUUID(); const user = await db.user.create({ data: { login: key, githubId: -Math.floor(Math.random() * 2_000_000_000) } }); userId = user.id;
    const root = newToken(); const parent = await db.userToken.create({ data: { userId: user.id, hash: root.hash, label: "laptop" } });
    const verify = makeVerifyToken((hash) => findUserTokenByHash(hash, db as PrismaClient), makeRecordTokenUsage(db));
    const rootInfo = await verify(new Request("http://example.test/api/mcp"), root.plain);
    assert.ok(rootInfo?.extra);
    const issued = await issueRunnerCredential(db, { userId: user.id, tokenId: parent.id, credentialId: parent.id, delegated: false, sessionApprovals: true }, new Date());
    assert.ok(issued.ok);
    const child = await db.userToken.findUniqueOrThrow({ where: { hash: (await import("../../../src/server/tokens/api")).hashToken(issued.item.token) } });
    assert.deepEqual([child.parentTokenId, child.sessionApprovals, child.userId], [parent.id, false, user.id]);
    await db.userToken.update({ where: { id: parent.id }, data: { lastUsedAt: null } });
    const info = await verify(new Request("http://example.test/api/mcp"), issued.item.token);
    assert.deepEqual(info?.extra, { userId: user.id, tokenId: parent.id, credentialId: child.id, delegated: true, sessionApprovals: false });
    assert.ok((await db.userToken.findUniqueOrThrow({ where: { id: parent.id } })).lastUsedAt);
    assert.equal((await db.userToken.findUniqueOrThrow({ where: { id: child.id } })).lastUsedAt, null);
    await db.userToken.update({ where: { id: parent.id }, data: { revokedAt: new Date() } });
    assert.equal(await verify(new Request("http://example.test/api/mcp"), issued.item.token), undefined);
    await db.userToken.delete({ where: { id: parent.id } });
    assert.equal(await db.userToken.count({ where: { id: child.id } }), 0);
  } finally { try { await cleanup(db, userId); } finally { await disconnect(); } }
});

it("restricted users cannot authenticate, record use or delegate with otherwise active credentials", async () => {
  const { all: [db], disconnect } = connections(1);
  let userId: string | undefined, otherId: string | undefined;
  try {
    const member = await db.user.create({ data: { login: randomUUID(), githubId: -Math.floor(Math.random() * 2_000_000_000), restrictedAt: new Date() } });
    userId = member.id;
    const other = await db.user.create({ data: { login: randomUUID(), githubId: -Math.floor(Math.random() * 2_000_000_000) } });
    otherId = other.id;
    const root = newToken(), runner = newToken(), unrelated = newToken();
    const parent = await db.userToken.create({ data: { userId: member.id, hash: root.hash, label: "restricted device" } });
    const child = await db.userToken.create({ data: { userId: member.id, parentTokenId: parent.id, hash: runner.hash, label: "restricted runner" } });
    const control = await db.userToken.create({ data: { userId: other.id, hash: unrelated.hash, label: "another member" } });
    const at = new Date();
    const record = makeRecordTokenUsage(db);
    const verify = makeVerifyToken((hash) => findUserTokenByHash(hash, db), record);
    const request = new Request("http://example.test/api/mcp");
    assert.equal(await verify(request, root.plain), undefined);
    assert.equal(await verify(request, runner.plain), undefined);
    assert.equal((await verify(request, unrelated.plain))?.extra?.tokenId, control.id);
    await record(parent.id, at);
    for (const token of [parent, child]) {
      assert.equal((await db.userToken.findUniqueOrThrow({ where: { id: token.id } })).lastUsedAt, null);
    }
    const result = await issueRunnerCredential(db, {
      userId: member.id, tokenId: parent.id, credentialId: parent.id, delegated: false, sessionApprovals: true,
    }, at);
    assert.equal(result.ok, false);
    assert.equal(await db.userToken.count({ where: { userId: member.id } }), 2);
  } finally {
    try { await cleanup(db, userId); await cleanup(db, otherId); }
    finally { await disconnect(); }
  }
});
