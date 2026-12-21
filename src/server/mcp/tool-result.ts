import { markMcpOutcome } from "@/server/operations/api";
import { failureBody, type ServerFailure } from "@/server/result";

function textContent(value: unknown) {
  return [{ type: "text" as const, text: JSON.stringify(value) }];
}

export function toolText(value: unknown) {
  const content = textContent(value);
  markMcpOutcome("ok");
  return { content };
}

export function toolFailure(failure: string | ServerFailure) {
  const body = typeof failure === "string" ? { error: failure } : failureBody(failure);
  const content = textContent(body);
  const limited = typeof failure !== "string" && (failure.code === "RATE_LIMITED" || failure.code === "USAGE_LIMIT_REACHED");
  markMcpOutcome(limited ? "tool_limited" : "tool_rejected");
  return { content, isError: true };
}
