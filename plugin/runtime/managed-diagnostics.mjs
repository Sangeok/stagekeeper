import { isModelId } from "../lib/execution/model-selection.mjs";
import { RoleBriefingInputError } from "./verifier-dispatch.mjs";
import { fileReadDiagnosticRow, roleCommandDiagnosticRow, roleToolDiagnostic } from "./role-tool-diagnostics.mjs";
import { startReviewTool } from "./plan-review-activity.mjs";
import { macosCommandSettlementDiagnosticRow } from "./state-diagnostics.mjs";

const event = "managed-step-diagnostic";
export const diagnosticIdentifier = value => typeof value === "string" && /^[\w.#:/-]{1,160}$/.test(value) && !/(?:h[suoa]_|sk-|gh[pousr]_|github_pat_)/i.test(value) ? value : null;

function fields(target, actor, selection) {
  return { event, runId: diagnosticIdentifier(target?.entry?.runId), slot: diagnosticIdentifier(target?.entry?.slotId), actor: diagnosticIdentifier(actor), client: selection?.client ?? null,
    requestedModel: diagnosticIdentifier(selection?.model), observedModel: null };
}

export function writeManagedDiagnostic(row) {
  const output = row.event === event ? row : fileReadDiagnosticRow(row) ?? roleCommandDiagnosticRow(row) ?? macosCommandSettlementDiagnosticRow(row);
  if (output) process.stderr.write(JSON.stringify(output) + "\n");
}

export function managedWait(next) {
  const target = next?.modelTarget;
  const state = target?.wait?.state;
  const reason = next?.on === "gate" ? "owner-approval"
    : state === "installation" ? "model-catalog"
    : ["owner", "failed", "uncertain"].includes(state) ? state
    : ["handoff", "qa", "impl-verify", "acceptance", "template", "model", "hold"].includes(next?.on) ? next.on : "no-ready-work";
  const human = next?.on === "gate";
  return { ...fields(target, human ? "human" : target?.agent ?? next?.agent, human ? null : target?.role), slot: diagnosticIdentifier(target?.entry?.slotId ?? next?.node),
    outcome: "waiting", phase: "server-advice", turn: "not-requested", reason, dispatch: dispatchCounts() };
}

const failures = new Map([
  ["Codex turn did not complete.", "turn-failed"], ["Codex transport closed before completion.", "transport-closed"],
  ["Codex App Server request refused", "client-request-refused"], ["App Server request deadline exceeded", "client-timeout"],
  ["Effective role policy differs; no model turn started", "role-policy"], ["Installed verifier changed.", "installation"],
  ["This turn belongs to another item.", "item-mismatch"], ["Unexpected main-loop arguments", "invalid-dispatch-arguments"],
  ["No new role launch was granted.", "reservation-refused"], ["Execution ownership changed.", "ownership"],
  ["Model execution is no longer active.", "entry-inactive"], ["Model selection has not been confirmed.", "model-unconfirmed"],
  ["Tool not available for this entry.", "tool-unavailable"], ["New work is disabled", "propose-disabled"],
  ["Native snapshot grant preparation failed", "native-runtime"], ["No supported Codex CLI found on PATH", "client-missing"],
  ["Claude Code returned a local error before the model completed.", "client-error"], ["Claude Code did not confirm the selected model.", "model-unconfirmed"],
  ["The selected main loop finished without completing its assigned step.", "step-incomplete"],
]);

function dispatchCounts() {
  return { received: 0, roleTurnRequests: 0, roleStarts: 0, firstStop: null };
}

function failureReason(error, actor) {
  if (error instanceof RoleBriefingInputError) return "invalid-role-briefing";
  if (["codex-api-login-required", "dispatch-refused", "review-decision-refused", "review-decision-missing", "acceptance-decision-missing", "codex-role-files-moved"].includes(error?.code)) return error.code;
  if (error?.modelMismatch) return "model-mismatch";
  const tool = roleToolDiagnostic(actor, null, error);
  return failures.get(error?.message) ?? (error?.code === "model-unavailable" ? "model-unavailable" : tool.systemCode ?? tool.reason);
}

export function createStepDiagnostics(target, record) {
  let firstFailure;
  const dispatch = dispatchCounts();
  let afterReview = null;
  const acceptanceActivity = target?.entry?.slotId === "accept" ? [] : null;
  let roundStart = 0;
  let ownDecisionDue = false;
  const planReview = target?.entry?.slotId === "verify" ? {
    received: 0, returned: 0, reviewedCommit: null, verifierCommit: null, requiredPathCount: null, reviewedBeforeDispatch: null,
  } : null;
  function attempt(actor, selection, receipt) {
    const row = { ...fields(target, actor, selection), phase: "prepare", turn: "not-requested" };
    function update(phase, changes = {}) {
      Object.assign(row, changes, { phase });
    }
    function emit(details) {
      const result = { ...details, dispatch: { ...dispatch } };
      if (planReview) {
        result.planReview = { ...planReview };
        if (details.outcome !== "progress") result.planReview.afterReview = afterReview?.map(call => ({ ...call })) ?? null;
      }
      if (acceptanceActivity && details.outcome !== "progress") result.acceptanceActivity = acceptanceActivity.map(call => ({ ...call }));
      record(result);
      return result;
    }
    function progress() { emit({ ...row, outcome: "progress" }); }
    return {
      update,
      missingReviewDecision() {
        return ownDecisionDue && !afterReview.slice(roundStart).some(call =>
          ["resident_review_decide", "resident_dispatch", "resident_plan_submit", "board_transition", "validation_record"].includes(call.tool));
      },
      startReviewTool(name, args, scope) {
        const activity = afterReview ?? acceptanceActivity;
        if (activity && actor === "main-loop") return startReviewTool(activity, name, args, scope);
      },
      receivePlanReview() {
        if (!planReview) return;
        planReview.received++;
        progress();
        return value => {
          const reviewed = value?.event === "review" && typeof value.planCommit === "string" && /^[0-9a-f]{40}$/.test(value.planCommit);
          const summary = value?.review;
          ownDecisionDue = reviewed && (!summary || (!summary.currentPlanVerified && summary.passes < summary.limit));
          if (reviewed && value.planCommit !== planReview.reviewedCommit) roundStart = afterReview?.length ?? 0;
          planReview.reviewedCommit = reviewed ? value.planCommit : null;
          if (reviewed) {
            planReview.returned++;
            afterReview ??= [];
          }
          progress();
        };
      },
      receiveDispatch() {
        dispatch.received++;
        progress();
        let stage = "bridge", started = false;
        function stop(reason, at = stage) {
          if (started || dispatch.firstStop) return;
          dispatch.firstStop = { stage: at, reason };
          progress();
        }
        return {
          at(value) { stage = value; },
          verifierBriefing(commit, pathCount) {
            if (!planReview) return;
            planReview.verifierCommit = typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit) ? commit : null;
            planReview.requiredPathCount = pathCount;
            planReview.reviewedBeforeDispatch = planReview.verifierCommit !== null && planReview.reviewedCommit === planReview.verifierCommit;
            progress();
          },
          started() { started = true; },
          stop,
          refused(error) { stop(failureReason(error, actor)); },
          returned(event) {
            stop(["waiting", "step-advanced", "review-required", "blocked"].includes(event) ? event : "returned-without-new-turn");
          },
        };
      },
      selected(client, model) { update("reserved", { client, requestedModel: diagnosticIdentifier(model) }); },
      observed(model) { if (isModelId(model)) row.observedModel = diagnosticIdentifier(model); },
      sent() {
        if (actor !== "main-loop") dispatch.roleTurnRequests++;
        update("turn-request", { turn: "unconfirmed" });
        progress();
      },
      accepted() {
        if (row.turn === "accepted") return;
        if (actor !== "main-loop") { dispatch.roleStarts++; receipt?.started(); }
        update("client-accepted", { turn: "accepted" });
        progress();
      },
      fail(error) {
        if (error?.modelMismatch) row.observedModel = diagnosticIdentifier(error.reportedModel);
        const reason = failureReason(error, actor);
        receipt?.stop(reason, row.phase);
        firstFailure ??= { ...row, outcome: "failed", reason, ...(error?.providerCode && { providerCode: diagnosticIdentifier(error.providerCode), httpStatus: error.httpStatus ?? null }) };
      },
      finish(outcome) {
        return emit(firstFailure ?? { ...row, outcome, reason: null });
      },
    };
  }
  return { attempt };
}
