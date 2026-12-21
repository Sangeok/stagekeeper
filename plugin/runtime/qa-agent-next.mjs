import { isDeepStrictEqual } from "node:util";
import { McpInputError } from "./mcp-client.mjs";

export function isQaReportRecovery(input, dispatch, operations) {
  return operations.qaReportRecovery === true && !operations.authorizeTool && !operations.modelAttempt
    && input.client === "codex" && input.modelProof === undefined && input.modelWrites === undefined && input.modelCaller === undefined
    && dispatch.agent === "qa-verifier" && dispatch.ownerClient === undefined && dispatch.roleClient === undefined
    && dispatch.modelTarget === undefined && dispatch.execution === undefined && dispatch.entry?.slotId === "qa"
    && dispatch.commitHandoff?.path === `docs/agents/qa-verifier/${dispatch.key}.md`
    && typeof dispatch.agentRunId === "string" && dispatch.agentRunId.length > 0;
}

export const qaAgentNextRead = "First call agent_next with exactly {} to read the current report step. The helper supplies the binding and installation.";
export const qaAgentNextClose = 'After report_submit succeeds, call agent_next with outcome "ok" and the exact receipt returned by the read. You may include a short note. No other fields are needed.';

export function qaAgentNextTool(tool, noteLimit) {
  const receipt = { type: "object", additionalProperties: false, required: ["runId", "revision", "stepId"],
    properties: { runId: { type: "string", minLength: 1 }, revision: { type: "integer", minimum: 0 }, stepId: { type: "string", minLength: 1 } } };
  const properties = {
    outcome: { type: "string", enum: ["ok"], description: "Set only after report_submit succeeds, and include the current receipt." },
    receipt: { ...receipt, description: "Required with outcome. Copy it unchanged from the current read; omit it when reading." },
    note: { type: "string", maxLength: noteLimit, description: `Optional on closure only, with a limit of ${noteLimit} characters.` },
  };
  return { ...tool, description: `${qaAgentNextRead} ${qaAgentNextClose} A note is limited to ${noteLimit} characters.`,
    inputSchema: { type: "object", properties, additionalProperties: false,
      dependentRequired: { outcome: ["receipt"], receipt: ["outcome"], note: ["outcome", "receipt"] } } };
}

const legacyFields = new Map([
  ["project", "Role project mismatch"], ["agent", "Role agent mismatch"], ["client", "Role client mismatch"],
  ["key", "Role key mismatch"], ["entry", "Pipeline entry mismatch"], ["agentRunId", "Agent run mismatch"],
]);
const finishFields = ["outcome", "receipt", "stepId", "note"];

export function qaAgentNextArguments(args, input, dispatch, stepResponse, noteLimit) {
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(field => (
    field !== "installation" && !legacyFields.has(field) && !finishFields.includes(field)
  ))) throw new McpInputError();
  const bound = { project: dispatch.project, agent: dispatch.agent, key: dispatch.agentKey, entry: dispatch.entry,
    agentRunId: dispatch.agentRunId, client: "codex" };
  for (const [field, reason] of legacyFields) {
    if (!Object.hasOwn(args, field) || (args[field] === null && ["entry", "agentRunId"].includes(field))) continue;
    if (!isDeepStrictEqual(args[field], bound[field])) throw new Error(reason);
  }
  if (Object.hasOwn(args, "installation") && (!input.installation || !isDeepStrictEqual(args.installation, input.installation))) throw new Error("Role installation mismatch");
  if (!Object.hasOwn(args, "outcome")) {
    if (["receipt", "stepId", "note"].some(field => Object.hasOwn(args, field))) throw new McpInputError();
    return bound;
  }
  if (args.outcome !== "ok") throw new McpInputError();
  const receipt = stepResponse?.receipt;
  if (!receipt || !isDeepStrictEqual(args.receipt, receipt) || (Object.hasOwn(args, "stepId") && args.stepId !== receipt.stepId)) throw new McpInputError("receipt");
  if (Object.hasOwn(args, "note") && (typeof args.note !== "string" || args.note.length > noteLimit)) throw new McpInputError("note", noteLimit);
  return { ...bound, outcome: "ok", receipt, stepId: receipt.stepId, ...(Object.hasOwn(args, "note") && { note: args.note }) };
}
