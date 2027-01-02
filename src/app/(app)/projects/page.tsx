import { prisma } from "@/server/db";
import { readProjectDirectory } from "@/server/projects/api";
import { ProjectListPage, ProjectDirectory } from "@/fsd/pages/project-list";
import { loadProjectListPage } from "@/fsd/pages/project-list/index.server";
import { selectProject } from "@/fsd/features/select-project-for-use/index.server";
import { disconnectRepository, reconnectRepository } from "@/fsd/features/manage-project-connection/index.server";
import { AppHeader } from "@/fsd/widgets/app-header";
import { requireUser } from "@/server/auth/guard";
import { ServiceGuidanceSlot } from "../../_service-guidance";

export default async function Page({ searchParams }: PageProps<"/projects">) {
  const session = await requireUser();
  const { after } = await searchParams;
  const [model, directory] = await Promise.all([
    loadProjectListPage(session.userId), readProjectDirectory(prisma, session, Array.isArray(after) ? "" : after),
  ]);
  return (
    <>
      <AppHeader login={model.login} plan={model.plan} />
      <ProjectListPage
        directory={<ProjectDirectory page={directory} />}
        model={model}
        action={selectProject}
        disconnect={disconnectRepository}
        reconnect={reconnectRepository}
        serviceGuidance={<ServiceGuidanceSlot surface="projects" />}
      />
    </>
  );
}
