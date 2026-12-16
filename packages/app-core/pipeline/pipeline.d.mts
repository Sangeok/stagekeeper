import type { ModelPolicy, PipelineModelRouting } from "./model-policy.mjs";
export type Graph = { nodes: string[]; gates: string[]; selectionPolicy?: string; modelRouting?: PipelineModelRouting };

export type GraphInput = { readonly nodes: readonly string[]; readonly gates: readonly string[]; readonly selectionPolicy?: string | null; readonly modelRouting?: unknown };

export const DEFAULT_SELECTION_POLICY: string;

export function workPrefix(graph: GraphInput): Graph;

export function itemGraph(graph: GraphInput): Graph;

export type Boundary = { from: string; to: string };

export type GraphValidation = { ok: true } | { ok: false; reason: string };

export type NodeFacts = {
  status: string;
  validation: string | null;
  accepted: boolean;
  closedAgents: readonly string[];
  format?: string | null;
  slotComplete?: boolean;
  implementationComplete?: boolean;
  qaComplete?: boolean;
  implVerifyComplete?: boolean;
};

export type AdvanceFacts = NodeFacts & { approvedGates: readonly string[] };

export type Advance = { cursor: string | null; entered: string[]; transitions: Boundary[] };

export const NODE_KINDS: string[];

export const REQUIRED_NODES: string[];

export const TAIL_NODES: string[];

export const NODE_AGENT: Readonly<Record<string, string>>;

export const SLOT_FORMAT: "slots-v1";

export const PROJECT_AGENTS: string[];

export const AUTO_SCOUT_DISABLED_REASON: string;

export function slotAgent(slot: unknown): string | null;

export function dispatcherFor(node: string | null, itemAgent: string): string | null;

export function isItemNode(node: string | null): boolean;

export function isDevelopmentStep(step: unknown): boolean;

export const UNSUPPORTED_DEVELOPMENT_STEP: string;

export function developmentCursorIssue(node: string, steps?: readonly string[]): string | null;

export function developmentRunIssue(run: { readonly node: string; readonly entryId: string | null;
  readonly version: { readonly format: string | null; readonly nodes: readonly string[] } }): string | null;

export const GATE_PREFIX: "before-";

export function gateId(kind: string): string;

export function isGateId(id: unknown): id is string;

export function gateKind(id: unknown): string | null;

export const BOUNDARY: Readonly<Record<string, Boundary | undefined>>;

export function boundaryOf(id: string): Boundary | null;

export const DEFAULT_GATES: string[];

export function nodeAllowed(plan: string, kind: string): boolean;

export const OPT_IN_NODES: string[];

export function defaultGraph(plan: string): Graph;

export function allowsPipelineEdit(plan: string): boolean;

export function validateGraph(graph: unknown, plan: string): GraphValidation;

export function sequence(graph: GraphInput): string[];

export function nextAfter(graph: GraphInput, id: string): string | null;

export function cursorForStatus(graph: GraphInput, status: string): string | null;

export function nodeDone(kind: string, facts: NodeFacts): boolean;

export function advance(graph: GraphInput, cursor: string | null, facts: AdvanceFacts): Advance;

export type Definition = { steps: string[]; gates: string[]; selectionPolicy?: string; modelPolicy?: ModelPolicy };

export type DefinitionInput = { readonly steps: readonly string[]; readonly gates: readonly string[]; readonly selectionPolicy?: string; readonly modelPolicy?: ModelPolicy };

export type Definitions = Readonly<Record<string, DefinitionInput>>;

export type Expansion = { ok: true; graph: Graph } | { ok: false; pipelineId: string; reason: string };

export type Recompose = { ok: true; runnable: Record<string, Graph | null> } | { ok: false; pipelineId: string; reason: string };

export const STEP_KINDS: string[];

export const PROPOSE_SETTING_REASON: string;

export const AUTO_PROPOSE_DISABLED_REASON: string;

export const PIPELINE_EDIT_PLAN_GATE: string;

export const REF_PREFIX: "pipeline:";

export function isRef(step: unknown): step is string;

export function refId(step: unknown): string | null;

export function refStep(pipelineId: string): string;

export function validateDefinition(definition: unknown, plan: string): GraphValidation;

export function expand(pipelineId: string, definitions: Definitions, path?: readonly string[]): Expansion;

export function composedReason(graph: GraphInput): string | null;

export function usersOf(pipelineId: string, definitions: Definitions): string[];

export function recompose(changedId: string, definitions: Definitions, mustRun: readonly string[], plan: string): Recompose;

export function routePipeline(type: string | null, rules: Readonly<Record<string, string>>, defaultPipelineId: string): string;
