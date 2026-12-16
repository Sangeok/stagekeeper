import { MANAGED_PLAN_HANDOFF } from "@harness/shared/execution/managed-plan-review.mjs";
import type { AgentExecutionContext } from "./contracts";
import type { TemplateMetadata } from "./template-selection";
import { dispatcherFor, slotAgent, boundaryOf, developmentCursorIssue, developmentRunIssue, isGateId, UNSUPPORTED_DEVELOPMENT_STEP, AUTO_SCOUT_DISABLED_REASON, AUTO_PROPOSE_DISABLED_REASON } from "@harness/app-core/pipeline/pipeline.mjs";
import { canPropose } from "@harness/app-core/pipeline/transitions.mjs";
import { ON_HOLD_REASON } from "./board-rules";
import { PipelineRejection } from "./lock-pipeline";

import type { PipelineEntry, GateEntry } from "./run-service";
import type { UsageLimitFailure } from "@/server/result";

export type PlanVerification =
  | { state: "review"; planCommit: string }
  | { state: "resume"; planCommit: string; verifierRunId: string; step: string }
  | { state: "recorded"; planCommit: string; verifierRunId: string };

export function verifierHandoffHint(handoff: PlanVerification, initialHint: string): string {
  if (handoff.state === "resume") {
    return "The verifier run is still open. Wait for it if it is working. If it returned its verdict early, resume that same verifier session to finish its existing agent_next receipts through done:true. Keep the original item and execution binding. Then refresh pipeline_next with this key. Do not start another independent pass or call validation_record while resuming.";
  }
  if (handoff.state === "recorded") {
    return "The board has recorded a completed independent pass. Match the returned verdict to this planCommit and verifierRunId. For a clean verdict call validation_record (150 characters or fewer) with the recorded verifierRunId. For defects apply the revision or three-pass hold rules. Retrieve a missing verdict from the same verifier session. A recorded pass alone does not establish a clean verdict.";
  }
  return initialHint;
}

type PipelineNextResult =
  | { key: string; node: string; version: number; action: "dispatch"; agent: string; hint: string; format: string | null; entry?: PipelineEntry; agentNext?: { agent: "doc-auditor"; entry: PipelineEntry }; planVerification?: PlanVerification }
  | { key: string; node: string; version: number; action: "wait"; on: "gate"; gate: string; boundary: { from: string; to: string } | null; planCommit: string | null; format: string | null; gateEntry?: GateEntry }
  | { key: string; node: string; version: number; action: "wait"; on: "handoff"; note: string | null }
  | { key: string; node: string; version: number; action: "wait"; on: "acceptance"; checks: number[]; note: string }
  | { key: string; node: string; version: number; action: "wait"; on: "qa"; note: string; path: string; commit: string; resume: { agent: "qa-verifier"; key: string; format: string | null; entry?: PipelineEntry; agentRunId?: string } }
  | { key: string; node: string; version: number; action: "wait"; on: "impl-verify"; note: string; path: string; commit: string; resume: { agent: "impl-verifier"; key: string; format: string | null; entry?: PipelineEntry; agentRunId?: string } }
  | { key: string; node: string; version: number; action: "wait"; on: "cap"; reason: string; code: "USAGE_LIMIT_REACHED"; resetAt: string }
  | { key: string; node: string | null; version: number; action: "wait"; on: "hold"; reason: string }
  | { key: string; node: string; version: number; action: "accept"; hint: string }
  | { key: string; node: string | null; version: number; action: "done" };

export type PipelineNext = (PipelineNextResult
  | { key: string; node: string | null; version: number | null; action: "wait"; on: "template"; reason: string; templateRelease: TemplateMetadata })
  & { templateRelease?: TemplateMetadata; templateProtocol?: "template-release-v1"; execution?: AgentExecutionContext };

export type PipelineNextInput = {
  key: string;
  format?: string | null;
  entry?: PipelineEntry;
  hasResumableRun?: boolean;
  managedReview?: boolean;
  acceptanceFailure?: { checks: number[]; note: string } | null;
  qaFailure?: { note: string; path: string; commit: string } | null;
  implVerifyFailure?: { note: string; path: string; commit: string } | null;
  version: number;
  node: string | null;
  status: string;
  planCommit: string | null;
  agent: string;
  handoff: { note: string | null } | null;
  cap: UsageLimitFailure | null;
};

