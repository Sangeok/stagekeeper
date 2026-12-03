export const MODEL_ROUTING_PROTOCOL = "role-models-v1";

export function isModelId(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(value);
}

export function isModelTarget(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === 2
    && (value.client === "claude" || value.client === "codex")
    && (value.model === null || isModelId(value.model));
}

export function resolveModelTarget(startClient, defaults, workflow, override) {
  if (startClient !== "claude" && startClient !== "codex") throw new Error("A starting client is required");
  const selection = override ?? workflow;
  if (selection != null && !isModelTarget(selection)) throw new Error("Invalid model selection");
  const client = selection?.client ?? startClient;
  const model = selection?.model ?? defaults?.[client] ?? null;
  if (model !== null && !isModelId(model)) throw new Error("Invalid client default model");
  return { client, model };
}
