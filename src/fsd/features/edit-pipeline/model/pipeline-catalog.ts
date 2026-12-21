import { expand } from "@harness/app-core/pipeline/pipeline.mjs";
import { nodeLabel } from "@/fsd/entities/pipeline";
import type { PipelineSnapshot } from "./rail-state";

export type PipelineCatalogEntry = { id: string; name: string; steps: string[]; summary: string };

export type PipelineCatalogSummary = { id: string; name: string; isDefault: boolean; nodes: string[] | null; runnable: boolean };

export function summaryEntries(entries: readonly Pick<PipelineCatalogSummary, "id" | "name" | "nodes">[]): PipelineCatalogEntry[] {
  return entries.map(({ id, name, nodes }) => {
    const steps = nodes?.map(nodeLabel) ?? [];
    const summary = nodes === null ? "Steps unavailable" : steps.slice(0, 4).join(" → ") + (steps.length > 4 ? ` · +${steps.length - 4} more` : "");
    return { id, name, steps, summary: summary || "No steps yet" };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function catalogEntries(pipelines: PipelineSnapshot[]): PipelineCatalogEntry[] {
  const definitions = Object.fromEntries(pipelines.map(pipeline => [pipeline.id, pipeline.definition]));
  return summaryEntries(pipelines.map(pipeline => {
    const expanded = expand(pipeline.id, definitions);
    return { id: pipeline.id, name: pipeline.name, nodes: expanded.ok ? expanded.graph.nodes : null };
  }));
}

export function filterPipelines(entries: PipelineCatalogEntry[], query: string): PipelineCatalogEntry[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter(entry => {
    const text = `${entry.name} ${entry.steps.join(" ")}`.toLocaleLowerCase();
    return words.every(word => text.includes(word));
  });
}
