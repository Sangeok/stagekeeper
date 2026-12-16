import { limitsFor } from "../../shared/plans/limits.mjs";

export const NODE_KINDS = ["propose", "discover-work", "assign-work", "plan", "verify", "implement", "impl-verify", "qa", "accept", "doc-audit", "scout"];

export const REQUIRED_NODES = ["plan", "implement", "accept"];

export const TAIL_NODES = ["doc-audit", "scout"];

export const NODE_AGENT = { propose: "pm", "discover-work": "work-discoverer", "assign-work": "work-assigner", verify: "plan-verifier", "impl-verify": "impl-verifier", qa: "qa-verifier", "doc-audit": "doc-auditor", scout: "feature-scout" };

export const PROJECT_AGENTS = ["doc-auditor", "feature-scout", "work-discoverer"];

export function slotAgent(slot) {
  if (typeof slot !== "string") return null;
  if (Object.hasOwn(NODE_AGENT, slot)) return NODE_AGENT[slot];
  const match = /^(doc-auditor|feature-scout|work-discoverer|discover-work)(?:#([2-9]|[1-9][0-9]+))?$/.exec(slot);
  return match ? match[1] === "discover-work" ? "work-discoverer" : match[1] : null;
}

export const dispatcherFor = (node, itemAgent) =>
  node === "plan" || node === "implement" ? itemAgent : slotAgent(node);

export const isItemNode = (node) => ["plan", "implement", "verify", "impl-verify", "qa"].includes(node);

export function isDevelopmentStep(step) {
  return NODE_KINDS.includes(step) || PROJECT_AGENTS.includes(slotAgent(step));
}

export const DEFAULT_GATES = ["before-plan", "before-implement"];

export function nodeAllowed(plan, kind) {
  const agent = slotAgent(kind);
  return agent === null || limitsFor(plan).agents.includes(agent);
}

export const OPT_IN_NODES = ["scout", "impl-verify", "qa"];

export const STEP_KINDS = NODE_KINDS.filter((k) => !["propose", "scout"].includes(k));

export function defaultGraph(plan) {
  return { nodes: STEP_KINDS.filter((k) => nodeAllowed(plan, k) && !OPT_IN_NODES.includes(k)), gates: [...DEFAULT_GATES] };
}

const ORDER = [
  ["plan", "implement", "anchors must keep the order plan · implement · accept"],
  ["implement", "accept", "anchors must keep the order plan · implement · accept"],
  ["plan", "verify", "verify must be between plan and implement"],
  ["verify", "implement", "verify must be between plan and implement"],
  ["implement", "impl-verify", "impl-verify must be between implement and accept"],
  ["impl-verify", "accept", "impl-verify must be between implement and accept"],
  ["implement", "qa", "qa must be between implement and accept"],
  ["qa", "accept", "qa must be between implement and accept"],
  ["impl-verify", "qa", "impl-verify must come before qa"],
];

const RANK = ["plan", "verify", "implement", "impl-verify", "qa", "accept"];

export function orderReason(nodes) {
  const assign = nodes.indexOf("assign-work");
  if (assign >= 0 && nodes.slice(0, assign).some(node => isItemNode(node) || node === "accept")) return "Assign work must come before steps that need an assigned item.";
  for (const [first, then, reason] of ORDER) {
    const a = nodes.indexOf(first), b = nodes.indexOf(then);
    if (a >= 0 && b >= 0 && a > b) return reason;
  }
  const ranked = nodes.filter((id) => RANK.includes(id));
  for (let i = 1; i < ranked.length; i++) {
    if (RANK.indexOf(ranked[i - 1]) > RANK.indexOf(ranked[i])) return `${ranked[i]} must come before ${ranked[i - 1]}`;
  }
  return null;
}

export function aliasReason(nodes) {
  for (const [alias, agent] of [["doc-audit", "doc-auditor"], ["scout", "feature-scout"]]) {
    const slots = nodes.filter((id) => slotAgent(id) === agent);
    if (slots.includes(alias) && slots.length > 1) return `don't mix ${alias} with ${agent} slots`;
  }
  return null;
}
