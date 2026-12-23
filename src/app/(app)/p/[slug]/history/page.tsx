import { ProjectHistoryPage, ModelHistory } from "@/fsd/pages/project-history";
import { loadProjectHistory, loadModelHistory, retryModel } from "@/fsd/pages/project-history/index.server";
import { requireProjectOwner } from "@/server/auth/guard";
import { projectAccess } from "@/server/projects/api.server";

export default async function Page({ params, searchParams }: PageProps<"/p/[slug]/history">) {
  const { slug } = await params;
  const { projectId } = await requireProjectOwner(slug);
  const query = await searchParams;
  if (query.mode === "models") {
    const [models, access] = await Promise.all([loadModelHistory(projectId, typeof query.before === "string" ? query.before : undefined), projectAccess(projectId)]);
    return <ModelHistory slug={slug} page={models} retry={retryModel.bind(null, slug)} canWrite={access.available} />;
  }
  const props = await loadProjectHistory({ slug, projectId, searchParams: query, now: new Date() });
  return <ProjectHistoryPage {...props} />;
}
