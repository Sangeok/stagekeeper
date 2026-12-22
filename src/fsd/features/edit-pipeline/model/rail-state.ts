import { TAIL_NODES, PROJECT_AGENTS, slotAgent, gateKind, gateId, validateDefinition, expand, recompose, refStep, refId } from "@harness/app-core/pipeline/pipeline.mjs";
import type { Definition, Definitions, Recompose } from "@harness/app-core/pipeline/pipeline.mjs";

export type { Definition } from "@harness/app-core/pipeline/pipeline.mjs";
export type PipelineSnapshot = {
  id: string; name: string; isDefault: boolean; definition: Definition;
  saved: { version: number; createdAt: Date } | null;
  runnable: { nodes: string[]; gates: string[]; format: string | null } | null;
};
export type CompositionContext = { pipelineId: string; definitions: Definitions; mustRun: readonly string[] };
export type LinkedRecipe = { pipelineId: string; revoked: boolean };
export type Step = { ok: true; definition: Definition } | { ok: false; reason: string };

export function isProjectSlot(id: string): boolean {
  const agent = slotAgent(id);
  return agent !== null && PROJECT_AGENTS.includes(agent);
}
export function normalizeSlots(definition: Definition): Definition {
  const normalize = (id: string): string => {
    const agent = slotAgent(id);
    if (agent === "work-discoverer") return id.replace(/^work-discoverer/, "discover-work");
    return agent !== null && PROJECT_AGENTS.includes(agent) && !id.includes("#") ? agent : id;
  };
  const mappedSlots = definition.modelPolicy && Object.fromEntries(Object.entries(definition.modelPolicy.slots).map(([id, value]) => [normalize(id), value]));
  return { ...definition, ...(mappedSlots && definition.modelPolicy ? { modelPolicy: { ...definition.modelPolicy, slots: mappedSlots } } : {}), steps: definition.steps.map(normalize), gates: definition.gates.map(id => gateId(normalize(gateKind(id) ?? id))) };
}
export function preview(definition: Definition, plan: string, context: CompositionContext): Recompose {
  const definitions = Object.assign(Object.create(null), context.definitions, { [context.pipelineId]: definition });
  return recompose(context.pipelineId, definitions, context.mustRun, plan);
}
export function check(definition: Definition, plan: string, context?: CompositionContext): Step {
  if (definition.modelPolicy) {
    const policy = definition.modelPolicy;
    const removed = Object.entries(policy.slots).filter(([step]) => !definition.steps.includes(step)).map(([, id]) => id);
    const slots = Object.fromEntries(definition.steps.map(step => [step, policy.slots[step] ?? crypto.randomUUID()]));
    const overrides = Object.fromEntries(Object.entries(policy.overrides).filter(([path]) => !removed.includes(path.split("/")[0])));
    definition = { ...definition, modelPolicy: { ...policy, slots, overrides } };
  }
  const valid = validateDefinition(definition, plan);
  if (!valid.ok) return valid;
  if (context) {
    const composed = preview(definition, plan, context);
    if (!composed.ok) return { ok: false, reason: composed.reason };
  }
  return { ok: true, definition };
}
export function hasUngatedRunnable(result: Recompose): boolean {
  return result.ok && Object.values(result.runnable).some(graph => graph !== null && graph.gates.length === 0);
}

