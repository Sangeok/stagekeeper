import { notFound } from "next/navigation";
import { AnnouncementDetailPage } from "@/fsd/pages/release-announcements";
import { changeDraft } from "@/fsd/pages/release-announcements/index.server";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { getAnnouncementRun } from "@/server/pipeline/api";

export default async function Page({ params }: PageProps<"/workflows/announcements/[runId]">) {
  const session = await requireUser();
  const { runId } = await params;
  const run = await getAnnouncementRun(prisma, session, runId);
  if (!run) notFound();
  return <AnnouncementDetailPage run={run} revise={changeDraft.bind(null, run.id, run.version, "revise")}
    review={changeDraft.bind(null, run.id, run.version, "review")} decide={changeDraft.bind(null, run.id, run.version, "decide")} />;
}
