import { createHash } from "node:crypto";
import { screenFiles } from "../../../scripts/checks/verify-pr-screens.mjs";
import { section } from "./basis.mjs";

export const CONTEXT = "stagekeeper/screen-verdict";
export const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const captureName = (head, attempt) => `screen-capture-${head}-attempt-${attempt}`;
export const receiptName = (pr, head, attempt) => `screen-verdict-${pr}-${head}-attempt-${attempt}`;
export const basisKey = pull => digest([pull.number, pull.base.ref, pull.base.sha, pull.head.sha, pull.body ?? ""]);
const out = (state, description, extra = {}) => ({ state, description, ...extra });
const blocked = reason => out("failure", reason);
export const waiting = reason => out("pending", reason);

export function applicability(pull, files) {
  if (!Number.isSafeInteger(pull.changed_files) || pull.changed_files < 0 || files.length !== pull.changed_files ||
      files.some(x => !x || typeof x.filename !== "string" || !x.filename || !["added","modified","removed","renamed","copied","changed","unchanged"].includes(x.status) ||
        (x.status === "renamed" && !x.previous_filename)) || new Set(files.map(x => x.filename)).size !== files.length) {
    return "unknown";
  }
  const paths = files.flatMap(x => [x.filename, ...(x.previous_filename ? [x.previous_filename] : [])]);
  return screenFiles(paths).length || section(pull.body, "Screen checks") || /^##\s+Screen checks\s*#*\s*$/im.test(pull.body ?? "") ? "target" : "outside";
}

// This is written by the trusted dev judge, not read from a PR comment or a job conclusion.
export function makeReceipt({ pull, result, capture, report, artifact, runId, runAttempt, judgment }) {
  const entries = report?.results;
  const complete = report?.headSha === pull.head.sha && report?.baseSha === pull.base.sha &&
    String(report?.runId) === String(judgment.captureRun) && Array.isArray(report.errors) && !report.errors.length &&
    Array.isArray(entries) && entries.length > 0 && entries.every(e => ["added","removed","changed","same"].includes(e?.result)) &&
    Array.isArray(report.skipped) && !report.skipped.length && !result.toolsChanged &&
    result.unreadDocs.length === 0 && !result.previousUnread;
  const checked = judgment.screens.length > 0 && judgment.screens.every(s =>
    (s.verdict === "match" || s.verdict === "mismatch") && Array.isArray(s.answers) &&
    s.answers.length && s.answers.every(a => ["absent","held","not_held"].includes(a?.verdict)) &&
    s.answers.some(a => ["held","not_held"].includes(a.verdict)));
  let verdict = "indeterminate";
  const sameBasis = /^[a-f0-9]{64}$/.test(judgment.heldBasis ?? "") && judgment.heldBasis === judgment.basis?.digest;
  const changedHold = judgment.decision.stop && typeof judgment.heldBasis === "string" && !sameBasis;
  const reasons = judgment.decision.reasons;
  if (complete && checked && !judgment.failure && !judgment.noScene.length && judgment.basis.digest) {
    if (!judgment.decision.stop && !reasons.length && judgment.screens.every(s => s.verdict === "match")) verdict = "match";
    if (sameBasis && judgment.decision.stop && reasons.length === 1 && reasons[0] === "mismatch" &&
        judgment.screens.some(s => s.verdict === "mismatch")) verdict = "mismatch";
  }
  return { version: 1, pr: pull.number, head: pull.head.sha, base: pull.base.sha, basis: basisKey(pull),
    judgeRun: runId, judgeAttempt: runAttempt, captureRun: judgment.captureRun, captureAttempt: capture?.run_attempt ?? null,
    captureArtifact: artifact?.id ?? null, judgment: digest(judgment), verdict, ...(changedHold ? {holdReason:"basis-changed"} : {}) };
}

const REVIEWS = Object.freeze({
  mismatch: { command: "judge-wrong", accepted: "Owner accepted this exact judgment as wrong",
    open: "Screen mismatch; see shadow run for the exact review fingerprint" },
});
export const reviewPrefix = (command, token) => "/stagekeeper " + command + " " + token + " ";

export function ownerApproval(comments, ownerId, token, finishedAt, command = "judge-wrong") {
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0 || !Number.isFinite(Date.parse(finishedAt))) return null;
  const prefix = reviewPrefix(command, token);
  return comments.find(c => c.user?.type === "User" && c.user.id === ownerId && c.created_at === c.updated_at && c.unedited === true &&
    Date.parse(c.created_at) >= Date.parse(finishedAt) && typeof c.body === "string" && c.body.startsWith(prefix) &&
    c.body.slice(prefix.length).trim().length > 0 && !/[\r\n]/.test(c.body))?.id ?? null;
}

export function evaluate({ pull, repo, scope, collisions, capture, judge, artifactId, receipt, receiptId, comments = [], ownerId, ordinaryDisposition }) {
  if (collisions !== 1) return blocked("Multiple open dev PRs share this commit; use a unique head");
  if (pull.state !== "open" || pull.draft || pull.base?.ref !== "dev") return waiting("PR is not open and ready for dev");
  if (scope === "unknown") return blocked("Cannot verify the complete changed-file list");
  if (scope === "previously-judged") return blocked("Previously judged head has lost its screen scope; restore it or use a new verified revision");
  if (scope === "outside") return out("success","No screen verification required (verified changed files)");
  if (scope !== "target" || pull.head.repo?.full_name !== repo) return blocked("Target PR cannot be verified by this capture workflow");
  if (!capture || capture.status !== "completed") return waiting("Waiting for the current screen capture");
  if (capture.conclusion !== "success" || !artifactId) return blocked("Capture failed, expired or has no artifact for this attempt");
  if (!judge || judge.status !== "completed") return waiting("Waiting for the current screen judgment");
  if (!["success","failure"].includes(judge.conclusion)) return blocked("Screen judge cancelled or did not complete");
  if (!receipt || !receiptId) return blocked("Judge supplied no current, trusted receipt");
  const exact = receipt.version === 1 && receipt.pr === pull.number && receipt.head === pull.head.sha &&
    receipt.base === pull.base.sha && receipt.basis === basisKey(pull) && judge.head_sha === pull.base.sha &&
    receipt.captureRun === capture.id && receipt.captureAttempt === capture.run_attempt && receipt.captureArtifact === artifactId &&
    receipt.judgeRun === judge.id && receipt.judgeAttempt === judge.run_attempt && /^[0-9a-f]{64}$/.test(receipt.judgment);
  if (!exact) return waiting("Evidence changed; capture or judge this revision again");
  // Both a #780 receipt and a new informational marker remain stopped on their own.
  // New receipts stay indeterminate even for an older default-branch publisher.
  if (receipt.verdict === "basis-changed" || receipt.holdReason === "basis-changed")
    return blocked("Changed acceptance basis; a fresh verified screen rebaseline is required");
  if (receipt.verdict === "match" && judge.conclusion === "success") return out("success","Screen verdict: match");
  const review = ordinaryDisposition === "mismatch" && Object.hasOwn(REVIEWS, receipt.verdict) ? REVIEWS[receipt.verdict] : null;
  if (!review || judge.conclusion !== "failure") return blocked("No conclusive passing screen judgment");
  const token = digest([repo, receiptId, receipt]);
  const approval = ownerApproval(comments, ownerId, token, judge.updated_at, review.command);
  return approval ? out("success", review.accepted, { approval }) : out("failure", review.open, { token, command: review.command });
}
