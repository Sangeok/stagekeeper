import { notFound } from "next/navigation";
import { AnnouncementDetailPage } from "@/fsd/pages/release-announcements";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { getProjectAnnouncementRun } from "@/server/pipeline/api";

export default async function Page({ params }: PageProps<"/projects/[projectId]/announcements/[runId]">) {
  const session = await requireUser();
  const { projectId, runId } = await params;
  const run = await getProjectAnnouncementRun(prisma, session, projectId, runId);
  if (!run) notFound();
  return <AnnouncementDetailPage run={run} projectId={projectId} exportApproved={run.exportApproved} />;
}
