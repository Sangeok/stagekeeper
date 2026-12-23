import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { deleteAccount, githubIdHash } from "../../../src/server/account/deletion";
import { DELETION_RECORD_RETENTION_MS, deleteAccountIn, purgeDeletionRecords } from "../../../src/server/account/api";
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

it("preserves audit results and unrelated subjects with the same strings when deleting the intended account", async () => {
  const pool = connections(1); const [db] = pool.all;
  const f = await fixture(db);
  const other = await fixture(db);
  const githubId = (await db.user.findUniqueOrThrow({ where: { id: f.userId }, select: { githubId: true } })).githubId;
  const hash = githubIdHash(secret, githubId);
  const now = new Date();
  const cases = [
    ["members/detail", f.userId, null],
    ["members/projects", f.userId, null],
    ["members/milestones", f.userId, null],
    ["members/billing", f.userId, null],
    ["members/project", f.projectId, null],
    ["members/runs", other.userId, null],
    ["members/project", f.userId, f.userId],
    ["members/detail", other.userId, other.userId],
    ["members/runs", other.projectId, other.projectId],
  ].map(([action, subject, expected]) => ({ action: action!, subject: subject!, expected, requestId: randomUUID() }));
  try {
    await db.project.createMany({ data: [
      { id: f.userId, slug: randomUUID(), name: "other", repoOwner: "other", repo: "cross-user", branch: "main", ownerUserId: other.userId },
      { id: other.userId, slug: randomUUID(), name: "victim", repoOwner: "victim", repo: "cross-project", branch: "main", ownerUserId: f.userId },
    ] });
    await db.adminAccessLog.createMany({ data: cases.map(({ action, subject, requestId }) => ({ action, subject, requestId, status: 200 })) });
    await db.accountDeletionGrant.create({ data: {
      userId: f.userId, memberActionVersion: 0, digest: "a".repeat(64), issuedAt: now, expiresAt: new Date(now.getTime() + 60_000),
    } });
    const input = { userId: f.userId, secret, now };
    await assert.rejects(db.$transaction(async (tx) => {
      assert.deepEqual(await deleteAccountIn(tx, input), { deleted: true });
      throw new Error("result persistence failed");
    }), /result persistence failed/);
    assert.equal(await db.user.count({ where: { id: f.userId } }), 1);
    assert.equal(await db.accountDeletion.count({ where: { githubIdHash: hash } }), 0);
    assert.equal(await db.accountDeletionGrant.count({ where: { userId: f.userId } }), 1);
    assert.deepEqual(await db.$transaction((tx) => deleteAccountIn(tx, input)), { deleted: true });
    const rows = await db.adminAccessLog.findMany({ where: { requestId: { in: cases.map(({ requestId }) => requestId) } } });
    assert.equal(rows.length, cases.length);
    for (const record of cases) {
      const row = rows.find(({ requestId }) => requestId === record.requestId);
      assert.deepEqual([row?.action, row?.status, row?.subject], [record.action, 200, record.expected]);
    }
    assert.equal(await db.accountDeletionGrant.count({ where: { userId: f.userId } }), 0);
    assert.equal(await db.project.count({ where: { id: f.userId, ownerUserId: other.userId } }), 1);
    assert.equal(await db.accountDeletion.count({ where: { githubIdHash: hash } }), 1);
  } finally {
    try {
      await db.adminAccessLog.deleteMany({ where: { requestId: { in: cases.map(({ requestId }) => requestId) } } });
      await db.accountDeletion.deleteMany({ where: { githubIdHash: hash } });
      await db.user.deleteMany({ where: { id: { in: [f.userId, other.userId] } } });
    } finally { await pool.disconnect(); }
  }
});
