import type { ComponentProps, ReactNode } from "react";
import { PipelineList } from "@/fsd/features/edit-pipeline";

type Props = ComponentProps<typeof PipelineList> & { sharedLibrary?: ReactNode };
export function ProjectPipelinePage({ sharedLibrary, ...props }: Props) {
  return <>
    <h1 className="text-heading">Pipeline</h1>
    {sharedLibrary}
    <PipelineList key={props.projectId} {...props} />
  </>;
}
