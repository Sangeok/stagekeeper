import assert from "node:assert/strict";
import { it } from "node:test";
import { DELETION_RECORD_RETENTION_MS, deleteAccount, githubIdHash, purgeDeletionRecords } from "../../../src/server/account/deletion";
import { connections, fixture, seedPipelineVersion } from "./support";

const secret = "account-deletion-test-secret-".repeat(2);

it("removes the account with every row under it and leaves one record without the identity", async () => {
  const pool = connections(1); const [db] = pool.all;
  try {
    const f = await fixture(db, { status: "implementing", plan: "pro" });
    const other = await fixture(db, { status: "implementing" });
    try {
      const version = await seedPipelineVersion(db, { projectId: f.projectId, version: 1, format: "slots-v1", nodes: ["plan", "implement", "accept"], gates: [], createdBy: f.userId });
      const first = await db.pipelineRun.create({ data: { boardItemId: f.boardItemId, versionId: version.id, node: "plan", entryId: "entry", closedAt: new Date() } });
      await db.pipelineRun.create({ data: { boardItemId: f.boardItemId, versionId: version.id, node: "implement", entryId: "entry", continuedFromRunId: first.id } });
      await db.userToken.create({ data: { userId: f.userId, hash: `hash-${f.id}`, label: "desk" } });
      const user = await db.user.findUniqueOrThrow({ where: { id: f.userId } });
      const now = new Date("2026-12-11T00:00:00Z");

      assert.deepEqual(await deleteAccount(db, { userId: f.userId, secret, now }), { deleted: true });

      assert.equal(await db.user.count({ where: { id: f.userId } }), 0);
      assert.equal(await db.project.count({ where: { id: f.projectId } }), 0);
      assert.equal(await db.boardItem.count({ where: { projectId: f.projectId } }), 0);
      assert.equal(await db.backlogItem.count({ where: { projectId: f.projectId } }), 0);
      assert.equal(await db.pipelineRun.count({ where: { boardItemId: f.boardItemId } }), 0);
      assert.equal(await db.pipelineVersion.count({ where: { id: version.id } }), 0);
      assert.equal(await db.subscription.count({ where: { userId: f.userId } }), 0);
      assert.equal(await db.userToken.count({ where: { userId: f.userId } }), 0);
      assert.equal(await db.project.count({ where: { id: other.projectId } }), 1);
      const hash = githubIdHash(secret, user.githubId);
      const records = await db.accountDeletion.findMany({ where: { githubIdHash: hash } });
      assert.equal(records.length, 1);
      assert.deepEqual(Object.keys(records[0]).sort(), ["deletedAt", "githubIdHash", "id"]);
      assert.equal(records[0].deletedAt.getTime(), now.getTime());

      assert.deepEqual(await deleteAccount(db, { userId: f.userId, secret, now }), { deleted: false });
      assert.equal(await db.accountDeletion.count({ where: { githubIdHash: hash } }), 1);

      assert.equal(await purgeDeletionRecords(db, new Date(now.getTime() + DELETION_RECORD_RETENTION_MS)), 0);
      assert.equal(await db.accountDeletion.count({ where: { githubIdHash: hash } }), 1);
      await purgeDeletionRecords(db, new Date(now.getTime() + DELETION_RECORD_RETENTION_MS + 1));
      assert.equal(await db.accountDeletion.count({ where: { githubIdHash: hash } }), 0);
    } finally {
      await db.user.deleteMany({ where: { id: { in: [f.userId, other.userId] } } });
    }
  } finally { await pool.disconnect(); }
});
