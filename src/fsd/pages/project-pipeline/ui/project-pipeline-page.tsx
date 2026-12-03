import { PipelineList, type PipelineSnapshot, type PipelineSettingsActions, type SavePipelineAction, type PipelineRunActions, type ProjectModelSettings, type SaveModels } from "@/fsd/features/edit-pipeline";

type Props = {
  projectId: string; pipelines: PipelineSnapshot[]; rules: Record<string, string>;
  now: Date; plan: string; roster: string[]; editable: boolean; unavailableReason?: string;
  modelSettings?: ProjectModelSettings; saveModels?: SaveModels;
  save: SavePipelineAction; actions: PipelineSettingsActions;
  runActions?: PipelineRunActions; canRun?: boolean; targetKey?: string;
};
export function ProjectPipelinePage(props: Props) {
  return <>
    <h1 className="text-2xl font-semibold tracking-tight">Pipeline</h1>
    <PipelineList key={props.projectId} {...props} />
  </>;
}
