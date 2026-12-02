import path from "node:path";
import { createUsageResult, usageInputReason } from "./process-usage-contract.mjs";
import { MAC_PROFILE, probeWorktreeUsage } from "./process-usage-probe.mjs";
import { WINDOWS_MOVE_PROFILE, checkMoveRefusal } from "./move-check.mjs";

export { WINDOWS_MOVE_PROFILE };

function unqualified(result, reason) {
  result.capability = { status: "unqualified", profile: null, reason, revision: null };
  result.reasons = [reason === "cancelled" ? "cancelled" : reason === "unsupported-platform" ? "unsupported-platform" : "unqualified-profile"];
  return result;
}

export async function inspectWorktreeUsage(options = {}) {
  const result = createUsageResult();
  const inputReason = usageInputReason(options);
  if (inputReason) { result.reasons = [inputReason]; return result; }
  if (process.platform === "darwin") {
    if (!(process.getuid?.() > 0 && process.getuid() === process.geteuid?.())) return unqualified(result, "elevated-identity");
    const observed = await probeWorktreeUsage(options);
    if (observed.observation.selfCheck !== "passed") {
      observed.status = "unknown";
      observed.capability = { status: "unqualified", profile: null, reason: observed.reasons[0] ?? "self-check-failed", revision: null };
      return observed;
    }
    observed.capability = { status: "qualified", profile: MAC_PROFILE, reason: null, revision: null };
    return observed;
  }
  if (process.platform === "win32") {
    const checked = await checkMoveRefusal(path.dirname(options.worktreePath), { signal: options.signal });
    result.observation.scope = "os-move-refusal";
    result.observer = { state: checked.settled ? "settled" : "unsettled", pid: null, scratchRetained: false };
    if (checked.reason) return unqualified(result, checked.reason);
    result.capability = { status: "qualified", profile: WINDOWS_MOVE_PROFILE, reason: null, revision: null };
    result.observation.profile = WINDOWS_MOVE_PROFILE;
    result.observation.selfCheck = "passed";
    result.reasons = ["decided-by-move"];
    return result;
  }
  return unqualified(result, "unsupported-platform");
}
