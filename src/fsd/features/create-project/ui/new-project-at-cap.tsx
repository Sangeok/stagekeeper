import type { ReactElement } from "react";
import { FREE_SLOT_NOTE, RepositoryCapNote, type ConnectionSummary } from "@/fsd/entities/account-plan";
import { Button } from "@/fsd/shared/ui/button";
import { Field, Input } from "@/fsd/shared/ui/field";

export function NewProjectAtCap({ summary }: { summary: ConnectionSummary }): ReactElement {
  return <div className="flex flex-col gap-4">
    <div className="flex flex-col gap-1">
      <p>{summary.line}</p>
      {summary.over ? <p className="text-sm text-quiet">{FREE_SLOT_NOTE}</p> : <RepositoryCapNote />}
    </div>
    <Field label="Repository URL">
      <Input type="text" disabled placeholder="https://github.com/owner/repo" />
    </Field>
    <div>
      <Button disabled>Create project</Button>
    </div>
    <p className="text-xs text-quiet">Stagekeeper doesn&apos;t read the repository. It only uses the name and the default branch.</p>
  </div>;
}
