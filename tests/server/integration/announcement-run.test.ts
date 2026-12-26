import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { it } from "node:test";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import {
  advanceAnnouncementRun, AnnouncementRefusal, createAnnouncementRun, downloadAnnouncement,
  getAnnouncementRun, listAnnouncementRuns,
} from "../../../src/server/pipeline/api";
import { deleteAccount, githubIdHash } from "../../../src/server/account/deletion";
import { connections } from "./support";

const source = {
  changes: [{
    statement: "Find pipeline stages by name.",
    source: "https://example.invalid/changes/104",
    approval: "Owner approved change 104, revision 7.",
    release: "preview" as const,
  }],
  audience: "Pipeline editors",
  brandRevision: "style-1",
  brandGuidance: "Use short factual sentences.",
};
const passReview = { kind: "review", choice: "pass", note: "Compared the draft with change 104 and style-1." } as const;
const approve = { kind: "decide", choice: "approve", note: "Approve this revision for local download." } as const;

type Session = { userId: string; webSessionVersion: number };
async function asAccount(test: (writer: PrismaClient, reader: PrismaClient, owner: Session, other: Session) => Promise<void>) {
  const pool = connections(2);
  const [writer, reader] = pool.all;
  const users: string[] = [];
  const account = async () => {
    const u = await writer.user.create({ data: { login: randomUUID(), githubId: -randomInt(1, 2_000_000_000) } });
    users.push(u.id);
    return { userId: u.id, webSessionVersion: u.webSessionVersion };
  };
  try { await test(writer, reader, await account(), await account()); }
  finally {
    try { await writer.user.deleteMany({ where: { id: { in: users } } }); }
    finally { await pool.disconnect(); }
  }
}
const refuses = (...codes: string[]) => (e: unknown) => e instanceof AnnouncementRefusal && codes.includes(e.code);

it("resumes in a second database client without a development project, and downloads exactly the owner-approved draft", async () => {
  await asAccount(async (db, fresh, owner, other) => {
    const run = await createAnnouncementRun(db, owner, source);
    const draft = await getAnnouncementRun(fresh, owner, run.id);
    assert.ok(draft);
    assert.equal(draft.phase, "review");
    assert.match(draft.text, /Find pipeline stages by name\./);
    assert.equal(draft.decision, null);
    assert.deepEqual((await listAnnouncementRuns(fresh, owner)).map(item => item.id), [run.id]);
    assert.deepEqual(await listAnnouncementRuns(fresh, other), []);
    assert.equal(await getAnnouncementRun(fresh, other, run.id), null);
    await assert.rejects(downloadAnnouncement(fresh, owner, run.id, run.version), refuses("blocked"));
    await assert.rejects(advanceAnnouncementRun(db, owner, run.id, run.version, approve), refuses("blocked"));
    const reviewed = await advanceAnnouncementRun(db, owner, run.id, run.version, passReview);
    assert.equal(reviewed.phase, "approval");
    assert.equal((await getAnnouncementRun(fresh, owner, run.id))?.decision, null);
    await assert.rejects(downloadAnnouncement(fresh, owner, run.id, reviewed.version), refuses("blocked"));
    await assert.rejects(advanceAnnouncementRun(fresh, other, run.id, reviewed.version, approve), refuses("absent", "unavailable"));
    const decided = await advanceAnnouncementRun(db, owner, run.id, reviewed.version, approve);
    assert.equal(decided.phase, "approved");
    await assert.rejects(downloadAnnouncement(fresh, other, run.id, decided.version), refuses("absent", "unavailable"));
    const visible = await getAnnouncementRun(fresh, owner, run.id);
    assert.equal(visible?.review?.choice, "pass");
    assert.equal(visible?.decision?.choice, "approve");
    assert.equal(await downloadAnnouncement(fresh, owner, run.id, decided.version), draft.text);
    assert.equal((await getAnnouncementRun(db, owner, run.id))?.version, decided.version);
    assert.equal(await fresh.project.count({ where: { ownerUserId: owner.userId } }), 0);
    assert.equal(await fresh.gitHubConnection.count({ where: { userId: owner.userId } }), 0);
  });
});

