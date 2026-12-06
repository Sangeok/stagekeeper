import { PROJECT_AGENTS, gateKind, isGateId, sequence, slotAgent } from "@harness/app-core/pipeline/pipeline.mjs";
import type { StepRailStep } from "@/fsd/shared/ui/step-rail";
import { gateActionLabel } from "./gate-copy";
import { nodeLabel } from "./labels";

export type RailGraph = { readonly nodes: readonly string[]; readonly gates: readonly string[] };

export type ItemRunState = "running" | "held" | "completed" | "closed";

function isProjectWork(node: string): boolean {
  const agent = slotAgent(node);
  return node === "propose" || (agent !== null && PROJECT_AGENTS.includes(agent));
}

function itemSpan(graph: RailGraph): string[] {
  const assign = graph.nodes.indexOf("assign-work");
  const start = assign >= 0 ? assign + 1 : graph.nodes.findIndex(node => !isProjectWork(node));
  const nodes = start < 0 ? [] : graph.nodes.slice(start);
  return sequence({ nodes, gates: graph.gates.filter(gate => nodes.includes(gateKind(gate) ?? "")) });
}

export function itemRailSteps(graph: RailGraph, cursor: string | null, run: ItemRunState): StepRailStep[] {
  const ids = itemSpan(graph);
  const at = run === "completed" ? ids.length : cursor === null ? -1 : ids.indexOf(cursor);
  const here = run === "running" ? "current" : "stopped";
  return ids.map((id, index) => ({
    key: id,
    label: isGateId(id) ? gateActionLabel(id) : nodeLabel(id),
    ...(isGateId(id) ? { you: true } : {}),
    state: at < 0 ? "upcoming" : index < at ? "done" : index === at ? here : "upcoming",
  }));
}
