import assert from "node:assert/strict";
import { it } from "node:test";
import { randomUUID } from "node:crypto";
import { renameUserToken, setUserTokenSessionApprovals } from "../../../src/server/tokens/api";
import { createBoardService as createBoardQueries } from "../../../src/server/pipeline/api";
import { cleanup, connections, fixture } from "./support";

it("invalid direct token/backlog selectors leave every row unchanged and valid operations affect one target", async () => {
  const pool = connections(1); const db = pool.all[0]; let userId: string | undefined;
  try {
    const f = await fixture(db, { plan: "pro" }); userId = f.userId;
    const users = await Promise.all([1, 2].map(i => db.userToken.create({ data: { userId: f.userId, hash: randomUUID(), label: `user-${i}` } })));
    await db.backlogItem.create({ data: { projectId: f.projectId, key: "K-2", title: "other", area: "", source: "" } });
    const snapshot = async () => JSON.stringify(await Promise.all([
      db.userToken.findMany({ where: { userId: f.userId }, orderBy: { id: "asc" } }), db.backlogItem.findMany({ where: { projectId: f.projectId }, orderBy: { key: "asc" } }),
    ]));
    const before = await snapshot(); const board = createBoardQueries(db);
    for (const raw of [undefined, null, {}, { not: "one" }, "", "  "]) {
      const id = raw as string;
      assert.equal((await setUserTokenSessionApprovals(db, { tokenId: id, enabled: false, userId: f.userId })).ok, false);
      assert.equal((await renameUserToken(db, { tokenId: id, label: "changed", userId: f.userId })).ok, false);
      assert.equal((await board.updateBacklog(f.projectId, id, { title: "changed", area: "", source: "", type: null, typeBefore: null })).ok, false);
      assert.equal((await board.removeBacklog(f.projectId, id)).ok, false);
    }
    assert.equal(await snapshot(), before);
    assert.ok((await renameUserToken(db, { tokenId: users[0].id, label: "changed", userId: f.userId })).ok);
    assert.equal((await db.userToken.findUniqueOrThrow({ where: { id: users[1].id } })).label, "user-2");
    assert.ok((await setUserTokenSessionApprovals(db, { tokenId: users[0].id, enabled: false, userId: f.userId })).ok);
    assert.equal((await db.userToken.findUniqueOrThrow({ where: { id: users[1].id } })).sessionApprovals, true);
    assert.equal((await board.removeBacklog(f.projectId, "K-1")).ok, false, "open item protected");
    assert.ok((await board.removeBacklog(f.projectId, "K-2")).ok);
  } finally { try { await cleanup(db, userId); } finally { await pool.disconnect(); } }
});
