import { isOverBudget } from "@/fsd/entities/board-item";
import { ranRecently } from "@/fsd/entities/pipeline";
import { slotAgent, dispatcherFor, PROJECT_AGENTS } from "@harness/app-core/pipeline/pipeline.mjs";
import { daysBetween } from "@/fsd/shared/lib/relative-time";

type BoardRow = {
  pipelineName?: string;
  agent: string;
  status: string;
  reason: string;
  results: readonly string[];
  proposedOn: Date;
  backlogItem: { key: string };
  gate: string | null;
  node: string | null;
  dispatched: boolean;
  activeAt: Date | null;
  acceptanceFailed?: boolean;
  accepted?: boolean;
  handoff?: boolean;
};
type Tone = "pending" | "active" | "done" | "hold" | "muted" | "risk";

export type ActivityItem = {
  pipelineName: string;
  key: string;
  status: string;
  accepted: boolean;
  line: string;
  overBudget: boolean;
  tone: Tone;
};
export type TeamMember = { agent: string; state: string };
export type Briefing = { activity: ActivityItem[]; team: TeamMember[] };

function dayTag(proposedOn: Date, today: Date): string {
  const days = daysBetween(proposedOn, today);
  if (days === 0) return "";
  return days === 1 ? "1 day" : `${days} days`;
}

export function firstSentence(text: string): string {
  const trimmed = text.trim();
  const match = /^([\s\S]*?[.!?])(\s|$)/.exec(trimmed);
  return match?.[1] ?? trimmed;
}

function summaryLine(row: BoardRow): string {
  const source = row.results.length > 0 ? row.results[row.results.length - 1] : row.reason;
  return firstSentence(source) || row.backlogItem.key;
}

const COMMIT_LINE = "waiting for your commit";

function activityItem(row: BoardRow, today: Date): ActivityItem {
  const item = {
    pipelineName: row.pipelineName ?? "Default",
    key: row.backlogItem.key,
    status: row.status,
    accepted: row.accepted === true,
    overBudget: isOverBudget([row.reason, ...row.results]),
  };
  if (row.acceptanceFailed) return { ...item, line: "failed acceptance", tone: "risk" };
  if (row.handoff === true && row.status !== "on_hold") {
    return { ...item, line: row.node === null ? COMMIT_LINE : `${COMMIT_LINE} · ${row.node}`, tone: "pending" };
  }
  const slot = slotAgent(row.node);
  const isProjectAgentOrVerifier = slot !== null && (PROJECT_AGENTS.includes(slot) || ["qa-verifier", "impl-verifier"].includes(slot));
  if (isProjectAgentOrVerifier && row.status !== "on_hold") {
    return {
      ...item,
      line: `${row.dispatched ? "working: " : "waiting for "}${slot} · ${row.node}`,
      tone: row.dispatched ? "active" : "pending",
    };
  }
  switch (row.status) {
    case "proposed": {
      const days = dayTag(row.proposedOn, today);
      return { ...item, line: "waiting for a plan request" + (days === "" ? "" : ` · ${days}`), tone: "pending" };
    }
    case "in_review": {
      const days = dayTag(row.proposedOn, today);
      return {
        ...item,
        line: days === "" ? "plan submitted · in review" : `plan submitted · proposed ${days} ago`,
        tone: "pending",
      };
    }
    case "planning":
      return row.dispatched
        ? { ...item, line: "writing the plan", tone: "active" }
        : { ...item, line: `waiting for ${row.agent}`, tone: "pending" };
    case "implementing":
      return row.dispatched
        ? { ...item, line: "implementing", tone: "active" }
        : { ...item, line: `waiting for ${row.agent}`, tone: "pending" };
    case "done":
      return { ...item, line: summaryLine(row), tone: "done" };
    case "on_hold":
      return { ...item, line: summaryLine(row), tone: "hold" };
    default:
      return { ...item, line: summaryLine(row), tone: "muted" };
  }
}

function assignmentState(rows: readonly BoardRow[]): string {
  const pending = rows.filter((row) => row.status === "proposed").length;
  return pending > 0 ? `${pending} awaiting your approval` : "No new proposals";
}

function agentState(rows: readonly BoardRow[], working: string): string | null {
  const ready = rows.filter((row) => row.handoff !== true);
  const current = ready.find((row) => row.dispatched);
  if (current) return `${working} ${current.backlogItem.key}`;
  const queued = ready[0];
  if (queued) return `Ready for ${queued.backlogItem.key}`;
  const waiting = rows.find((row) => row.handoff === true);
  return waiting ? `Waiting for your commit on ${waiting.backlogItem.key}` : null;
}

function verifierState(rows: readonly BoardRow[]): string {
  return agentState(rows.filter((row) => row.node === "verify" && row.status !== "on_hold"), "Verifying") ?? "Idle";
}

function workerState(agent: string, rows: readonly BoardRow[]): string {
  const mine = rows.filter((row) => row.agent === agent);
  if (mine.some((row) => row.status === "in_review")) return "Awaiting review";
  const atWorkspaceNode = mine.filter((row) =>
    (row.status === "planning" || row.status === "implementing")
    && (row.node === "plan" || row.node === "implement")
    && dispatcherFor(row.node, row.agent) === agent);
  const state = agentState(atWorkspaceNode, "Working on");
  if (state !== null) return state;
  if (mine.some((row) => row.status === "on_hold")) return "On hold";
  if (mine.some((row) => row.status === "done")) return "Recently done";
  return "Idle";
}

function teamState(agent: string, rows: readonly BoardRow[]): string {
  if (PROJECT_AGENTS.includes(agent) || ["qa-verifier", "impl-verifier"].includes(agent)) {
    const eligible = rows.filter((row) => row.node && dispatcherFor(row.node, row.agent) === agent && row.status !== "on_hold");
    return agentState(eligible, "Working on") ?? "Idle";
  }
  if (agent === "work-assigner") return assignmentState(rows);
  if (agent === "plan-verifier") return verifierState(rows);
  return workerState(agent, rows);
}

export function buildBriefing(
  rows: readonly BoardRow[],
  today: Date,
  roster: readonly string[],
  nodes: readonly string[],
): Briefing {
  const moving = rows.map((row) => ({ ...row, dispatched: row.dispatched && ranRecently(row.activeAt, today.getTime()) }));
  const gateItems: ActivityItem[] = [];
  const otherItems: ActivityItem[] = [];
  for (const row of moving) {
    const item = activityItem(row, today);
    if (row.gate !== null) gateItems.push(item);
    else otherItems.push(item);
  }
  const agentsOf = (kind: string): readonly string[] => {
    if (kind === "plan" || kind === "implement") return roster;
    const agent = slotAgent(kind);
    return agent !== null ? [agent] : [];
  };
  const team = [...new Set(nodes.filter(kind => kind !== "propose").flatMap(agentsOf))].map((agent) => ({ agent, state: teamState(agent, moving) }));
  return { activity: [...gateItems, ...otherItems], team };
}