it("account deletion removes only its announcement inputs, revisions and decisions and leaves the deletion receipt", async () => {
  await asAccount(async (db, fresh, owner, other) => {
    async function approvedRun(session: Session) {
      const draft = await createAnnouncementRun(db, session, source);
      const reviewed = await advanceAnnouncementRun(db, session, draft.id, draft.version, passReview);
      return advanceAnnouncementRun(db, session, draft.id, reviewed.version, approve);
    }
    const victim = await approvedRun(owner);
    const survivor = await approvedRun(other);
    const victimText = await downloadAnnouncement(fresh, owner, victim.id, victim.version);
    await advanceAnnouncementRun(db, owner, victim.id, victim.version, {
      kind: "revise", input: { ...source, brandRevision: "style-2" }, text: victimText,
    });
    const before = await getAnnouncementRun(fresh, other, survivor.id);
    assert.equal(before?.phase, "approved");
    const counts = (userId: string, runId: string) => Promise.all([
      fresh.workflowWorkspace.count({ where: { ownerUserId: userId } }),
      fresh.workflowInstance.count({ where: { id: runId } }),
      fresh.workflowArtifact.count({ where: { runId } }),
      fresh.workflowEntry.count({ where: { runId } }),
    ]);
    assert.deepEqual(await counts(owner.userId, victim.id), [1, 1, 2, 4]);
    assert.deepEqual(await counts(other.userId, survivor.id), [1, 1, 1, 3]);
    const { githubId } = await db.user.findUniqueOrThrow({ where: { id: owner.userId }, select: { githubId: true } });
    const secret = "announcement-deletion-fixture-".repeat(2);
    const hash = githubIdHash(secret, githubId);
    const now = new Date("2026-12-26T00:00:00Z");
    try {
      assert.deepEqual(await deleteAccount(db, { userId: owner.userId, secret, now }), { deleted: true });
      assert.deepEqual(await counts(owner.userId, victim.id), [0, 0, 0, 0]);
      assert.deepEqual(await counts(other.userId, survivor.id), [1, 1, 1, 3]);
      assert.deepEqual(await getAnnouncementRun(fresh, other, survivor.id), before);
      assert.equal(await downloadAnnouncement(fresh, other, survivor.id, survivor.version), before?.text);
      const receipts = await fresh.accountDeletion.findMany({
        where: { githubIdHash: hash }, select: { githubIdHash: true, deletedAt: true },
      });
      assert.deepEqual(receipts, [{ githubIdHash: hash, deletedAt: now }]);
    } finally {
      await db.accountDeletion.deleteMany({ where: { githubIdHash: hash } });
    }
  });
});

it("invalidates even byte-identical copy when the brand revision changes, and rejects a stale tab without deleting its history", async () => {
  await asAccount(async (db, fresh, owner) => {
    const run = await createAnnouncementRun(db, owner, source);
    const review = await advanceAnnouncementRun(db, owner, run.id, run.version, passReview);
    const old = await advanceAnnouncementRun(db, owner, run.id, review.version, approve);
    const text = await downloadAnnouncement(fresh, owner, run.id, old.version);
    const next = await advanceAnnouncementRun(db, owner, run.id, old.version, {
      kind: "revise", input: { ...source, brandRevision: "style-2" }, text,
    });
    assert.equal(next.phase, "review");
    const view = await getAnnouncementRun(fresh, owner, run.id);
    assert.equal(view?.text, text);
    assert.equal(view?.input.brandRevision, "style-2");
    assert.equal(view?.review, null);
    assert.equal(view?.decision, null);
    const originalDecision = await fresh.workflowEntry.findUnique({
      where: { runId_version: { runId: run.id, version: old.version } },
      select: { choice: true, artifactVersion: true, actor: true },
    });
    assert.deepEqual(originalDecision, { choice: "approve", artifactVersion: run.version, actor: owner.userId });
    await assert.rejects(downloadAnnouncement(fresh, owner, run.id, old.version), refuses("stale"));
    await assert.rejects(downloadAnnouncement(fresh, owner, run.id, next.version), refuses("blocked"));
    await assert.rejects(advanceAnnouncementRun(fresh, owner, run.id, old.version, approve), refuses("stale"));
    const reviewedAgain = await advanceAnnouncementRun(db, owner, run.id, next.version, {
      ...passReview, note: "Compared the same text with style-2.",
    });
    const approvedAgain = await advanceAnnouncementRun(db, owner, run.id, reviewedAgain.version, approve);
    assert.equal(await downloadAnnouncement(fresh, owner, run.id, approvedAgain.version), text);
    await assert.rejects(downloadAnnouncement(fresh, owner, run.id, old.version), refuses("stale"));
  });
});

