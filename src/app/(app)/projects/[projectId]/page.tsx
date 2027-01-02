import { notFound } from "next/navigation";
import { ProjectHomePage } from "@/fsd/pages/project-home";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderProjects, loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { readProjectSpace } from "@/server/projects/api";
import { listProjectAnnouncementRuns } from "@/server/pipeline/api";

export default async function Page({ params, searchParams }: PageProps<"/projects/[projectId]">) {
  const session = await requireUser();
  const [{ projectId }, { after }] = await Promise.all([params, searchParams]);
  const project = await readProjectSpace(prisma, session, projectId);
  if (!project) notFound();
  const [user, projects, results] = await Promise.all([
    loadHeaderUser(session.userId), loadHeaderProjects(session),
    listProjectAnnouncementRuns(prisma, session, projectId, Array.isArray(after) ? "" : after),
  ]);
  return <><AppHeader login={user.login} project={project} projects={projects} plan={user.plan} /><ProjectHomePage project={project} results={results} /></>;
}
