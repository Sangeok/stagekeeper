import type { ModelTarget } from "../../shared/execution/model-selection.mjs";

export type ModelPolicy = {
  version: 1;
  workflow: ModelTarget | null;
  slots: Record<string, string>;
  overrides: Record<string, ModelTarget>;
};
export type ResolvedSlot = { path: string; target: ModelTarget | null };
export type PipelineModelRouting = { workflow: ModelTarget | null; roles: Record<string, ResolvedSlot> };
export function legacySlotId(pipeline: string, slot: string): string;
export function validModelPolicy(policy: unknown, steps: readonly string[], pipeline: string): policy is ModelPolicy;
export function slotPath(definition: { modelPolicy?: ModelPolicy }, pipeline: string, step: string): string;
export function routingIdentity(value: unknown): string;
