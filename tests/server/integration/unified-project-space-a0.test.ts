import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { deleteAccountIn } from "../../../src/server/account/api";
import { POST as register } from "../../../src/app/api/projects/route";
import { newToken } from "../../../src/server/tokens/api";
import {
  advanceAnnouncementRun, AnnouncementRefusal, createAnnouncementRun, downloadAnnouncement,
  getAnnouncementRun, listAnnouncementRuns,
  downloadProjectAnnouncement, getProjectAnnouncementRun, listProjectAnnouncementRuns,
} from "../../../src/server/pipeline/api";
import { readProjectDirectory, readProjectSpace, readProjectSpaceForRepository } from "../../../src/server/projects/api";
import { connections } from "./support";

const input = {
  changes: [{ statement: "Find pipeline stages by name.", source: "https://example.invalid/changes/104",
    approval: "Owner approved change 104, revision 7.", release: "preview" as const }],
  audience: "Pipeline editors", brandRevision: "style-1", brandGuidance: "Use short factual sentences.",
};
const review = { kind: "review", choice: "pass", note: "Compared with the approved revision." } as const;
const accept = { kind: "decide", choice: "approve", note: "Approve this revision for local download." } as const;
type Session = { userId: string; webSessionVersion: number };
const refuses = (...codes: string[]) => (error: unknown) => error instanceof AnnouncementRefusal && codes.includes(error.code);

async function accounts(t: TestContext) {
  const pool = connections(2);
  const [db, fresh] = pool.all;
  const ids: string[] = [];
  t.after(async () => {
    try { await db.user.deleteMany({ where: { id: { in: ids } } }); }
    finally { await pool.disconnect(); }
  });
  async function user() {
    const row = await db.user.create({ data: { login: randomUUID(), githubId: -randomInt(1, 2_000_000_000) } });
    ids.push(row.id);
    return { userId: row.id, webSessionVersion: row.webSessionVersion };
  }
  return { db, fresh, owner: await user(), other: await user() };
}
const space = (db: PrismaClient, owner: Session, name: string) =>
  db.projectSpace.create({ data: { ownerUserId: owner.userId, name } });
async function approved(db: PrismaClient, owner: Session, key = randomUUID()) {
  const draft = await createAnnouncementRun(db, owner, input, key);
  const checked = await advanceAnnouncementRun(db, owner, draft.id, draft.version, review);
  const done = await advanceAnnouncementRun(db, owner, draft.id, checked.version, accept);
  return { ...done, text: await downloadAnnouncement(db, owner, done.id, done.version) };
}
const saved = (db: PrismaClient, id: string) => db.workflowInstance.findUniqueOrThrow({ where: { id }, include: {
  artifacts: { orderBy: { revision: "asc" }, include: { entries: { orderBy: { version: "asc" } } } },
} });
const assign = (db: PrismaClient, id: string, projectSpaceId: string) =>
  db.workflowInstance.update({ where: { id }, data: { projectSpaceId } });

it("keeps a future project result out of every account-level read, replay, change and approved download", async t => {
  const { db, fresh, owner } = await accounts(t);
  const home = await space(db, owner, "Research");
  const legacy = await approved(db, owner);
  const key = randomUUID();
  const scoped = await approved(db, owner, key);
  await assign(db, scoped.id, home.id);
  const before = await saved(db, scoped.id);

  assert.deepEqual((await listAnnouncementRuns(fresh, owner)).map(r => r.id), [legacy.id]);
  assert.equal(await getAnnouncementRun(fresh, owner, scoped.id), null);
  await assert.rejects(downloadAnnouncement(fresh, owner, scoped.id, scoped.version), refuses("absent"));
  await assert.rejects(advanceAnnouncementRun(fresh, owner, scoped.id, scoped.version,
    { kind: "revise", input: { ...input, brandRevision: "style-2" } }), refuses("absent"));
  await assert.rejects(createAnnouncementRun(fresh, owner, input, key), refuses("stale", "absent"));
  assert.deepEqual(await saved(db, scoped.id), before);
  assert.equal(await db.workflowInstance.count({ where: { workspace: { ownerUserId: owner.userId } } }), 2);
  assert.equal(await downloadAnnouncement(fresh, owner, legacy.id, legacy.version), legacy.text);
});

