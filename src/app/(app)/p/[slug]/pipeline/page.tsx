import { allowsPipelineEdit } from "@harness/app-core/pipeline/pipeline.mjs";
import { loadPipelineEditorAction, importSharedRecipeAction, previewSharedRecipeAction, previewSharedRecipeUpgradeAction, revokeSharedRecipeBindingAction, upgradeSharedRecipeAction, saveProjectModelsAction, savePipeline, archivePipelineAction, renamePipelineAction, setDefaultPipelineAction, setPipelineRuleAction, prepareRunAction, startRunAction, startProjectRunAction, stopProjectRunAction, approveProjectGateAction } from "@/fsd/features/edit-pipeline/index.server";
import { SharedRecipeLibrary } from "@/fsd/features/edit-pipeline";
import { ProjectPipelinePage } from "@/fsd/pages/project-pipeline";
import { requireProjectOwner } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { projectAccess } from "@/server/projects/api.server";
import { loadProjectRoster } from "@/server/projects/api";
import { loadPipelineCatalog, sharedRecipeCatalog, modelRoutingEnabled, readProjectModelSettings } from "@/server/pipeline/api";

export default async function Page({ params, searchParams }: PageProps<"/p/[slug]/pipeline">) {
  const { slug } = await params;
  const { work } = await searchParams;
  const { projectId, userId } = await requireProjectOwner(slug);

  const [view, access, roster, modelSettings, library] = await Promise.all([
    loadPipelineCatalog(prisma, projectId),
    projectAccess(projectId),
    loadProjectRoster(prisma, projectId),
    modelRoutingEnabled() ? readProjectModelSettings(prisma, projectId, userId) : undefined,
    sharedRecipeCatalog(prisma, { projectId, userId }),
  ]);

  return (
    <ProjectPipelinePage
      projectId={projectId}
      sharedLibrary={library.ok ? <SharedRecipeLibrary recipes={library.item.recipes} bindings={library.item.bindings} discovery={library.item.discovery}
        actions={{ preview: previewSharedRecipeAction.bind(null, slug), import: importSharedRecipeAction.bind(null, slug),
          previewUpgrade: previewSharedRecipeUpgradeAction.bind(null, slug), upgrade: upgradeSharedRecipeAction.bind(null, slug), revoke: revokeSharedRecipeBindingAction.bind(null, slug) }} /> : undefined}
      modelSettings={modelSettings}
      saveModels={saveProjectModelsAction.bind(null, slug)}
      catalog={view.pipelines}
      loadEditor={loadPipelineEditorAction.bind(null, slug)}
      linkedRecipes={library.ok ? library.item.bindings.map(({ pipelineId, revokedAt }) => ({ pipelineId, revoked: revokedAt !== null })) : []}
      rules={view.rules}
      actions={{ archive: archivePipelineAction.bind(null, slug), rename: renamePipelineAction.bind(null, slug), setDefault: setDefaultPipelineAction.bind(null, slug), setRule: setPipelineRuleAction.bind(null, slug) }}
      now={new Date()}
      plan={access.plan}
      roster={roster}
      editable={access.available && allowsPipelineEdit(access.plan)}
      unavailableReason={access.available ? undefined : access.reason}
      save={savePipeline.bind(null, slug)}
      canRun={access.available}
      targetKey={typeof work === "string" && work.length <= 100 ? work : undefined}
      runActions={{ prepare: prepareRunAction.bind(null, slug), start: startRunAction.bind(null, slug), startProject: startProjectRunAction.bind(null, slug), stopProject: stopProjectRunAction.bind(null, slug), approveProjectGate: approveProjectGateAction.bind(null, slug) }}
    />
  );
}
