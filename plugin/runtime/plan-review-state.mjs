import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { atomicWrite } from "./local-session.mjs";

export const PLAN_REVIEW_LIMIT = 3;
export const PLAN_REVIEW_REPORT_BYTES = 64 * 1024;

const reviewFile = (directory, key) => {
  if (!/^[A-Za-z0-9_-]+$/.test(key ?? "")) throw new Error("Safe item key required");
  return path.join(directory, `${key}.json`);
};

export function reviewRound(board) {
  const events = Array.isArray(board?.events) ? board.events : [];
  const entered = events.filter(event => event?.to === "in_review" && event.from !== "in_review").at(-1);
  const plan = events.filter(event => event?.note === "plan").at(-1);
  if (typeof board?.id !== "string" || typeof entered?.id !== "string" || typeof plan?.id !== "string") return null;
  return { item: board.id, entered: entered.id, plan: plan.id };
}

export function readPlanReview(directory, key, round) {
  const file = reviewFile(directory, key);
  if (!round || !existsSync(file)) return [];
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (value?.schemaVersion !== 1 || value.item !== round.item || value.entered !== round.entered || !Array.isArray(value.passes)) return [];
    return value.passes.filter(pass => typeof pass?.threadId === "string" && typeof pass.planEvent === "string" && typeof pass.planCommit === "string" && typeof pass.report === "string");
  } catch { return []; }
}

export function recordPlanReviewPass(directory, key, round, { planCommit, threadId, report }) {
  const passes = readPlanReview(directory, key, round);
  if (passes.some(pass => pass.threadId === threadId)) return passes;
  const bytes = Buffer.from(String(report ?? ""), "utf8"), truncated = bytes.length > PLAN_REVIEW_REPORT_BYTES;
  const pass = { threadId, planEvent: round.plan, planCommit, report: truncated ? bytes.subarray(0, PLAN_REVIEW_REPORT_BYTES).toString("utf8") : bytes.toString("utf8"), truncated };
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const updated = [...passes, pass];
  atomicWrite(reviewFile(directory, key), { schemaVersion: 1, key, item: round.item, entered: round.entered, passes: updated });
  return updated;
}

export function clearPlanReview(directory, key) {
  rmSync(reviewFile(directory, key), { force: true });
}

export function planReviewSummary(passes, round) {
  const count = passes.length, current = round ? passes.some(pass => pass.planEvent === round.plan) : false;
  const next = count >= PLAN_REVIEW_LIMIT
    ? "Three independent passes finished in this review. Make no further plan edit. If the last pass reported no defects, record validation_record; otherwise put the item on hold with board_transition and tell the owner it waits in the Inbox."
    : current
      ? "The submitted plan already has a finished pass. If it reported no defects, record validation_record. If it reported defects, write the complete revised plan to a file under scratch, call resident_plan_submit, run your own round, then dispatch plan-verifier again."
      : count === 0
        ? "No independent pass yet in this review. Run your own round on the submitted plan, revise it with resident_plan_submit if needed, then dispatch plan-verifier."
        : "The plan changed after the last pass. Run your own round on it, then dispatch plan-verifier.";
  return { passes: count, limit: PLAN_REVIEW_LIMIT, currentPlanVerified: current, next };
}
