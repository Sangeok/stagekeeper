import path from "node:path";
import { decisionFields, reviewDecisionTool } from "./managed-review-decision.mjs";

const tools = new Set([
  "pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition",
  "resident_dispatch", "resident_commit", "resident_git", "resident_plan_review", "resident_plan_submit", "resident_qa_environment",
  "role_command_exec", "role_file_read", "role_file_list", "role_file_search", "role_file_write", reviewDecisionTool.name,
]);
const targets = new Set(["plan", "verification-paths", "round-log", "acceptance-report", "verifier-skill", "scratch", "other"]);
const gitOperations = new Set(["show", "head", "diff", "status"]);
const returnEvents = new Set(["submitted", "review", "review-required", "not-reviewing", "waiting", "step-advanced", "blocked"]);
const outcomes = new Set(["pending", "returned", "refused", "not-written", "done", "held", "accepted", "failure-recorded", ...returnEvents]);
const refusalCodes = new Set([-32602, -32004, -32005, -32000]);

function failedChecks(checks) {
  return Array.isArray(checks) && checks.length > 0 && checks.length <= 5 && new Set(checks).size === checks.length
    && checks.every(check => Number.isInteger(check) && check >= 1 && check <= 5);
}
const commandStatuses = new Set(["exited", "timeout", "stopped", "output-limit"]);

function commandResultFields(tool, outcome, value) {
  if (tool !== "role_command_exec" || outcome !== "returned" || !commandStatuses.has(value?.status)
    || !Number.isSafeInteger(value.exitCode) || typeof value.outputTruncated !== "boolean") return {};
  const { status, exitCode, outputTruncated } = value;
  return { commandResult: { status, exitCode, outputTruncated } };
}

function within(directory, file) {
  const relative = path.relative(directory, file);
  return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
}

