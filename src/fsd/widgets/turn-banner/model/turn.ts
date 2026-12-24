import { slotAgent, dispatcherFor, isGateId, PROJECT_AGENTS } from "@harness/app-core/pipeline/pipeline.mjs";
import { clientRuntime } from "@harness/shared/execution/client-runtime.mjs";
import { canPropose, isOpen } from "@harness/app-core/pipeline/transitions.mjs";
import { isAcceptanceFailed, isAwaitingAcceptance, openGateOf, pendingInboxCount } from "@/fsd/entities/board-item";
import { gateLabel, ranRecently } from "@/fsd/entities/pipeline";
import { agoLabel } from "@/fsd/shared/lib/relative-time";
import { runnerMovesWork, type RunnerFacts } from "./runner";

export type TurnHandoff = { step: string; note: string | null };

export type TurnItem = {
  key: string;
  status: string;
  agent: string;
  acceptanceFailed: boolean;
  accepted: boolean;
  handoff: TurnHandoff | null;
  gate: string | null;
  node: string | null;
  dispatched: boolean;
  activeAt: string | null;
  updatedAt: string;
};

export type SetupState = { tokenIssued: boolean; rosterSynced: boolean };

export type SetupStep = {
  key: "init" | "connect" | "run";
  title: string;
  detail: string;
  done: boolean;
};

export type NextStep = { kind: "continue"; key: string; line: string } | { kind: "handoff"; key: string; line: string; note: string | null };

export type TurnTarget = { kind: "inbox" } | { kind: "item"; key: string };

export type TurnMention = { key: string; to: "inbox" | "failure" | "item" };

export type Turn =
  | { kind: "setup"; steps: SetupStep[]; current: number }
  | { kind: "mine"; count: number; detail: string; mentions?: TurnMention[]; why: string | null; next: NextStep[]; open: TurnTarget }
  | { kind: "theirs"; detail: string; mentions?: TurnMention[]; next: NextStep[]; activeAt: string | null; lastActivity: string | null }
  | { kind: "none"; detail: string };

export type TurnView = Turn["kind"] | "idle";

export const HEADLINE: Record<TurnView, string> = {
  setup: "Set up in three steps",
  mine: "Waiting on you",
  theirs: "Agents are working",
  idle: "Waiting for your session",
  none: "Nothing open",
};

export const LAST_ACTIVITY = { full: "Last activity {when}", short: "last activity {when}" } as const;

export function lastActivityLine(form: keyof typeof LAST_ACTIVITY, at: string, now: number): string {
  return LAST_ACTIVITY[form].replace("{when}", agoLabel(new Date(at), new Date(now)));
}

export function turnView(turn: Turn, runner: RunnerFacts | undefined, now: number): TurnView {
  if (turn.kind !== "theirs") return turn.kind;
  return ranRecently(turn.activeAt, now) || runnerMovesWork(runner, now) ? "theirs" : "idle";
}

function latest(values: readonly (string | null)[]): string | null {
  let out: string | null = null;
  for (const value of values) if (value !== null && (out === null || Date.parse(value) > Date.parse(out))) out = value;
  return out;
}

const NONE_DETAIL = "Add work to the backlog or run a pipeline. Discover work finds candidates when included; Assign work selects and assigns eligible backlog items.";
const BLOCKED_WHY = "Assign work waits until you clear one.";

function setupSteps(setup: SetupState): SetupStep[] {
  return [
    {
      key: "init",
      title: "Connect the repository",
      detail: `Open the repository in Claude Code or Codex and run ${clientRuntime("claude").init_command} or ${clientRuntime("codex").init_command}.`,
      done: setup.rosterSynced,
    },
    {
      key: "connect",
      title: "Connect this computer",
      detail: "Connect this computer when your browser opens.",
      done: setup.tokenIssued,
    },
    {
      key: "run",
      title: "Run the pipeline in your coding client",
      detail: "Discover work finds candidates when included. Assign work follows the saved selection policy and records why a task and assignee were chosen. The runner follows the nodes and waits at approval gates.",
      done: false,
    },
  ];
}

function countPhrase(n: number, one: string, many: string): string {
  return n === 1 ? one : many.replace("{n}", String(n));
}

export type LineForm = "banner" | "item";