it("opens only the selected owner's project and exact result revision without materializing adapter rows", async t => {
  const { db, fresh, owner, other } = await accounts(t);
  const first = await space(db, owner, "Research"), sibling = await space(db, owner, "Copy");
  const foreign = await space(db, other, "Private");
  const run = await approved(db, owner);
  await assign(db, run.id, first.id);
  const before = await saved(db, run.id);

  assert.equal((await readProjectSpace(fresh, owner, first.id))?.connection, "none");
  assert.equal(await readProjectSpace(fresh, other, first.id), null);
  assert.equal(await readProjectSpace(fresh, owner, foreign.id), null);
  assert.deepEqual((await listProjectAnnouncementRuns(fresh, owner, first.id)).items.map(r => r.id), [run.id]);
  assert.deepEqual((await listProjectAnnouncementRuns(fresh, owner, sibling.id)).items, []);
  assert.equal((await getProjectAnnouncementRun(fresh, owner, first.id, run.id))?.text, run.text);
  assert.equal(await downloadProjectAnnouncement(fresh, owner, first.id, run.id, run.version), run.text);
  assert.match(run.text, /Find pipeline stages by name\./);
  await assert.rejects(downloadProjectAnnouncement(fresh, owner, first.id, run.id, run.version - 1), refuses("stale"));
  for (const [actor, wrong] of [[owner, sibling.id], [other, foreign.id], [other, first.id]] as const) {
    assert.equal(await getProjectAnnouncementRun(fresh, actor, wrong, run.id), null);
    await assert.rejects(downloadProjectAnnouncement(fresh, actor, wrong, run.id, run.version), refuses("absent"));
  }
  assert.deepEqual(await saved(db, run.id), before);
  assert.equal(await db.project.count({ where: { ownerUserId: { in: [owner.userId, other.userId] } } }), 0);
  assert.equal(await db.gitHubConnection.count({ where: { userId: owner.userId } }), 0);
});

it("keeps the timestamp, repository name, slug and identity through lazy materialization and disconnect", async t => {
  const { db, fresh, owner, other } = await accounts(t);
  const slug = randomUUID();
  const repo = await db.project.create({ data: { slug, name: "Canonical name", repo: "roadmap", repoOwner: "example",
    branch: "main", ownerUserId: owner.userId, createdAt: new Date("2026-01-01T00:00:00Z") } });
  const projected = await readProjectSpace(fresh, owner, repo.id);
  assert.deepEqual([projected?.id, projected?.name, projected?.slug, projected?.createdAt, projected?.connection],
    [repo.id, "Canonical name", slug, repo.createdAt, "connected"]);
  assert.equal(await db.projectSpace.count({ where: { ownerUserId: owner.userId } }), 0);
  await db.projectSpace.create({ data: { id: repo.id, ownerUserId: owner.userId, repositoryProjectId: repo.id, name: "Stale copied name" } });
  await db.project.update({ where: { id: repo.id }, data: { disconnectedAt: new Date(), available: false } });
  const [after] = (await readProjectDirectory(fresh, owner)).items;
  assert.deepEqual([after?.id, after?.name, after?.slug, after?.createdAt, after?.connection],
    [repo.id, "Canonical name", slug, repo.createdAt, "disconnected"]);
  assert.equal(await readProjectSpace(fresh, other, repo.id), null);
  const missing = await db.projectSpace.create({ data: { ownerUserId: owner.userId, repositoryProjectId: randomUUID(), name: "Missing adapter" } });
  assert.equal(await readProjectSpace(fresh, owner, missing.id), null);
  assert.deepEqual((await readProjectDirectory(fresh, owner)).items.map(r => r.id), [repo.id]);
  assert.equal((await db.projectSpace.findUniqueOrThrow({ where: { id: missing.id } })).name, "Missing adapter");
});

it("rechecks scope when recording the actual step receipt for both kinds of approved download", async t => {
  const { db, fresh, owner } = await accounts(t);
  const home = await space(db, owner, "Approved copy");
  const legacy = await approved(db, owner), scoped = await approved(db, owner);
  await assign(db, scoped.id, home.id);
  const receiptScopes: Array<{ id: unknown; scope: unknown }> = [];
  const observable = fresh.$extends({ query: { workflowInstance: { async findFirst({ args, query }) {
    if (args.select?.version === true && args.select?.artifactVersion === true) {
      receiptScopes.push({ id: args.where?.id, scope: args.where?.projectSpaceId });
    }
    return query(args);
  } } } }) as unknown as PrismaClient;
  assert.equal(await downloadAnnouncement(observable, owner, legacy.id, legacy.version), legacy.text);
  assert.equal(await downloadProjectAnnouncement(observable, owner, home.id, scoped.id, scoped.version), scoped.text);
  assert.deepEqual(receiptScopes, [{ id: legacy.id, scope: null }, { id: scoped.id, scope: home.id }]);
});

