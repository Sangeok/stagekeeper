import { RoleBriefingInputError } from "./verifier-dispatch.mjs";

const decisions = ["request-verification", "revise-plan", "blocked"];
const blockers = ["missing-input", "verification-unavailable", "permission", "unresolved-defects", "other"];
const commitPattern = /^[0-9a-f]{40}$/;
export const reviewDecisionInstructions = [
  "Check the submitted plan against its Source and docs/plans/verification-paths.md. Keep your conclusions private to the main loop.",
  "Use role_command_exec for executable evidence. Run relevant repository tests first. For a planned behavior they do not cover, run a short sketch or mutation check in memory with node -e.",
  "Each command gets a fresh snapshot. For a temporary file, create and use it under process.env.STAGEKEEPER_ROLE_SCRATCH in the same command. Host temporary paths such as /tmp are outside this workspace. Command writes are discarded.",
  "For a script needed across calls, use role_file_write with expectedHash:null to create a new check.cjs at an absolute path under the briefing's scratch directory. Run its snapshot copy with `node -e \"require(require('node:path').join(process.env.STAGEKEEPER_ROLE_SCRATCH,'check.cjs'))\"`.",
  "Record the conclusion with resident_review_decide using the returned key and planCommit. When the review is clean and an independent pass is due, choose request-verification with the selected nonempty requiredVerificationPaths.",
  "For a fixable defect, use role_file_write to write the complete revised plan under the briefing's scratch directory. Choose revise-plan with that absolute source and the current plan's expectedHash. Read the new commit before reviewing it again.",
  "If required input is missing or the check cannot run with the available permissions, choose blocked with the blocker category and a concrete reason for the owner (150 characters or fewer). The call performs the selected action.",
].join(" ");
export const reviewDecisionTool = {
  name: "resident_review_decide",
  description: "Record the main loop's decision for the planCommit returned by resident_plan_review and perform its action in this call. request-verification dispatches the independent verifier with requiredVerificationPaths. revise-plan commits and submits the complete scratch file at source using the current plan's expectedHash. blocked places the item on hold with a blocker category and a concrete owner-facing reason. Supply only the fields for your selected decision.",
  inputSchema: { type: "object", additionalProperties: false, required: ["decision", "key", "planCommit"], properties: {
    decision: { type: "string", enum: decisions }, key: { type: "string", pattern: "^[A-Za-z0-9_-]+$" },
    planCommit: { type: "string", pattern: "^[0-9a-f]{40}$" },
    requiredVerificationPaths: { type: ["array", "null"], items: { type: "string", minLength: 1, maxLength: 2000 }, minItems: 1, maxItems: 30 },
    source: { type: ["string", "null"] }, expectedHash: { type: ["string", "null"], pattern: "^[0-9a-f]{64}$" },
    blocker: { type: ["string", "null"], enum: [...blockers, null] }, reason: { type: ["string", "null"], minLength: 1, maxLength: 150 },
  } },
};

export function decisionFields(value) {
  if (!decisions.includes(value?.decision)) return {};
  const { decision, planCommit, blocker } = value;
  return { decision, ...(typeof planCommit === "string" && commitPattern.test(planCommit) && { planCommit }),
    ...(decision === "blocked" && blockers.includes(blocker) && { blocker }) };
}

export function resolveReviewDecision(args, reviewed) {
  if (Object.keys(args).some(field => !Object.hasOwn(reviewDecisionTool.inputSchema.properties, field))) {
    throw new RoleBriefingInputError("Unknown review decision field.");
  }
  const { key, planCommit, decision, ...payload } = args;
  if (!reviewed || !key || reviewed.key !== key || typeof planCommit !== "string" || !commitPattern.test(planCommit) || reviewed.commit !== planCommit) {
    throw new RoleBriefingInputError("Read the current plan with resident_plan_review and use its key and planCommit.");
  }
  const fields = Object.keys(payload).filter(key => payload[key] != null);
  const only = (...allowed) => fields.length === allowed.length && allowed.every(field => fields.includes(field));
  if (decision === "request-verification" && only("requiredVerificationPaths")) {
    return { name: "resident_dispatch", args: { key, requiredVerificationPaths: payload.requiredVerificationPaths } };
  }
  if (decision === "revise-plan" && only("source", "expectedHash") && typeof payload.source === "string"
    && typeof payload.expectedHash === "string" && /^[0-9a-f]{64}$/.test(payload.expectedHash)) {
    return { name: "resident_plan_submit", args: { key, source: payload.source, expectedHash: payload.expectedHash } };
  }
  if (decision === "blocked" && only("blocker", "reason") && blockers.includes(payload.blocker)
    && typeof payload.reason === "string" && payload.reason.trim() && payload.reason.length <= 150) {
    return { name: "board_transition", args: { key, to: "on_hold", result: payload.reason.trim() } };
  }
  throw new RoleBriefingInputError("Supply exactly the fields for the selected review decision.");
}

export function checkDecisionPlan(reviewed, board, round) {
  if (reviewed && (reviewed.commit !== board?.planCommit || reviewed.planEvent !== round?.plan || reviewed.enteredEvent !== round?.entered)) {
    throw new RoleBriefingInputError("The reviewed plan changed. Read the current plan before choosing a review decision.");
  }
}
