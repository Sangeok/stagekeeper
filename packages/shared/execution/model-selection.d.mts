export type ExecutionClient = "claude" | "codex";
export type ModelTarget = { client: ExecutionClient; model: string | null };
export type ModelDefaults = { claude: string | null; codex: string | null };
export const MODEL_ROUTING_PROTOCOL: "role-models-v1";
export function isModelId(value: unknown): value is string;
export function isModelTarget(value: unknown): value is ModelTarget;
export function resolveModelTarget(startClient: ExecutionClient, defaults: ModelDefaults | null,
  workflow?: ModelTarget | null, override?: ModelTarget | null): ModelTarget;