it("requires this exact approval purpose, actor, review and current version even when text did not change", async t => {
  const { db, fresh, owner, other } = await accounts(t);
  const home = await space(db, owner, "Current copy");
  const first = await approved(db, owner);
  const revised = await advanceAnnouncementRun(db, owner, first.id, first.version,
    { kind: "revise", input: { ...input, brandRevision: "updated" }, text: first.text });
  const checked = await advanceAnnouncementRun(db, owner, first.id, revised.version, review);
  const last = await advanceAnnouncementRun(db, owner, first.id, checked.version, accept);
  await assign(db, last.id, home.id);
  await assert.rejects(downloadProjectAnnouncement(fresh, owner, home.id, last.id, first.version), refuses("stale"));
  const where = { runId_version: { runId: last.id, version: last.version } };
  const decision = await db.workflowEntry.findUniqueOrThrow({ where });
  for (const field of [{ actor: other.userId }, { purpose: "publish" }, { basedOnVersion: first.version }]) {
    await db.workflowEntry.update({ where, data: field });
    const detail = await getProjectAnnouncementRun(fresh, owner, home.id, last.id);
    assert.equal(detail?.review?.choice, "pass");
    assert.equal(detail?.decision, null);
    await assert.rejects(downloadProjectAnnouncement(fresh, owner, home.id, last.id, last.version), refuses("blocked"));
    await db.workflowEntry.update({ where, data: { actor: decision.actor, purpose: decision.purpose, basedOnVersion: decision.basedOnVersion } });
  }
  const reviewKey = { runId_version: { runId: last.id, version: checked.version } };
  await db.workflowEntry.update({ where: reviewKey, data: { actor: other.userId } });
  const unreviewed = await getProjectAnnouncementRun(fresh, owner, home.id, last.id);
  assert.equal(unreviewed?.review, null);
  assert.equal(unreviewed?.decision, null);
  await assert.rejects(downloadProjectAnnouncement(fresh, owner, home.id, last.id, last.version), refuses("blocked"));
  await db.workflowEntry.update({ where: reviewKey, data: { actor: owner.userId } });
  assert.equal((await getProjectAnnouncementRun(fresh, owner, home.id, last.id))?.decision?.choice, "approve");
  assert.equal(await downloadProjectAnnouncement(fresh, owner, home.id, last.id, last.version), first.text);
  await db.user.update({ where: { id: owner.userId }, data: { webSessionVersion: { increment: 1 } } });
  assert.equal(await readProjectSpace(fresh, owner, home.id), null);
  assert.deepEqual((await readProjectDirectory(fresh, owner)).items, []);
  await assert.rejects(downloadProjectAnnouncement(fresh, owner, home.id, last.id, last.version), refuses("unavailable"));
  const active = { ...owner, webSessionVersion: owner.webSessionVersion + 1 };
  assert.equal(await downloadProjectAnnouncement(fresh, active, home.id, last.id, last.version), first.text);
  await db.user.update({ where: { id: owner.userId }, data: { restrictedAt: new Date() } });
  assert.deepEqual((await readProjectDirectory(fresh, active)).items, []);
  await assert.rejects(getProjectAnnouncementRun(fresh, active, home.id, last.id), refuses("unavailable"));
});