const verifyDefects = "When a pass reports defects, revise for each defect's whole class — every member of a stated set at every position the behavior distinguishes, each stated limit below, at and well above it — not only the input that showed it. For path 5, keep a mutation table in the plan's Tests section: one row per Source sentence and per Covered behavior, one column per kind of implementer mistake (a boundary moved by one; a condition flipped or dropped; a member of a stated set left out or added; a step skipped; two steps swapped, or a step applied per part instead of once; a wrong operator or built-in), and in each cell one mutant and the test that kills it, or why that kind does not apply. Never key a mutant to a constant taken from the tested inputs. Run every listed mutant in your own round and dispatch plan-verifier only when all of them die.";
const managedVerifyHint = [
  "Call resident_plan_review with the item key first and follow review.next for this submitted commit.",
  MANAGED_PLAN_HANDOFF,
  "After a clean independent pass, refresh pipeline_next for the item. Only call validation_record with the verifierRunId when planVerification is recorded for the reviewed planCommit. If the verifier returned early, finish the existing run first.",
  verifyDefects,
  'When three plan-verifier passes in a row report defects, put the item on hold with board_transition({ to: "on_hold", result }). Tell the owner to open the Inbox.',
].join(" ");

export const HINT: Record<string, string> = {
  "assign-work": "Read assignment_context with receipt.runId from your agent_next response, not entry.runId. Follow the saved policy. Record evidence, comparisons and readiness before board_propose. Never invent missing facts.",
  "discover-work": "Dispatch work-discoverer with no key and this exact pipeline entry. Add evidence-backed candidates to the backlog and finish agent_next. This step does not assign work.",
  propose: "Dispatch pm with no key.",
  accept: "You run this one — reproduce the five acceptance checks yourself. All pass: write the acceptance section in docs/agents/main-loop/<KEY>.md, commit it, then record it with report_submit({ actor: \"main-loop\" }). Any fails: record it with acceptance_fail and tell the owner; don't reopen.",
  plan: "Dispatch with the item key. One item per dispatch.",
  verify: ["Dispatch plan-verifier with the item key; it is an item role, not a project-scoped one. Pick this item's required paths from docs/plans/verification-paths.md and write them, with what you ran for each, into docs/agents/main-loop/<KEY>.md — plan-verifier is briefed from that list. Run your own round first (reconciling-proposals-with-codebase; in Claude Code invoke it as harness:reconciling-proposals-with-codebase). Dispatch plan-verifier only when your round finds nothing. After its verdict, refresh pipeline_next with the item key. Follow planVerification: resume the same unfinished verifier if needed; only for a clean verdict matching the recorded planCommit and verifierRunId call validation_record (150 characters or fewer) with that verifierRunId. The node completes on that record. The round log states the decision, never that it was recorded; the board holds the record. Once validation_record moves the item on, the board takes no main-loop report until the acceptance in done.", verifyDefects, "Stop rule: when three plan-verifier passes in a row report defects, make no further plan edit — commit the round log, then board_transition({ to: \"on_hold\", result }) and tell the owner the item waits in the Inbox."].join(" "),
  implement: "Dispatch with the item key. When you write the briefing, keep the identifiers and the commit permission the runbook requires, and add this sentence verbatim: \"Do only the step agent_next returns; the next step comes from agent_next.\" Describe none of the role's work, not even what to commit or submit: a briefing that lists later steps makes the role skip ahead, and the server refuses the early call. The server completes the implementation span; acceptance is separate.",
  "impl-verify": "Dispatch impl-verifier with the item key and current entry. First prepare the verification environment for the implementation report commit as the runbook says, then brief only that commit and where to verify it. Failed, blocked or stale verification cannot complete this node; final acceptance remains with the main loop.",
  qa:"Dispatch qa-verifier with the item key and current entry. Use only the explicit test environment and required scenarios in harness.json. It records browser evidence against the implementation commit. Failed, blocked or stale QA cannot complete this node; final acceptance remains with the main loop.",
  "doc-audit": "Dispatch doc-auditor with the project and verified installation. Use agentNext unchanged when present. Preserve the exact entry or legacy execution. Omit key, agentRunId and outcome. Never switch a dispatched audit to standalone. If rejected, return to the main loop for fresh pipeline_next advice. Append the report to docs/agents/doc-auditor/audit-log.md yourself.",
  scoutHead: "Dispatch feature-scout with no key. It adds up to three backlog items it has evidence for. Append its report to docs/agents/feature-scout/scouting-log.md yourself, then call pipeline_next again.",
  scout: "Dispatch feature-scout with no key; it adds up to three items it has evidence for to the backlog. Append its report to docs/agents/feature-scout/scouting-log.md yourself.",
};

export const handoffIsLive = (steppedAt: Date, itemUpdatedAt: Date): boolean => steppedAt.getTime() > itemUpdatedAt.getTime();

export const listedInOverview = (next: { action: string; on?: string }): boolean => !(next.action === "wait" && next.on === "hold");

export function assertDevelopmentCursor(node: string, steps: readonly string[] = []): void {
  const reason = developmentCursorIssue(node, steps);
  if (reason) throw new PipelineRejection(reason);
}

export function assertDevelopmentRun(run: Parameters<typeof developmentRunIssue>[0]): void {
  const reason = developmentRunIssue(run);
  if (reason) throw new PipelineRejection(reason);
}

