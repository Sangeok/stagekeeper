import { diagnosticIdentifier as identifier } from "../../../plugin/runtime/managed-diagnostics.mjs";
import { readReviewActivity } from "../../../plugin/runtime/plan-review-activity.mjs";

function readDispatch(value) {
  if (!value) return null;
  const { received, roleTurnRequests, roleStarts } = value;
  if (![received, roleTurnRequests, roleStarts].every(count => Number.isSafeInteger(count) && count >= 0) || roleStarts > roleTurnRequests) return null;
  const stage = identifier(value.firstStop?.stage), reason = identifier(value.firstStop?.reason);
  return { received, roleTurnRequests, roleStarts, firstStop: stage && reason ? { stage, reason } : null };
}

function readPlanReview(value) {
  if (!value || !Number.isSafeInteger(value.received) || value.received < 0 ||
    !Number.isSafeInteger(value.returned) || value.returned < 0 || value.returned > value.received) return null;
  const commit = sha => typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  return { received: value.received, returned: value.returned, reviewedCommit: commit(value.reviewedCommit),
    verifierCommit: commit(value.verifierCommit), requiredPathCount: Number.isInteger(value.requiredPathCount) && value.requiredPathCount >= 1 && value.requiredPathCount <= 30 ? value.requiredPathCount : null,
    reviewedBeforeDispatch: typeof value.reviewedBeforeDispatch === "boolean" ? value.reviewedBeforeDispatch : null,
    afterReview: readReviewActivity(value.afterReview) };
}

export function readStepDiagnostics(stderr) {
  const rows = [];
  for (const line of String(stderr ?? "").split(/\r?\n/)) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row?.event !== "managed-step-diagnostic" || !["completed", "paused", "failed", "waiting", "progress"].includes(row.outcome)
      || !["accepted", "unconfirmed", "not-requested"].includes(row.turn)) continue;
    rows.push({ ...Object.fromEntries(["runId", "slot", "actor", "client", "requestedModel", "observedModel", "phase", "reason", "providerCode"].map(key => [key, identifier(row[key])])),
      dispatch: readDispatch(row.dispatch), ...(row.planReview && { planReview: readPlanReview(row.planReview) }),
      ...(row.slot === "accept" && { acceptanceActivity: readReviewActivity(row.acceptanceActivity, row.slot) }),
      httpStatus: Number.isInteger(row.httpStatus) && row.httpStatus >= 100 && row.httpStatus <= 599 ? row.httpStatus : null, outcome: row.outcome, turn: row.turn });
  }
  return rows;
}

export async function observeManagedStep(run, attempts, expectedModel, onWait) {
  let stdout, stderr, exitCode = 0, signal = null;
  try { ({ stdout, stderr } = await run()); }
  catch (error) {
    ({ stdout, stderr } = error);
    exitCode = Number.isInteger(error.code) ? error.code : null;
    signal = identifier(error.signal);
  }
  let result;
  try { result = JSON.parse(stdout?.trim().split(/\r?\n/).at(-1)); } catch { result = null; }
  const rows = readStepDiagnostics(stderr);
  const detail = rows.find(row => row.outcome === "failed") ?? rows.at(-1);
  let ledger = null;
  try { ledger = await attempts(); } catch { ledger = null; }
  let reason;
  if (detail?.outcome === "failed") reason = detail.reason ?? "failed-attempt";
  else if (exitCode !== 0 || signal) reason = detail?.reason ?? "helper-exit";
  else if (result?.event === "waiting") {
    reason = detail?.reason ?? "no-ready-work";
    if (typeof result.reason === "string") onWait?.(result.reason);
  }
  else if (result?.event !== "model-step") reason = "invalid-helper-output";
  else if (result.model !== expectedModel) reason = "model-mismatch";
  else if (!detail || !["completed", "paused"].includes(detail.outcome)) reason = "missing-terminal-diagnostic";
  else if (!ledger) reason = "ledger-unavailable";
  else if (ledger.some(row => ["failed", "uncertain"].includes(row.state))) reason = "failed-attempt";
  return { event: "managed-step-result", ...detail, outcome: reason ? (exitCode === 0 && result?.event === "waiting" ? "waiting" : "failed") : detail.outcome,
    reason: reason ?? null, exitCode, signal, attempts: ledger };
}

export async function finishRehearsal({ release, stop, remove, record }, primaryFailure) {
  let cleanupFailure;
  async function finish(phase, cleanup) {
    try { await cleanup(); }
    catch {
      cleanupFailure ??= phase;
      record("cleanup-failed", { phase });
    }
  }
  await finish("session-release", release);
  await finish("server-stop", stop);
  if (!cleanupFailure) await finish("fixture-removal", remove);
  if (cleanupFailure && !primaryFailure) throw Error("Mixed workflow cleanup failed at " + cleanupFailure + ".");
}
