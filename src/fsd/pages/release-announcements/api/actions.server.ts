"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { advanceAnnouncementRun, AnnouncementRefusal, createAnnouncementRun } from "@/server/pipeline/api";
import { announcementListPath, announcementPath } from "@/fsd/shared/routes/announcements";

function inputs(form: FormData) {
  const list = (key: string) => form.getAll(key);
  const statements = list("statement"), sources = list("source"), approvals = list("approval"), releases = list("release");
  const read = (entry: FormDataEntryValue | null | undefined) => typeof entry === "string" ? entry : "";
  const changes = statements.map((entry, index) => {
    const release = releases[index];
    if (release !== "preview") throw new RangeError();
    return { statement: read(entry), source: read(sources[index]), approval: read(approvals[index]), release } as const;
  });
  if (![sources, approvals, releases].every(items => items.length === changes.length)) throw new RangeError();
  return { changes, audience: read(form.get("audience")), brandRevision: read(form.get("brandRevision")), brandGuidance: read(form.get("brandGuidance")) };
}

function errorMessage(error: unknown): string {
  if (error instanceof RangeError) return "Only preview announcements are supported. Reload the form and enter each approved change.";
  if (!(error instanceof AnnouncementRefusal)) throw error;
  switch (error.code) {
    case "absent": return "This announcement isn't available to this account.";
    case "unavailable": return "This workflow is unavailable. Open Projects to check your access.";
    case "invalid": return "Check the inputs and notes. Each change needs a source and approval evidence.";
    case "stale": return "This announcement changed. Reload the latest revision before trying again.";
    case "blocked": return "This revision can't advance. Check the draft against its approved changes and release evidence, or send it back for changes.";
  }
  return "This action couldn't be completed. Reopen the announcement to check its current revision.";
}

export async function createDraft(requestId: string, _previous: string | null, form: FormData) {
  const session = await requireUser();
  let id: string;
  try {
    const run = await createAnnouncementRun(prisma, session, inputs(form), requestId);
    id = run.id;
  } catch (error) {
    return errorMessage(error);
  }
  revalidatePath(announcementListPath);
  redirect(announcementPath(id));
}

type Operation = "revise" | "review" | "decide";
export async function changeDraft(id: string, version: number, operation: Operation, _previous: string | null, form: FormData) {
  const session = await requireUser();
  try {
    const choice = form.get("choice");
    const note = form.get("note");
    let command: Parameters<typeof advanceAnnouncementRun>[4];
    if (operation === "revise" && (choice === "save" || choice === "rebuild")) {
      const text = form.get("text");
      if (choice === "save" && typeof text !== "string") return "Enter the draft text to keep.";
      command = choice === "save" && typeof text === "string" ? { kind: "revise", input: inputs(form), text } : { kind: "revise", input: inputs(form) };
    } else if (operation === "review" && (choice === "pass" || choice === "changes") && typeof note === "string") {
      command = { kind: "review", choice, note };
    } else if (operation === "decide" && (choice === "approve" || choice === "reject") && typeof note === "string") {
      command = { kind: "decide", choice, note };
    } else return "Choose an action and add a note.";
    await advanceAnnouncementRun(prisma, session, id, version, command);
  } catch (error) {
    return errorMessage(error);
  }
  revalidatePath(announcementListPath);
  revalidatePath(announcementPath(id));
  redirect(announcementPath(id));
}
