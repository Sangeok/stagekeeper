import type { StepContract, StepContractRef, StepRegistry } from "@harness/app-core/pipeline/step-contract";

type StepEntry = Readonly<{
  runId: string;
  entryId: string;
  receipt: number;
  inputRevision: string | null;
}>;

type StepSnapshot = Readonly<{
  entry: StepEntry;
  step: StepContractRef;
  phase: "ready" | "waiting" | "closed";
  input: unknown;
  currentInputRevision: string | null;
}>;

type StepOutcome =
  | { status: "completed"; result: unknown }
  | { status: "waiting" | "failed" | "blocked"; reason: string };

type WriteRefusal = "stale-entry" | "stale-input" | "permission-denied" | "decision-required";
type StepRefusal = WriteRefusal | "unsupported-contract" | "invalid-input" | "invalid-result" | "adapter-failed";

type StepExecutionResult =
  | { status: "recorded"; outcome: StepOutcome }
  | { status: "rejected"; reason: StepRefusal };

type StepExecution = {
  read(runId: string): Promise<StepSnapshot | undefined>;
  allows(snapshot: StepSnapshot, capabilities: readonly string[]): Promise<boolean>;
  perform(snapshot: StepSnapshot): Promise<unknown>;
  record(entry: StepEntry, capabilities: readonly string[], outcome: StepOutcome): Promise<"recorded" | WriteRefusal>;
};

function equalEntry(a: StepEntry, b: StepEntry) {
  return a.runId === b.runId && a.entryId === b.entryId && a.receipt === b.receipt && a.inputRevision === b.inputRevision;
}

function parseOutcome(value: unknown, contract: StepContract, input: unknown): StepOutcome | null {
  if (!value || typeof value !== "object" || !("status" in value)) return null;
  if (value.status === "completed" && "result" in value && contract.acceptsResult(value.result, input)) {
    return { status: "completed", result: value.result };
  }
  if ((value.status === "blocked" || value.status === "failed" || (value.status === "waiting" && contract.resumable))
    && "reason" in value && typeof value.reason === "string" && value.reason.trim()) {
    return { status: value.status, reason: value.reason };
  }
  return null;
}

const rejected = (reason: StepRefusal): StepExecutionResult => ({ status: "rejected", reason });

export async function executeStep(registry: StepRegistry, service: StepExecution, entry: StepEntry): Promise<StepExecutionResult> {
  const snapshot = await service.read(entry.runId);
  if (!snapshot || snapshot.phase === "closed" || !equalEntry(snapshot.entry, entry)) return rejected("stale-entry");
  const contract = registry.resolve(snapshot.step);
  if (!contract || (snapshot.phase === "waiting" && !contract.resumable)) return rejected("unsupported-contract");
  if (snapshot.currentInputRevision !== entry.inputRevision) return rejected("stale-input");
  if (!(await service.allows(snapshot, contract.capabilities))) return rejected("permission-denied");
  if (!contract.acceptsInput(snapshot.input)) return rejected("invalid-input");

  let result: unknown;
  try { result = await service.perform(snapshot); }
  catch { return rejected("adapter-failed"); }
  const outcome = parseOutcome(result, contract, snapshot.input);
  if (!outcome) return rejected("invalid-result");

  const write = await service.record(entry, contract.capabilities, outcome);
  return write === "recorded" ? { status: "recorded", outcome } : rejected(write);
}