export function decideNext(i: PipelineNextInput): PipelineNext {
  const { key, version } = i;
  if (i.status === "on_hold") return { key, node: i.node, version, action: "wait", on: "hold", reason: ON_HOLD_REASON };
  if (i.node === null) return { key, node: null, version, action: "done" };
  const node = i.node;
  assertDevelopmentCursor(node);
  if (isGateId(node)) return { key, node, version, action: "wait", on: "gate", gate: node, boundary: boundaryOf(node), planCommit: i.planCommit, format: i.format ?? null, ...(i.entry ? { gateEntry: { runId: i.entry.runId, entryId: i.entry.entryId } } : {}) };
  if (node === "accept") return i.acceptanceFailure
    ? { key, node, version, action: "wait", on: "acceptance", checks: i.acceptanceFailure.checks, note: i.acceptanceFailure.note }
    : { key, node, version, action: "accept", hint: HINT.accept ?? "" };
  if (i.handoff !== null) return { key, node, version, action: "wait", on: "handoff", note: i.handoff.note };
  if (node === "impl-verify" && i.implVerifyFailure) return { key, node, version, action: "wait", on: "impl-verify", ...i.implVerifyFailure, resume: { agent: "impl-verifier", key, format: i.format ?? null, ...(i.entry ? { entry: i.entry } : {}) } };
  if (node === "qa" && i.qaFailure) return { key, node, version, action: "wait", on: "qa", ...i.qaFailure, resume: { agent: "qa-verifier", key, format: i.format ?? null, ...(i.entry ? { entry: i.entry } : {}) } };
  const agent = dispatcherFor(node, i.agent);
  if (agent === null) throw new PipelineRejection(UNSUPPORTED_DEVELOPMENT_STEP);
  if (i.cap !== null && !i.hasResumableRun) return { key, node, version, action: "wait", on: "cap", reason: i.cap.reason, code: i.cap.code, resetAt: i.cap.resetAt };
  const hint = node === "verify" && i.managedReview ? managedVerifyHint : hintFor(node);
  if (agent === "doc-auditor" && i.entry && i.format === "slots-v1") {
    return { key, node, version, action: "dispatch", agent, hint, format: i.format, entry: i.entry, agentNext: { agent, entry: i.entry } };
  }
  return { key, node, version, action: "dispatch", agent, hint, format: i.format ?? null, ...(i.entry ? { entry: i.entry } : {}) };
}

export type HeadNext = { action: "dispatch"; agent: "pm" | "feature-scout"; hint: string }
  | { action: "none"; reason: string; code?: never }
  | ({ action: "none" } & Omit<UsageLimitFailure, "ok">);

export const RUNBOOK_STALE_NOTE =
  "This repository's runbook does not match the current template, or its version was never recorded. "
  + "Ask the owner to run /harness:init. Until then take the order of execution from pipeline_next, not from CLAUDE.md.";

export function hintFor(node: string): string {
  const agent = slotAgent(node);
  return HINT[node] ?? (agent === "doc-auditor" ? HINT["doc-audit"] : agent === "feature-scout" ? HINT.scout : agent === "work-discoverer" ? HINT["discover-work"] : "");
}

export type HeadInput = {
  autoScoutEnabled: boolean;
  hasResumablePmRun?: boolean;
  hasResumableScoutRun?: boolean;
  scoutedSinceChange: boolean;
  scoutNodePending: boolean;
  autoProposeEnabled: boolean;
  openCount: number;
  availableBacklog: number;
  cap: UsageLimitFailure | null;
};

export function scoutNodePending(items: PipelineNext[]): boolean {
  return items.some((item) => item.action === "dispatch" && item.agent === "feature-scout");
}

export function decideHead(i: HeadInput): HeadNext {
  if (!canPropose(i.openCount)) return { action: "none", reason: `open items: ${i.openCount} (max 2)` };
  if (i.availableBacklog === 0) {
    if (i.scoutNodePending) return { action: "none", reason: "a Scout node in items dispatches feature-scout — that run looks for items to add" };
    if (!i.autoScoutEnabled) return { action: "none", reason: AUTO_SCOUT_DISABLED_REASON };
    if (i.scoutedSinceChange) return { action: "none", reason: "feature-scout already looked at this backlog — it looks again after the backlog changes; add an item on the Backlog tab" };
    if (i.cap !== null && !i.hasResumableScoutRun) return { action: "none", reason: i.cap.reason, code: i.cap.code, resetAt: i.cap.resetAt };
    return { action: "dispatch", agent: "feature-scout", hint: HINT.scoutHead };
  }
  if (!i.autoProposeEnabled) return { action: "none", reason: AUTO_PROPOSE_DISABLED_REASON };
  if (i.cap !== null && !i.hasResumablePmRun) return { action: "none", reason: i.cap.reason, code: i.cap.code, resetAt: i.cap.resetAt };
  return { action: "dispatch", agent: "pm", hint: HINT.propose };
}
