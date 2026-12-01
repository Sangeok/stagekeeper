import { isModelId } from "../lib/execution/model-selection.mjs";
import { roleToolDiagnostic } from "./role-tool-diagnostics.mjs";

const event = "managed-step-diagnostic";
export const diagnosticIdentifier = value => typeof value === "string" && /^[\w.#:/-]{1,160}$/.test(value) && !/(?:h[suoa]_|sk-|gh[pousr]_|github_pat_)/i.test(value) ? value : null;

function fields(target, actor, selection) {
  return { event, runId: diagnosticIdentifier(target?.entry?.runId), slot: diagnosticIdentifier(target?.entry?.slotId), actor: diagnosticIdentifier(actor), client: selection?.client ?? null,
    requestedModel: diagnosticIdentifier(selection?.model), observedModel: null };
}

export function writeManagedDiagnostic(row) {
  if (row.event === event) process.stderr.write(JSON.stringify(row) + "\n");
}

export function managedWait(next) {
  const target = next?.modelTarget;
  const state = target?.wait?.state;
  const reason = next?.on === "gate" ? "owner-approval"
    : state === "installation" ? "model-catalog"
    : ["owner", "failed", "uncertain"].includes(state) ? state
    : ["handoff", "qa", "impl-verify", "template", "model"].includes(next?.on) ? next.on : "no-ready-work";
  const human = next?.on === "gate";
  return { ...fields(target, human ? "human" : target?.agent ?? next?.agent, human ? null : target?.role), slot: diagnosticIdentifier(target?.entry?.slotId ?? next?.node),
    outcome: "waiting", phase: "server-advice", turn: "not-requested", reason };
}

const failures = new Map([
  ["Codex turn did not complete.", "turn-failed"], ["Codex transport closed before completion.", "transport-closed"],
  ["Codex App Server request refused", "client-request-refused"], ["App Server request deadline exceeded", "client-timeout"],
  ["Effective role policy differs; no model turn started", "role-policy"], ["Installed verifier changed.", "installation"],
  ["Native snapshot grant preparation failed", "native-runtime"], ["No supported Codex CLI found on PATH", "client-missing"],
  ["Claude Code returned a local error before the model completed.", "client-error"], ["Claude Code did not confirm the selected model.", "model-unconfirmed"],
  ["The selected main loop finished without completing its assigned step.", "step-incomplete"],
]);

export function createStepDiagnostics(target, record) {
  let firstFailure;
  function attempt(actor, selection) {
    const row = { ...fields(target, actor, selection), phase: "prepare", turn: "not-requested" };
    function update(phase, changes = {}) {
      Object.assign(row, changes, { phase });
    }
    return {
      update,
      selected(client, model) { update("reserved", { client, requestedModel: diagnosticIdentifier(model) }); },
      observed(model) { if (isModelId(model)) row.observedModel = diagnosticIdentifier(model); },
      sent() { update("turn-request", { turn: "unconfirmed" }); record({ ...row, outcome: "progress" }); },
      accepted() { update("client-accepted", { turn: "accepted" }); record({ ...row, outcome: "progress" }); },
      fail(error) {
        const tool = roleToolDiagnostic(actor, null, error);
        if (error?.modelMismatch) row.observedModel = diagnosticIdentifier(error.reportedModel);
        const reason = error?.code === "codex-api-login-required" ? "codex-api-login-required" : error?.modelMismatch ? "model-mismatch" : failures.get(error?.message) ?? (error?.code === "model-unavailable" ? "model-unavailable" : tool.systemCode ?? tool.reason);
        firstFailure ??= { ...row, outcome: "failed", reason, ...(error?.providerCode && { providerCode: diagnosticIdentifier(error.providerCode), httpStatus: error.httpStatus ?? null }) };
      },
      finish(outcome) {
        const result = firstFailure ?? { ...row, outcome, reason: null };
        record(result);
        return result;
      },
    };
  }
  return { attempt };
}
