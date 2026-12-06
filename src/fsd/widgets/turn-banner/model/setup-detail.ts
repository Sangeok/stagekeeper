import { clientRuntime } from "@harness/shared/execution/client-runtime.mjs";
import type { RuntimeClient } from "./next-step";
import type { SetupStep } from "./turn";

export function formatSetupDetail(step: SetupStep, client: RuntimeClient): string {
  if (client === "codex" && step.key === "run") return `In Codex, say “Start the Stagekeeper pipeline.” ${step.detail}`;
  if (step.key !== "init") return step.detail;
  const clientName = client === "claude" ? "Claude Code" : "Codex";
  return `Open the repository in ${clientName} and run ${clientRuntime(client).init_command}.`;
}