it("deletes canonical account data but neither erases nor reclassifies another workspace's orphaned result", async t => {
  const { db, fresh, owner, other } = await accounts(t);
  const removed = await space(db, owner, "Removed"), kept = await space(db, other, "Kept");
  const own = await approved(db, owner), orphan = await approved(db, other), intact = await approved(db, other);
  const legacy = await approved(db, other);
  await assign(db, own.id, removed.id); await assign(db, orphan.id, removed.id); await assign(db, intact.id, kept.id);
  const before = await saved(db, orphan.id);
  assert.equal(await getProjectAnnouncementRun(fresh, owner, removed.id, orphan.id), null);
  assert.equal(await getProjectAnnouncementRun(fresh, other, removed.id, orphan.id), null);
  const secret = "synthetic-a0-account-deletion-".repeat(2);
  const now = new Date(Date.UTC(2000, 0, 1) + randomInt(1, 2_000_000_000));
  assert.equal(await db.accountDeletion.count({ where: { deletedAt: now } }), 0);
  try {
    const remove = () => db.$transaction(tx => deleteAccountIn(tx, { userId: owner.userId, secret, now }));
    assert.deepEqual(await remove(), { deleted: true });
    assert.deepEqual(await remove(), { deleted: false });
    assert.equal(await db.accountDeletion.count({ where: { deletedAt: now } }), 1);
    assert.equal(await db.projectSpace.count({ where: { id: removed.id } }), 0);
    assert.equal(await db.workflowEntry.count({ where: { runId: own.id } }), 0);
    assert.equal(await db.workflowArtifact.count({ where: { runId: own.id } }), 0);
    assert.deepEqual(await saved(db, orphan.id), before);
    assert.equal(await getAnnouncementRun(fresh, other, orphan.id), null);
    assert.equal(await getProjectAnnouncementRun(fresh, other, removed.id, orphan.id), null);
    assert.deepEqual((await listAnnouncementRuns(fresh, other)).map(r => r.id), [legacy.id]);
    assert.equal(await downloadProjectAnnouncement(fresh, other, kept.id, intact.id, intact.version), intact.text);
  } finally { await db.accountDeletion.deleteMany({ where: { deletedAt: now } }); }
});