it("does not produce an export for missing approval evidence, an unsupported release claim, or a request for changes", async () => {
  await asAccount(async (db, fresh, owner) => {
    const missing = { ...source, changes: [{ ...source.changes[0], approval: "  " }] };
    await assert.rejects(createAnnouncementRun(db, owner, missing), refuses("invalid", "blocked"));
    const releasedWithoutProof = { ...source, changes: [{ ...source.changes[0], release: "released" }] };
    await assert.rejects(createAnnouncementRun(db, owner, releasedWithoutProof), refuses("invalid", "blocked"));
    assert.deepEqual(await listAnnouncementRuns(fresh, owner), []);
    const contradiction = await createAnnouncementRun(db, owner, {
      ...source, changes: [{ ...source.changes[0], statement: "Available now to everyone." }],
    });
    await assert.rejects(advanceAnnouncementRun(fresh, owner, contradiction.id, contradiction.version, passReview), refuses("blocked"));
    assert.equal((await getAnnouncementRun(fresh, owner, contradiction.id))?.review, null);
    await assert.rejects(downloadAnnouncement(fresh, owner, contradiction.id, contradiction.version), refuses("blocked"));
    const run = await createAnnouncementRun(db, owner, source);
    const edited = await advanceAnnouncementRun(db, owner, run.id, run.version, {
      kind: "revise", input: source, text: "Released today: editors can now find stages twice as fast.",
    });
    await assert.rejects(advanceAnnouncementRun(fresh, owner, run.id, edited.version, passReview), refuses("blocked", "invalid"));
    const changes = await advanceAnnouncementRun(db, owner, run.id, edited.version, {
      kind: "review", choice: "changes", note: "Only preview evidence; neither release nor the speed claim has evidence.",
    });
    assert.equal(changes.phase, "changes");
    await assert.rejects(advanceAnnouncementRun(db, owner, run.id, changes.version, approve), refuses("blocked"));
    await assert.rejects(downloadAnnouncement(fresh, owner, run.id, changes.version), refuses("blocked"));
    assert.equal((await getAnnouncementRun(fresh, owner, run.id))?.review?.choice, "changes");
  });
});

it("deduplicates repeated creates and concurrent decisions, and rejects a revoked session after approval", async () => {
  await asAccount(async (db, fresh, owner) => {
    const key = randomUUID();
    const run = await createAnnouncementRun(db, owner, source, key);
    assert.equal((await createAnnouncementRun(fresh, owner, source, key)).id, run.id);
    await assert.rejects(createAnnouncementRun(fresh, owner, { ...source, audience: "Different readers" }, key), refuses("stale"));
    assert.equal((await listAnnouncementRuns(fresh, owner)).length, 1);
    const reviewed = await advanceAnnouncementRun(db, owner, run.id, run.version, passReview);
    const decisions = await Promise.allSettled([db, fresh].map(client =>
      advanceAnnouncementRun(client, owner, run.id, reviewed.version, approve)));
    assert.equal(decisions.filter(result => result.status === "fulfilled").length, 1);
    const lost = decisions.find(result => result.status === "rejected");
    assert.ok(lost && refuses("stale")(lost.reason));
    const approved = await getAnnouncementRun(fresh, owner, run.id);
    assert.equal(approved?.phase, "approved");
    assert.ok(approved);
    await db.user.update({ where: { id: owner.userId }, data: { webSessionVersion: { increment: 1 } } });
    await assert.rejects(downloadAnnouncement(fresh, owner, run.id, approved.version), refuses("unavailable", "absent"));
    const currentOwner = { ...owner, webSessionVersion: owner.webSessionVersion + 1 };
    assert.equal(await downloadAnnouncement(fresh, currentOwner, run.id, approved.version), approved.text);
    await db.user.update({ where: { id: owner.userId }, data: { restrictedAt: new Date() } });
    await assert.rejects(downloadAnnouncement(fresh, currentOwner, run.id, approved.version), refuses("unavailable", "absent"));
  });
});
