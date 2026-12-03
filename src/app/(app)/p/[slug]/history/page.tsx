import { ProjectHistoryPage, ModelHistory } from "@/fsd/pages/project-history";
import { loadProjectHistory, loadModelHistory, retryModel } from "@/fsd/pages/project-history/index.server";
import { requireProjectOwner } from "@/server/auth/guard";

export default async function Page({ params, searchParams }: PageProps<"/p/[slug]/history">) {
  const { slug } = await params;
  const { projectId } = await requireProjectOwner(slug);
  const query = await searchParams;
  if (query.mode === "models") {
    const models = await loadModelHistory(projectId, typeof query.before === "string" ? query.before : undefined);
    return <ModelHistory slug={slug} page={models} retry={retryModel.bind(null, slug)} />;
  }
  const props = await loadProjectHistory({ slug, projectId, searchParams: query, now: new Date() });
  return <ProjectHistoryPage {...props} />;
}