function removalTimestamp(value) {
  if (value === null) return true;
  if (typeof value !== "string" || value.length !== 24) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function backlogObservation(tool, args, value, key) {
  if (tool === "backlog_list") {
    const includeRemoved = args?.includeRemoved === undefined ? false : args.includeRemoved;
    if (typeof includeRemoved !== "boolean" || !Array.isArray(value) || !value.every(item => typeof item?.key === "string" && item.key.length > 0)) return {};
    return includeRemoved ? { includeRemoved } : { includeRemoved, inActiveList: value.some(item => item.key === key) };
  }
  const item = tool === "board_get" ? value?.backlogItem : tool === "backlog_get" ? value : undefined;
  return args?.key === key && item?.key === key && removalTimestamp(item.removedAt) ? { removedAt: item.removedAt } : {};
}

function fileTarget(file, { root, key, scratch, verifier, slot }) {
  if (typeof file !== "string" || !path.isAbsolute(file)) return "other";
  if (path.relative(path.join(root, "docs/plans", key + ".md"), file) === "") return "plan";
  if (path.relative(path.join(root, "docs/plans/verification-paths.md"), file) === "") return "verification-paths";
  if (path.relative(path.join(root, "docs/agents/main-loop", key + ".md"), file) === "") return slot === "accept" ? "acceptance-report" : "round-log";
  if (within(path.dirname(verifier), file)) return "verifier-skill";
  return within(scratch, file) ? "scratch" : "other";
}

export function startReviewTool(activity, name, args, scope) {
  const tool = tools.has(name) ? name : "other";
  const row = { tool, outcome: "pending" };
  if (tool === reviewDecisionTool.name) Object.assign(row, decisionFields(args));
  if (tool.startsWith("role_file_")) row.target = fileTarget(args?.path, scope);
  if (tool === "resident_git" && gitOperations.has(args?.operation)) {
    row.operation = args.operation;
    if (args.operation === "show" && Array.isArray(args.paths) && args.paths.length === 1) row.target = fileTarget(args.paths[0], scope);
  }
  activity.push(row);
  return {
    returned(value) {
      row.outcome = tool === "role_file_write" && value?.written === false ? "not-written"
        : returnEvents.has(value?.event) ? value.event : "returned";
      if (scope?.slot === "accept" && typeof scope.key === "string" && row.outcome === "returned") Object.assign(row, backlogObservation(tool, args, value, scope.key));
      if (tool === "role_file_read" && row.target === "acceptance-report" && typeof value?.exists === "boolean") row.exists = value.exists;
      if (row.decision === "request-verification" && value?.done === true) row.outcome = "done";
      if (row.decision === "blocked" && value?.status === "on_hold") row.outcome = "held";
      if (row.decision === "revise-plan" && value?.event === "submitted" && typeof value.commit === "string" && /^[0-9a-f]{40}$/.test(value.commit)) row.submittedCommit = value.commit;
      if (tool === "resident_git" && row.operation === "diff" && typeof value?.coversCommittedChanges === "boolean") row.coversCommittedChanges = value.coversCommittedChanges;
      if (tool === "report_submit" && value?.isAcceptance === true && value.actor === "main-loop" && typeof value.commit === "string" && /^[0-9a-f]{40}$/.test(value.commit)) {
        row.outcome = "accepted";
        row.commit = value.commit;
      }
      if (tool === "acceptance_fail" && typeof value?.id === "string" && typeof value.boardItemId === "string" && failedChecks(value.checks)) {
        row.outcome = "failure-recorded";
        row.checks = [...value.checks];
      }
      Object.assign(row, commandResultFields(tool, row.outcome, value));
    },
    refused(rpcCode) {
      row.outcome = "refused";
      if (refusalCodes.has(rpcCode)) row.rpcCode = rpcCode;
      delete row.exists;
      delete row.commandResult;
      delete row.submittedCommit;
      delete row.coversCommittedChanges;
      delete row.commit;
      delete row.checks;
      delete row.includeRemoved;
      delete row.inActiveList;
      delete row.removedAt;
    },
  };
}

export function readReviewActivity(value, slot) {
  if (!Array.isArray(value) || value.length > 256 || !value.every(row => row && (tools.has(row.tool) || row.tool === "other") && outcomes.has(row.outcome))) return null;
  if (value.some(row => (row.outcome === "held" && (row.tool !== reviewDecisionTool.name || row.decision !== "blocked"))
    || (row.outcome === "done" && (row.tool !== reviewDecisionTool.name || row.decision !== "request-verification"))
    || (row.outcome === "accepted" && (row.tool !== "report_submit" || typeof row.commit !== "string" || !/^[0-9a-f]{40}$/.test(row.commit)))
    || (row.outcome === "failure-recorded" && (row.tool !== "acceptance_fail" || !failedChecks(row.checks))))) return null;
  return value.map(row => {
    const { tool, outcome, target, operation, commandResult, submittedCommit } = row;
    const choice = tool === reviewDecisionTool.name ? decisionFields(row) : {};
    const backlog = slot === "accept" && outcome === "returned";
    return { tool, outcome, ...(targets.has(target) && { target }), ...(tool === "resident_git" && gitOperations.has(operation) && { operation }),
      ...(backlog && tool === "backlog_list" && typeof row.includeRemoved === "boolean" && { includeRemoved: row.includeRemoved,
        ...(!row.includeRemoved && typeof row.inActiveList === "boolean" && { inActiveList: row.inActiveList }) }),
      ...(backlog && (tool === "board_get" || tool === "backlog_get") && removalTimestamp(row.removedAt) && { removedAt: row.removedAt }),
      ...(tool === "role_file_read" && target === "acceptance-report" && outcome === "returned" && typeof row.exists === "boolean" && { exists: row.exists }),
      ...(outcome === "refused" && refusalCodes.has(row.rpcCode) && { rpcCode: row.rpcCode }),
      ...commandResultFields(tool, outcome, commandResult), ...choice,
      ...(tool === "resident_git" && operation === "diff" && outcome === "returned" && typeof row.coversCommittedChanges === "boolean" && { coversCommittedChanges: row.coversCommittedChanges }),
      ...(outcome === "accepted" && { commit: row.commit }), ...(outcome === "failure-recorded" && { checks: [...row.checks] }),
      ...(choice.decision === "revise-plan" && outcome === "submitted" && typeof submittedCommit === "string" && /^[0-9a-f]{40}$/.test(submittedCommit) && { submittedCommit }) };
  });
}
