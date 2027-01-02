import { announcementDownload } from "@/app/_announcement-download";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { downloadProjectAnnouncement } from "@/server/pipeline/api";

export async function GET(request: Request, context: RouteContext<"/projects/[projectId]/announcements/[runId]/download">) {
  const session = await requireUser();
  const { projectId, runId } = await context.params;
  return announcementDownload(request, version => downloadProjectAnnouncement(prisma, session, projectId, runId, version));
}
