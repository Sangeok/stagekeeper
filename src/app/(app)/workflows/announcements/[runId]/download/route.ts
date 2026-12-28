import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { AnnouncementRefusal, downloadAnnouncement } from "@/server/pipeline/api";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "text/plain; charset=utf-8" };

export async function GET(request: Request, context: RouteContext<"/workflows/announcements/[runId]/download">) {
  const session = await requireUser();
  const { runId } = await context.params;
  const versions = new URL(request.url).searchParams.getAll("version");
  const version = Number(versions[0]);
  if (versions.length !== 1 || !/^[1-9]\d*$/.test(versions[0]) || !Number.isSafeInteger(version)) {
    return new Response("Select an approved revision to download.", { status: 400, headers });
  }
  try {
    const text = await downloadAnnouncement(prisma, session, runId, version);
    return new Response(text, { headers: { ...headers, "Content-Disposition": `attachment; filename="release-announcement-v${version}.txt"` } });
  } catch (error) {
    if (!(error instanceof AnnouncementRefusal)) throw error;
    const missing = error.code === "absent" || error.code === "unavailable";
    return new Response(missing ? "Announcement unavailable." : "Reopen the announcement and check the current revision and approval.", { status: missing ? 404 : 409, headers });
  }
}
