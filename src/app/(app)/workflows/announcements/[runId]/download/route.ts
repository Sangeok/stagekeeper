import { announcementDownload } from "@/app/_announcement-download";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { downloadAnnouncement } from "@/server/pipeline/api";

export async function GET(request: Request, context: RouteContext<"/workflows/announcements/[runId]/download">) {
  const session = await requireUser();
  const { runId } = await context.params;
  return announcementDownload(request, version => downloadAnnouncement(prisma, session, runId, version));
}
