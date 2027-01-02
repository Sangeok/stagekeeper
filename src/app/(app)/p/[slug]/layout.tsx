import { AppHeader, ProjectTabs } from "@/fsd/widgets/app-header";
import { loadHeaderProjects, loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { ClientChoice, TurnBanner, TurnBannerTail, TurnBar } from "@/fsd/widgets/turn-banner";
import { loadTurn } from "@/fsd/widgets/turn-banner/index.server";
import { readProjectSpaceForRepository } from "@/server/projects/api";
import { requireProjectOwner, requireUser } from "@/server/auth/guard";
import { projectAccess } from "@/server/projects/api.server";
import { LockedProjectBanner } from "@/fsd/features/select-project-for-use/index.server";
import { DisconnectedProjectBanner } from "@/fsd/features/manage-project-connection/index.server";
import { saveRunnerPaused } from "@/fsd/features/pause-runner/index.server";
import { prisma } from "@/server/db";

export default async function ProjectLayout({ children, params }: LayoutProps<"/p/[slug]">) {
  const { slug } = await params;
  const { userId, projectId } = await requireProjectOwner(slug);

  const session = await requireUser();
  const [directoryProject, project, user, projects, { turn, inboxCount, inboxKeys, runner }, access] = await Promise.all([
    readProjectSpaceForRepository(prisma, session, projectId),
    prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { slug: true, name: true } }),
    loadHeaderUser(userId),
    loadHeaderProjects(session),
    loadTurn(projectId),
    projectAccess(projectId),
  ]);

  return (
    <div className="flex flex-1 flex-col">
      {access.available ? <TurnBar turn={turn} runner={runner} /> : null}
      <AppHeader login={user.login} project={directoryProject ?? project} projects={projects} plan={user.plan} />
      <ProjectTabs slug={slug} pendingCount={inboxCount} />
      <main className="mx-auto flex w-full max-w-app flex-1 flex-col gap-8 px-5 pt-9 pb-14">
        {!access.available && access.code === "disconnected" ? <DisconnectedProjectBanner userId={userId} projectId={projectId} />
          : !access.available ? <LockedProjectBanner userId={userId} projectId={projectId} reason={access.reason} /> : null}
        <ClientChoice slug={slug}>
          {access.available ? <TurnBanner turn={turn} slug={slug} inboxCount={inboxCount} inboxKeys={inboxKeys} runner={runner} pause={saveRunnerPaused.bind(null, slug)} plan={access.plan} /> : null}
          {children}
          {access.available ? <TurnBannerTail turn={turn} slug={slug} inboxCount={inboxCount} runner={runner} plan={access.plan} /> : null}
        </ClientChoice>
      </main>
    </div>
  );
}