export function addSlot(definition: Definition, agent: string, before: string | null, plan: string, context?: CompositionContext): Step {
  if (!PROJECT_AGENTS.includes(agent)) return { ok: false, reason: "unknown project agent" };
  const draft = normalizeSlots(definition);
  const reserved = new Set(draft.steps);
  if (context) for (const step of draft.steps) {
    const id = refId(step);
    if (id === null) continue;
    const expanded = expand(id, context.definitions);
    if (expanded.ok) for (const node of expanded.graph.nodes) reserved.add(node);
  }
  const base = agent === "work-discoverer" ? "discover-work" : agent;
  let id = base, index = 2;
  while (reserved.has(id)) id = `${base}#${index++}`;
  const destination = before === null ? null : normalizeSlots({ steps: [before], gates: [] }).steps[0];
  if (destination !== null && !draft.steps.includes(destination)) return { ok: false, reason: "unknown destination" };
  const steps = [...draft.steps];
  steps.splice(destination === null ? steps.length : steps.indexOf(destination), 0, id);
  return check({ ...draft, steps }, plan, context);
}
export function moveSlot(definition: Definition, id: string, before: string | null, plan: string, context?: CompositionContext): Step {
  if (!definition.steps.includes(id)) return { ok: false, reason: "unknown source" };
  if (before !== null && !definition.steps.includes(before)) return { ok: false, reason: "unknown destination" };
  if (!isProjectSlot(id) && id !== "assign-work") return { ok: false, reason: "only project slots can move" };
  if (id === before) return check(definition, plan, context);
  const steps = definition.steps.filter(step => step !== id);
  steps.splice(before === null ? steps.length : steps.indexOf(before), 0, id);
  return check({ ...definition, steps }, plan, context);
}
export function insertRef(definition: Definition, pipelineId: string, before: string | null, plan: string, context?: CompositionContext): Step {
  if (before !== null && !definition.steps.includes(before)) return { ok: false, reason: "unknown destination" };
  const steps = [...definition.steps];
  steps.splice(before === null ? steps.length : steps.indexOf(before), 0, refStep(pipelineId));
  return check({ ...definition, steps }, plan, context);
}
export function referencePickerChoice({ definition, before, plan, context, referenceId, bindings, automaticTargetName }: {
  definition: Definition; before: string | null; plan: string; context: CompositionContext; referenceId: string;
  bindings: ReadonlyMap<string, boolean>; automaticTargetName?: string;
}): Step {
  const step = insertRef(definition, referenceId, before, plan, context);
  if (!step.ok || bindings.size === 0) return step;

  const pending = [referenceId];
  const visited = new Set<string>();
  let hasLink = false;
  while (pending.length) {
    const id = pending.pop()!;
    if (!visited.has(id)) {
      visited.add(id);
      if (bindings.get(id) === true) return { ok: false, reason: "A shared recipe revision or project binding is no longer available." };
      if (bindings.has(id)) hasLink = true;
      for (const child of context.definitions[id]?.steps ?? []) {
        const target = refId(child);
        if (target !== null) pending.push(target);
      }
    }
  }

  if (hasLink && automaticTargetName !== undefined) {
    return { ok: false, reason: "Run rules or the default select " + automaticTargetName
      + " automatically. Add the linked recipe to a compatible manual pipeline and choose Run there." };
  }
  return step;
}
export const insertGate = (definition: Definition, id: string, plan: string, context?: CompositionContext): Step => check({ ...definition, gates: [...definition.gates, id] }, plan, context);
export const removeGate = (definition: Definition, id: string, plan: string, context?: CompositionContext): Step => check({ ...definition, gates: definition.gates.filter(gate => gate !== id) }, plan, context);
export const removeNode = (definition: Definition, kind: string, plan: string, context?: CompositionContext): Step =>
  check({ ...definition, steps: definition.steps.filter(step => step !== kind), gates: definition.gates.filter(gate => gate !== gateId(kind)) }, plan, context);
export function addNode(definition: Definition, kind: string, plan: string, context?: CompositionContext, before?: string | null): Step {
  if (before != null && !definition.steps.includes(before)) return { ok: false, reason: "unknown destination" };
  const steps = [...definition.steps];
  const anchor = kind === "verify" ? "implement" : kind === "impl-verify" ? (steps.includes("qa") ? "qa" : "accept") : kind === "qa" ? "accept" : null;
  const at = before !== undefined ? before === null ? -1 : steps.indexOf(before) : anchor === null ? -1 : steps.indexOf(anchor);
  steps.splice(at < 0 ? steps.length : at, 0, kind);
  return check({ ...definition, steps }, plan, context);
}
export const swapTail = (definition: Definition, plan: string, context?: CompositionContext): Step => {
  const isTail = (kind: string): boolean => TAIL_NODES.includes(kind);
  return check({ ...definition, steps: [...definition.steps.filter(kind => !isTail(kind)), ...definition.steps.filter(isTail).reverse()] }, plan, context);
};
