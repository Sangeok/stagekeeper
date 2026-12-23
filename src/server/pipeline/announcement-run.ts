import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { announcementRegistry, composeAnnouncement, isSupportedAnnouncement, parseAnnouncementInput, type AnnouncementInput } from "@harness/app-core/pipeline/announcement";
import { executeStep } from "./step-execution";

type Session = { userId: string; webSessionVersion: number };
type Tx = Prisma.TransactionClient;
type Database = Pick<PrismaClient, "$transaction">;
type Phase = "review" | "changes" | "approval" | "approved";
type Code = "absent" | "unavailable" | "invalid" | "stale" | "blocked";
type Contract = keyof typeof capabilities;
type Command =
  | { kind: "revise"; input: AnnouncementInput; text?: string }
  | { kind: "review"; choice: "pass" | "changes"; note: string }
  | { kind: "decide"; choice: "approve" | "reject"; note: string };
const recipe = "release-announcement";
const capabilities = {
  "announcement-draft": "compose-draft", "announcement-review": "record-review",
  "announcement-approve-export": "decide-export", "announcement-export-text": "download-text"
} as const;
const purpose = "download-text";
export class AnnouncementRefusal extends Error {
  constructor(readonly code: Code) { super(code); this.name = "AnnouncementRefusal"; }
}
function fail(code: Code): never { throw new AnnouncementRefusal(code); }
function phase(s: string): Phase {
  if (s === "review" || s === "changes" || s === "approval" || s === "approved") return s;
  return fail("blocked");
}
function summary(r: { id: string; version: number; phase: string }) { return { id: r.id, version: r.version, phase: phase(r.phase) }; }
function accountRead(tx: Tx, s: Session) {
  return tx.user.findFirst({ where: { id: s.userId, restrictedAt: null, webSessionVersion: s.webSessionVersion }, select: { id: true } });
}
function withSession<T>(db: Database, s: Session, write: boolean, work: (tx: Tx) => Promise<T>) {
  if (!s?.userId || !Number.isSafeInteger(s.webSessionVersion)) fail("unavailable");
  return db.$transaction(async tx => {
    const rows = write
      ? await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${s.userId} AND "webSessionVersion" = ${s.webSessionVersion} AND "restrictedAt" IS NULL FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${s.userId} AND "webSessionVersion" = ${s.webSessionVersion} AND "restrictedAt" IS NULL FOR SHARE`;
    if (!rows.length) fail("unavailable");
    return work(tx);
  }, { timeout: 15000 });
}
async function fetchRun(tx: Tx, s: Session, id: string) {
  const run = await tx.workflowInstance.findFirst({ where: { id, recipe, workspace: { ownerUserId: s.userId } } });
  if (!run) return null;
  if (run.recipeRevision !== 1) fail("blocked");
  const a = await tx.workflowArtifact.findUnique({ where: { runId_revision: { runId: id, revision: run.artifactVersion } } });
  const input = parseAnnouncementInput(a?.input);
  if (!a || !input) fail("blocked");
  const entries = await tx.workflowEntry.findMany({
    where: {
      runId: id, artifactVersion: a.revision,
      version: { in: [run.artifactVersion, run.reviewVersion ?? -1, run.decisionVersion ?? -1] }
    }
  });
  const review = entries.find(e => e.version === run.reviewVersion && e.contract === "announcement-review" && e.contractRevision === 1) ?? null;
  const decision = entries.find(e => e.version === run.decisionVersion && e.contract === "announcement-approve-export" && e.contractRevision === 1 && e.purpose === purpose) ?? null;
  const creation = entries.find(e => e.version === a.revision && e.contract === "announcement-draft" && e.contractRevision === 1);
  if (!creation || (creation.actor !== "local-composer" && creation.actor !== s.userId)) fail("blocked");
  const draftedBy: "local-composer" | "owner" = creation.actor === "local-composer" ? "local-composer" : "owner";
  return { ...summary(run), artifactVersion: a.revision, draftedBy, input, text: a.text, review, decision };
}
type Run = NonNullable<Awaited<ReturnType<typeof fetchRun>>>;
function publicNote(v: Run["decision"]) { return v ? { choice: v.choice, note: v.note ?? "" } : null; }
export const getAnnouncementRun = (db: Database, s: Session, id: string) => withSession(db, s, false, async tx => {
  const r = await fetchRun(tx, s, id);
  return r ? { ...summary(r), artifactVersion: r.artifactVersion, draftedBy: r.draftedBy, grounded: isSupportedAnnouncement(r.input, r.text), input: r.input, text: r.text, review: publicNote(r.review), decision: publicNote(r.decision) } : null;
});
export const listAnnouncementRuns = (db: Database, s: Session) => withSession(db, s, false, async tx => {
  const runs = await tx.workflowInstance.findMany({
    where: { workspace: { ownerUserId: s.userId }, recipe, recipeRevision: 1 },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, phase: true, version: true, artifacts: { orderBy: { revision: "desc" }, take: 1, select: { input: true } } }
  });
  return runs.map(r => ({ ...summary(r), title: parseAnnouncementInput(r.artifacts[0]?.input)?.changes[0]?.statement ?? recipe }));
});
function validNote(note: unknown): note is string {
  return typeof note === "string" && !!note.trim() && note.length <= 2000 && !unsafeText(note);
}
function unsafeText(text: string) { return Array.from(text).some(c => ((c.codePointAt(0) ?? 0) < 32 && c !== "\n" && c !== "\t") || c === "\u007f"); }

async function dispatch(tx: Tx, s: Session, instance: { id: string; version: number; artifactVersion: number }, contract: Contract,
  input: AnnouncementInput, text: string, perform: () => unknown, record: () => Promise<void>) {
  const entry = { runId: instance.id, entryId: contract, receipt: instance.version, inputRevision: String(instance.artifactVersion) };
  const result = await executeStep(announcementRegistry, {
    read: async () => ({ entry, step: { type: contract, revision: 1 }, phase: "ready", input: { input, text }, currentInputRevision: String(instance.artifactVersion) }),
    allows: async (_snapshot, required) => required.length === 1 && required[0] === capabilities[contract] && !!await accountRead(tx, s),
    perform: async () => ({ status: "completed", result: perform() }),
    record: async (actual, required) => {
      if (required.length !== 1 || required[0] !== capabilities[contract] || !await accountRead(tx, s)) return "permission-denied";
      const current = await tx.workflowInstance.findFirst({
        where: { id: actual.runId, recipe, recipeRevision: 1, workspace: { ownerUserId: s.userId } },
        select: { version: true, artifactVersion: true }
      });
      if (!current || current.version !== actual.receipt) return "stale-entry";
      if (String(current.artifactVersion) !== actual.inputRevision) return "stale-input";
      await record();
      return "recorded";
    }
  }, entry);
  if (result.status === "rejected") fail(result.reason.startsWith("stale") ? "stale" : result.reason === "permission-denied" ? "unavailable" : "blocked");
}
const reqKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function createAnnouncementRun(db: Database, s: Session, raw: unknown, requestId: string = randomUUID()) {
  const input = parseAnnouncementInput(raw);
  if (!input || typeof requestId !== "string" || !reqKey.test(requestId)) fail("invalid");
  return withSession(db, s, true, async tx => {
    const space = await tx.workflowWorkspace.upsert({ where: { ownerUserId: s.userId }, create: { ownerUserId: s.userId }, update: {}, select: { id: true } });
    const found = await tx.workflowInstance.findUnique({ where: { workspaceId_requestId: { workspaceId: space.id, requestId } } });
    if (found) {
      if (found.recipe !== recipe || found.recipeRevision !== 1) fail("stale");
      const original = await tx.workflowArtifact.findUnique({ where: { runId_revision: { runId: found.id, revision: 1 } }, select: { input: true } });
      if (JSON.stringify(parseAnnouncementInput(original?.input)) !== JSON.stringify(input)) fail("stale");
      return summary(found);
    }
    const r = await tx.workflowInstance.create({ data: { workspaceId: space.id, requestId, recipe, recipeRevision: 1, phase: "review", version: 0, artifactVersion: 0 } });
    return writeDraft(tx, s, r, input);
  });
}
async function writeDraft(tx: Tx, s: Session, r: { id: string; version: number; artifactVersion: number }, input: AnnouncementInput, manual?: string) {
  const text = manual ?? composeAnnouncement(input);
  if (typeof text !== "string" || !text.trim() || text.length > 10000 || unsafeText(text)) fail("invalid");
  const version = r.version + 1;
  await dispatch(tx, s, r, "announcement-draft", input, text, () => ({ text }), async () => {
    await tx.workflowArtifact.create({ data: { runId: r.id, revision: version, input, text } });
    await tx.workflowEntry.create({
      data: {
        runId: r.id, version, artifactVersion: version, contract: "announcement-draft",
        contractRevision: 1, choice: "draft", purpose: "compose-draft", actor: manual === undefined ? "local-composer" : s.userId
      }
    });
    await tx.workflowInstance.update({ where: { id: r.id, version: r.version }, data: { version, phase: "review", artifactVersion: version, reviewVersion: null, decisionVersion: null } });
  });
  return { id: r.id, version, phase: "review" as const };
}
function passed(r: Run, s: Session) {
  return r.review?.choice === "pass" && r.review.actor === s.userId && r.review.purpose === "record-review"
    && r.review.basedOnVersion === r.artifactVersion && isSupportedAnnouncement(r.input, r.text);
}
export async function advanceAnnouncementRun(db: Database, s: Session, id: string, expected: number, cmd: Command) {
  if (!Number.isSafeInteger(expected) || expected < 1 || !cmd || typeof cmd !== "object") fail("invalid");
  return withSession(db, s, true, async tx => {
    const r = await fetchRun(tx, s, id);
    if (!r) fail("absent");
    if (r.version !== expected) fail("stale");
    if (cmd.kind === "revise") {
      const input = parseAnnouncementInput(cmd.input);
      if (!input || (cmd.text !== undefined && typeof cmd.text !== "string")) fail("invalid");
      return writeDraft(tx, s, r, input, cmd.text);
    }
    if ((cmd.kind !== "review" && cmd.kind !== "decide") || !validNote(cmd.note)) fail("invalid");
    const reviewing = cmd.kind === "review";
    if (reviewing ? cmd.choice !== "pass" && cmd.choice !== "changes" : cmd.choice !== "approve" && cmd.choice !== "reject") fail("invalid");
    if (reviewing ? r.phase !== "review" : r.phase !== "approval" || !passed(r, s)) fail("blocked");
    if (cmd.choice === "pass" && !isSupportedAnnouncement(r.input, r.text)) fail("blocked");
    const contract = reviewing ? "announcement-review" : "announcement-approve-export";
    const next: Phase = cmd.choice === "pass" ? "approval" : cmd.choice === "approve" ? "approved" : "changes";
    const version = r.version + 1;
    await dispatch(tx, s, r, contract, r.input, r.text, () => ({ choice: cmd.choice, note: cmd.note }), async () => {
      await tx.workflowEntry.create({
        data: {
          runId: id, version, artifactVersion: r.artifactVersion, contract, contractRevision: 1,
          actor: s.userId, purpose: reviewing ? "record-review" : purpose, choice: cmd.choice, note: cmd.note, basedOnVersion: reviewing ? r.artifactVersion : r.review!.version
        }
      });
      await tx.workflowInstance.update({ where: { id, version: expected }, data: { version, phase: next, ...(reviewing ? { reviewVersion: version, decisionVersion: null } : { decisionVersion: version }) } });
    });
    return { id, version, phase: next };
  });
}
export async function downloadAnnouncement(db: Database, s: Session, id: string, expected: number) {
  if (!Number.isSafeInteger(expected) || expected < 1) fail("invalid");
  return withSession(db, s, false, async tx => {
    const r = await fetchRun(tx, s, id);
    if (!r) fail("absent");
    if (r.version !== expected) fail("stale");
    if (r.phase !== "approved" || !passed(r, s) || r.decision?.choice !== "approve" || r.decision.actor !== s.userId
      || r.decision.basedOnVersion !== r.review!.version || r.decision.version !== r.version) fail("blocked");
    await dispatch(tx, s, r, "announcement-export-text", r.input, r.text, () => ({ text: r.text }), async () => { });
    return r.text;
  });
}
