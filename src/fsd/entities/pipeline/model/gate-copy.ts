import { gateKind, slotAgent } from "@harness/app-core/pipeline/pipeline.mjs";
import { gateLabel } from "./labels";

export type GateApproval = "inbox" | "run";

const GATE_COPY: Record<string, { label: string; hint: string }> = {
  "before-discover-work": { label: "Continue to work discovery", hint: "work-discoverer finds new work and adds it to the backlog with supporting evidence." },
  "before-assign-work": { label: "Continue to work assignment", hint: "work-assigner picks a backlog item and puts it on the board." },
  "before-plan": { label: "Request plan", hint: "Requesting lets dev write a plan. Then continue in your coding client. Nothing changes in the code yet." },
  "before-verify": { label: "Continue to verification", hint: "The main loop verifies the plan; plan-verifier runs an independent pass." },
  "before-implement": { label: "Approve implementation", hint: "Approving lets dev change code. Then continue in your coding client." },
  "before-accept": { label: "Continue to acceptance", hint: "The main loop reproduces the five acceptance checks." },
  "before-impl-verify": { label: "Continue to implementation check", hint: "impl-verifier re-reads the change in a fresh context and checks that the tests catch it." },
  "before-qa": { label: "Continue to QA", hint: "qa-verifier tests the implemented user flows in the configured test environment." },
  "before-doc-audit": { label: "Continue to doc audit", hint: "doc-auditor checks whether the docs still match the code." },
  "before-scout": { label: "Continue to scouting", hint: "feature-scout researches outside and proposes features." },
};

export function gateCopyId(gate: string): string {
  if (GATE_COPY[gate]) return gate;
  const agent = slotAgent(gateKind(gate));
  return agent === "doc-auditor" ? "before-doc-audit" : agent === "feature-scout" ? "before-scout" : agent === "work-discoverer" ? "before-discover-work" : gate;
}
export function gateActionLabel(gate: string): string {
  return GATE_COPY[gateCopyId(gate)]?.label ?? `Move past ${gate}`;
}
export function gateActionHint(gate: string): string {
  return GATE_COPY[gateCopyId(gate)]?.hint ?? "Then continue in your coding client.";
}
export function gateTooltip(gate: string, approval: GateApproval = "inbox"): string {
  if (approval === "run") return `The run waits here until you press Approve ${gateLabel(gate)} in this pipeline's Run panel. ${gateActionHint(gate)}`;
  return `The item waits here until you press ${gateActionLabel(gate)} in the Inbox. ${gateActionHint(gate)}`;
}