function about(key: string, predicate: string, form: LineForm): string {
  if (form === "banner") return `${key} ${predicate}`;
  const bare = predicate.replace(/^is /, "");
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

const APPROVAL = "is ready for your approval";
const PLAN_REQUEST = "needs a plan request";
const FAILED = "failed acceptance";
const COMMIT = "is waiting for your commit";
const atGate = (gate: string): string => `is waiting ${gateLabel(gate)}`;

function soleMention(items: TurnItem[], to: TurnMention["to"]): TurnMention[] {
  const only = items.length === 1 ? items[0] : undefined;
  return only === undefined ? [] : [{ key: only.key, to }];
}

function mineDetail(pending: TurnItem[]): { detail: string; mentions: TurnMention[] } {
  const gated = pending.filter((i) => i.gate !== null);
  const approvals = gated.filter((i) => i.gate === "before-implement" && i.status === "in_review");
  const proposed = gated.filter((i) => i.gate === "before-plan");
  const named = new Set<TurnItem>([...approvals, ...proposed]);
  const elsewhere = gated.filter((i) => !named.has(i));
  const accepting = pending.filter((i) => i.gate === null && i.acceptanceFailed);
  const handoffs = pending.filter((i) => !i.acceptanceFailed && i.handoff !== null);
  const parts: string[] = [];
  if (approvals.length > 0) {
    parts.push(countPhrase(approvals.length, about(approvals[0]?.key ?? "", APPROVAL, "banner"), "{n} plans are ready for your approval"));
  }
  if (proposed.length > 0) {
    parts.push(countPhrase(proposed.length, about(proposed[0]?.key ?? "", PLAN_REQUEST, "banner"), "{n} items need a plan request"));
  }
  if (elsewhere.length > 0) {
    const first = elsewhere[0];
    parts.push(countPhrase(elsewhere.length, about(first?.key ?? "", atGate(first?.gate ?? ""), "banner"), "{n} items are waiting at a gate"));
  }
  if (accepting.length > 0) {
    parts.push(countPhrase(accepting.length, about(accepting[0]?.key ?? "", FAILED, "banner"), "{n} items failed acceptance"));
  }
  if (handoffs.length > 0) {
    parts.push(countPhrase(handoffs.length, about(handoffs[0]?.key ?? "", COMMIT, "banner"), "{n} items are waiting for your commit"));
  }
  return {
    detail: parts.join(" · "),
    mentions: [
      ...soleMention(approvals, "inbox"), ...soleMention(proposed, "inbox"), ...soleMention(elsewhere, "inbox"),
      ...soleMention(accepting, "failure"), ...soleMention(handoffs, "item"),
    ],
  };
}

function workLine(w: TurnItem, form: LineForm): string {
  if (w.node === "accept") return about(w.key, "is waiting for acceptance", form);
  if (!w.dispatched) return about(w.key, `is waiting for ${w.node === "verify" ? "verification" : dispatcherFor(w.node, w.agent)}`, form);
  const it = form === "banner" ? w.key : "it";
  switch (w.node) {
    case "plan": return form === "banner" ? `${w.agent} is writing the plan for ${w.key}` : `${w.agent} is writing the plan`;
    case "verify": return form === "banner" ? `the plan for ${w.key} is being verified` : "The plan is being verified";
    case "implement": return `${w.agent} is implementing ${it}`;
    default: return `${slotAgent(w.node)} is working on ${it}`;
  }
}

function isProjectSlot(node: string | null): boolean {
  const agent = slotAgent(node);
  return agent !== null && PROJECT_AGENTS.includes(agent);
}

function isPending(i: TurnItem): boolean {
  return i.status !== "on_hold" && (i.gate !== null || i.acceptanceFailed || i.handoff !== null);
}

function isSessionWork(i: TurnItem): boolean {
  return i.status !== "on_hold" && i.gate === null
    && (i.node === "plan" || i.node === "verify" || i.node === "implement" || i.node === "impl-verify" || i.node === "qa" || isProjectSlot(i.node) || (i.node === "accept" && isAwaitingAcceptance(i.status, i.accepted)));
}

const NODE_LINE: Record<string, (item: TurnItem) => string> = {
  plan: (i) => `${i.agent} writes the plan`,
  verify: () => "verify the plan",
  implement: (i) => `${i.agent} implements`,
  accept: () => "check the result against the plan",
  "doc-audit": () => "doc-auditor audits",
  scout: () => "feature-scout scouts",
};
export function nextStepLine(item: TurnItem): string | null {
  if (item.status === "on_hold" || item.acceptanceFailed) return null;
  if (item.handoff !== null) {
    return `Commit ${item.handoff.note ?? "the prepared file"}, then continue the pipeline for ${item.key}.`;
  }
  if (item.gate !== null || item.node === null) return null;
  const agent = slotAgent(item.node);
  const line = NODE_LINE[item.node] ?? (agent ? () => `${agent} runs ${item.node}` : undefined);
  return line === undefined ? null : `Continue the pipeline for ${item.key}: ${item.node} — ${line(item)}.`;
}

function nextSteps(items: TurnItem[]): NextStep[] {
  const out: NextStep[] = [];
  for (const item of items) {
    const line = nextStepLine(item);
    if (line !== null) out.push(item.handoff === null
      ? { kind: "continue", key: item.key, line }
      : { kind: "handoff", key: item.key, line, note: item.handoff.note });
  }
  return out;
}

export const WATCH_LINE = `Or leave ${clientRuntime("claude").resume_command} running in that session — it continues ready steps and waits for your gates and commits.`;

export function deriveTurn(items: readonly TurnItem[], setup: SetupState): Turn {
  if (items.length === 0) {
    const steps = setupSteps(setup);
    const firstOpen = steps.findIndex((s) => !s.done);
    return { kind: "setup", steps, current: (firstOpen === -1 ? steps.length - 1 : firstOpen) + 1 };
  }

  const pending = items.filter(isPending);
  const sessionWorkItems = items.filter((i) => !pending.includes(i) && isSessionWork(i));
  const first = pending[0];
  if (first !== undefined) {
    const openCount = items.filter((i) => isOpen(i.status)).length;
    const open: TurnTarget = pendingInboxCount(items.map((i) => ({ status: i.status, gate: i.gate }))) > 0 ? { kind: "inbox" } : { kind: "item", key: first.key };
    return {
      kind: "mine",
      count: pending.length,
      ...mineDetail(pending),
      why: canPropose(openCount) ? null : BLOCKED_WHY,
      next: nextSteps([...pending, ...sessionWorkItems]),
      open,
    };
  }

  if (sessionWorkItems.length > 0) {
    return {
      kind: "theirs",
      detail: sessionWorkItems.map((i) => workLine(i, "banner")).join(" · "),
      mentions: sessionWorkItems.map((i): TurnMention => ({ key: i.key, to: "item" })),
      next: nextSteps(sessionWorkItems),
      activeAt: latest(sessionWorkItems.map((i) => i.activeAt)),
      lastActivity: latest(sessionWorkItems.flatMap((i) => [i.updatedAt, i.activeAt])),
    };
  }

  return { kind: "none", detail: NONE_DETAIL };
}

export type ItemRow = { key: string; status: string; agent: string; acceptedAt: Date | null; updatedAt: Date };

export type ItemExecution = { cursorNode: string | null; handoff: TurnHandoff | null; turnDispatched: boolean; activeAt: Date | null };

export function turnItemOf(row: ItemRow, execution: ItemExecution | undefined, failed: boolean, now: number): TurnItem {
  const at = execution?.cursorNode ?? null;
  const node = at !== null && !isGateId(at) ? at : null;
  return {
    key: row.key,
    status: row.status,
    agent: row.agent,
    accepted: row.acceptedAt !== null,
    acceptanceFailed: isAcceptanceFailed({ status: row.status, accepted: row.acceptedAt !== null, node, hasActiveFailure: failed }),
    handoff: execution?.handoff ?? null,
    gate: openGateOf(row.status, at),
    node,
    dispatched: (execution?.turnDispatched ?? false) && ranRecently(execution?.activeAt ?? null, now),
    activeAt: execution?.activeAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type ProgressLine = { text: string; risk: boolean };

function pendingLine(i: TurnItem): string {
  if (i.gate !== null) {
    if (i.gate === "before-implement" && i.status === "in_review") return about(i.key, APPROVAL, "item");
    return about(i.key, i.gate === "before-plan" ? PLAN_REQUEST : atGate(i.gate), "item");
  }
  return about(i.key, i.acceptanceFailed ? FAILED : COMMIT, "item");
}

export function itemProgressLine(item: TurnItem, acceptedAt: string | null, now: number): ProgressLine | null {
  if (acceptedAt !== null) return { text: agoLabel(new Date(acceptedAt), new Date(now)), risk: false };
  if (item.status === "on_hold") return null;
  if (isPending(item)) return { text: pendingLine(item), risk: item.gate === null && item.acceptanceFailed };
  return isSessionWork(item) ? { text: workLine(item, "item"), risk: false } : null;
}

export function itemNextStep(item: TurnItem): NextStep | null {
  const turn = deriveTurn([item], { tokenIssued: true, rosterSynced: true });
  return turn.kind === "mine" || turn.kind === "theirs" ? turn.next[0] ?? null : null;
}
