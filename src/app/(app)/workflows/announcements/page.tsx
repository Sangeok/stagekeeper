import { randomUUID } from "node:crypto";
import { AnnouncementListPage } from "@/fsd/pages/release-announcements";
import { createDraft } from "@/fsd/pages/release-announcements/index.server";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { listAnnouncementRuns } from "@/server/pipeline/api";

export default async function Page() {
  const session = await requireUser();
  const runs = await listAnnouncementRuns(prisma, session);
  return <AnnouncementListPage runs={runs} create={createDraft.bind(null, randomUUID())} />;
}
