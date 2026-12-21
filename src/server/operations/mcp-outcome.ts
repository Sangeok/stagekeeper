import { AsyncLocalStorage } from "node:async_hooks";

export type McpOutcome = "ok" | "tool_limited" | "tool_rejected";
const outcomePriority: Record<McpOutcome, number> = { ok: 1, tool_limited: 2, tool_rejected: 3 };

export type McpObservation = { outcome?: McpOutcome };
export const mcpObservation = new AsyncLocalStorage<McpObservation>();

export function markMcpOutcome(outcome: McpOutcome): void {
  const observation = mcpObservation.getStore();
  if (observation && (!observation.outcome || outcomePriority[outcome] > outcomePriority[observation.outcome]))
    observation.outcome = outcome;
}
