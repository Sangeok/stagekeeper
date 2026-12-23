import { gateId } from "@harness/app-core/pipeline/pipeline.mjs";
import { gateLabel, nodeLabel } from "@/fsd/entities/pipeline";
import { cn } from "@/fsd/shared/lib/class-name";
import { Chip } from "@/fsd/shared/ui/chip";

type Props = {
  name: string;
  isReference: boolean;
  nodes: readonly string[];
  gates: readonly string[];
  error: string | null;
  conflictingNodes: ReadonlySet<string>;
  conflictDescriptionId?: string;
  register: (element: HTMLDivElement | null) => void;
};

export function ExpandedStep({ name, isReference, nodes, gates, error, conflictingNodes, conflictDescriptionId, register }: Props) {
  return <li><div ref={register} className={cn("flex flex-col gap-2 rounded-lg border border-edge p-3", conflictDescriptionId && "border-risk bg-risk-soft")}
    role="group" aria-label={name} aria-describedby={conflictDescriptionId}>
    {isReference ? <span className="text-xs text-quiet">{name}</span> : null}
    {nodes.map(node => {
      const isConflicting = conflictingNodes.has(node);
      return <div key={node} className={cn("flex flex-wrap items-center gap-2 text-sm", isConflicting && "text-risk")}>
        {gates.includes(gateId(node)) ? <Chip tone="mine">{gateLabel(gateId(node))}</Chip> : null}
        <span>{nodeLabel(node)}</span>
        {isConflicting ? <span className="text-xs">Already used</span> : null}
      </div>;
    })}
    {error !== null ? <span className="text-xs text-risk">{error}</span> : null}
  </div></li>;
}