it("pages over 1,001 tied project and result rows without skipping IDs or loading every row or article body", async t => {
  const { db, fresh, owner, other } = await accounts(t);
  const prefix = randomUUID(), createdAt = new Date("2026-12-01T00:00:00Z");
  const ids = Array.from({ length: 1001 }, (_, n) => prefix + "-" + String(n).padStart(4, "0"));
  await db.projectSpace.createMany({ data: ids.map(id => ({ id, createdAt, ownerUserId: owner.userId, name: "Common" })) });
  const otherSpace = await space(db, other, "Common");
  const workspace = await db.workflowWorkspace.create({ data: { ownerUserId: owner.userId } });
  const first = ids[0];
  await db.workflowInstance.createMany({ data: ids.map(id => ({ id, workspaceId: workspace.id, projectSpaceId: first,
    recipe: "release-announcement", recipeRevision: 1, requestId: randomUUID(), createdAt, version: 1, phase: "review", artifactVersion: 1 })) });
  await db.workflowArtifact.createMany({ data: ids.map(runId => ({ runId, revision: 1, input, text: "Long content does not belong in a list.".repeat(200) })) });
  await db.workflowEntry.createMany({ data: ids.map(runId => ({ runId, version: 1, artifactVersion: 1, contract: "announcement-draft",
    contractRevision: 1, actor: "local-composer", purpose: "compose-draft", choice: "draft" })) });
  const batches: number[] = [];
  const lean = fresh.$extends({ query: { async $allOperations({ args, query }) {
    const value = await query(args);
    if (Array.isArray(value)) {
      batches.push(value.length);
      for (const row of value) {
        assert.equal(Object.hasOwn(row, "text"), false);
        assert.equal(Object.hasOwn(row, "input"), false);
      }
    }
    return value;
  } } }) as unknown as PrismaClient;
  async function traverse(read: (cursor?: string) => Promise<{ items: { id: string }[]; nextCursor: string | null }>) {
    const got: string[] = []; let cursor: string | undefined;
    do {
      const before = batches.length;
      const page = await read(cursor);
      assert.ok(page.items.length >= 1 && page.items.length <= 20);
      assert.ok(batches.length - before > 0 && batches.length - before <= 4);
      for (const count of batches.slice(before)) assert.ok(count <= 21);
      got.push(...page.items.map(r => r.id));
      assert.ok(got.length <= ids.length);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    assert.deepEqual(got, [...ids].reverse());
  }
  await traverse(cursor => readProjectDirectory(lean, owner, cursor));
  await traverse(cursor => listProjectAnnouncementRuns(lean, owner, first, cursor));
  assert.deepEqual((await listProjectAnnouncementRuns(fresh, other, otherSpace.id)).items, []);
  assert.deepEqual((await listProjectAnnouncementRuns(fresh, other, first)).items, []);
});

it("keeps inconsistent adapter and logical space identities inaccessible instead of presenting them as unconnected", async t => {
  const { db, fresh, owner, other } = await accounts(t);
  const linked = async (ownerUserId: string) => db.project.create({ data: { ownerUserId, slug: randomUUID(), name: "Archive",
    repoOwner: "owner", repo: randomUUID(), branch: "main" } });
  const foreignRepo = await linked(other.userId);
  const foreign = await db.projectSpace.create({ data: { ownerUserId: owner.userId, name: "Research", repositoryProjectId: foreignRepo.id } });
  const collision = await linked(owner.userId);
  await db.projectSpace.create({ data: { id: collision.id, ownerUserId: owner.userId, name: "Incomplete" } });
  const ghost = await linked(owner.userId);
  const run = await approved(db, owner);
  await assign(db, run.id, ghost.id);

  assert.equal(await readProjectSpace(fresh, owner, foreign.id), null);
  assert.equal(await readProjectSpace(fresh, other, foreign.id), null);
  assert.equal(await readProjectSpace(fresh, owner, collision.id), null);
  assert.deepEqual((await readProjectDirectory(fresh, owner)).items.map(r => r.id), [ghost.id]);
  assert.equal((await readProjectSpace(fresh, owner, ghost.id))?.materialized, false);
  assert.equal(await getProjectAnnouncementRun(fresh, owner, ghost.id, run.id), null);
  assert.deepEqual((await listProjectAnnouncementRuns(fresh, owner, ghost.id)).items, []);
  await assert.rejects(downloadProjectAnnouncement(fresh, owner, ghost.id, run.id, run.version), refuses("absent"));
  assert.equal(await getAnnouncementRun(fresh, owner, run.id), null);
  assert.equal((await saved(db, run.id)).projectSpaceId, ghost.id);
});

it("immediately opens a project registered by the existing CLI HTTP contract without allocating a ProjectSpace", async t => {
  const { db, fresh, owner } = await accounts(t);
  const token = newToken(), slug = randomUUID();
  await db.userToken.create({ data: { userId: owner.userId, hash: token.hash, label: "A0 synthetic legacy-client test" } });
  const post = () => register(new Request("https://example.test/api/projects", {
    method: "POST", headers: { authorization: "Bearer " + token.plain, "content-type": "application/json" },
    body: JSON.stringify({ owner: "synthetic-owner", repo: slug, slug, branch: "release/1.0" }),
  }));
  assert.equal((await post()).status, 201);
  const stored = await db.project.findUniqueOrThrow({ where: { slug } });
  assert.equal((await readProjectSpace(fresh, owner, stored.id))?.slug, slug);
  assert.deepEqual((await readProjectDirectory(fresh, owner)).items.map(project => project.id), [stored.id]);
  assert.equal((await post()).status, 200);
  assert.equal(await db.projectSpace.count({ where: { ownerUserId: owner.userId } }), 0);
  assert.equal(await db.workflowWorkspace.count({ where: { ownerUserId: owner.userId } }), 0);
  assert.deepEqual(await db.project.findUnique({ where: { slug } }), stored);
});

it("filters disconnected repository shortcuts before pagination without hiding them from the full directory", async t => {
  const { db, fresh, owner, other } = await accounts(t);
  const early = new Date("2026-01-01T00:00:00Z"), late = new Date("2026-01-02T00:00:00Z");
  const seed = { ownerUserId: owner.userId, repoOwner: "owner", branch: "main", name: "Project" };
  const old = await db.project.create({ data: { ...seed, repo: "active", slug: randomUUID(), createdAt: early } });
  const withoutRepo = await db.projectSpace.create({ data: { ownerUserId: owner.userId, name: "Writing", createdAt: early } });
  const disconnected = Array.from({ length: 21 }, () => randomUUID());
  await db.project.createMany({ data: disconnected.map(id => ({ ...seed, id, slug: id, repo: id,
    createdAt: late, disconnectedAt: late, available: false })) });
  const full = await readProjectDirectory(fresh, owner);
  assert.equal(full.items.length, 20);
  assert.ok(full.items.every(row => row.connection === "disconnected"));
  assert.ok(full.nextCursor);
  const shortcuts = await readProjectDirectory(fresh, owner, undefined, { disconnectedAt: null });
  assert.deepEqual(shortcuts.items.map(row => row.id).sort(), [old.id, withoutRepo.id].sort());
  assert.equal(shortcuts.nextCursor, null);
  assert.deepEqual((await readProjectDirectory(fresh, other, undefined, { disconnectedAt: null })).items, []);
  assert.equal((await readProjectSpaceForRepository(fresh, owner, old.id))?.id, old.id);
  assert.equal(await readProjectSpaceForRepository(fresh, other, old.id), null);
});
