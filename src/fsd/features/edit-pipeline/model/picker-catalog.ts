import { slotAgent } from "@harness/app-core/pipeline/pipeline.mjs";

export const PICKER_PAGE_SIZE = 10;
const purposes = {
  discover: "Find work",
  prepare: "Prepare work",
  build: "Implement work",
  review: "Review results",
  approve: "Require approval",
  finish: "Finish work",
} as const;

export type PickerPurpose = keyof typeof purposes;
type StepDetails = { purpose: PickerPurpose; output: string; runHint?: string; aliases: readonly string[] };
export const gateDetails: StepDetails = {
  purpose: "approve", output: "Pause for the owner’s approval before the next step.", aliases: ["approval", "gate", "human review"],
};

const stageDetails: Partial<Record<string, StepDetails>> = {
  "work-discoverer": { purpose: "discover", output: "New backlog items with supporting evidence.", aliases: ["discover", "backlog", "scout"] },
  "feature-scout": { purpose: "discover", output: "New backlog items with supporting evidence.", aliases: ["discover", "backlog", "scout"] },
  "assign-work": { purpose: "prepare", output: "Selected backlog work with an assigned agent.", aliases: ["select work", "assign agent"] },
  plan: { purpose: "prepare", output: "A plan for the assigned work.", aliases: ["outline", "requirements"] },
  implement: { purpose: "build", output: "Changes for the assigned work.", aliases: ["build", "implementation", "make changes"] },
  verify: { purpose: "prepare", output: "Findings about the plan before implementation.", aliases: ["plan check", "plan review"] },
  "impl-verify": { purpose: "review", output: "Findings on the implementation and the regression tests promised in the plan.", aliases: ["implementation review", "conformance", "requirements", "regression tests"] },
  qa: { purpose: "review", output: "Browser results with evidence of how the implementation behaves.", runHint: "Before running QA, set the test environment and required scenarios in harness.json.", aliases: ["quality assurance", "behavior check", "test results", "check behavior"] },
  "doc-auditor": { purpose: "review", output: "Findings on documentation that needs updating.", aliases: ["documentation", "docs review", "handbook"] },
  accept: { purpose: "finish", output: "An acceptance result for the completed work.", aliases: ["acceptance", "handoff"] },
};

export function pickerStepDetails(id: string): StepDetails | undefined {
  const key = Object.hasOwn(stageDetails, id) ? id : slotAgent(id);
  return key !== null && Object.hasOwn(stageDetails, key) ? stageDetails[key] : undefined;
}

export function preferredPickerPurpose(before: string | null, previous: string | undefined): PickerPurpose | undefined {
  if (before === "accept" || before === "qa" || before === "impl-verify" || previous === "implement") return "review";
  if (before === "implement" || before === "verify") return "prepare";
  if (before === "plan" || previous === undefined && before === null) return "discover";
  return undefined;
}

export type PickerEntry = {
  id: string;
  title: string;
  label: string;
  kind: "step" | "pipeline";
  purposes: readonly PickerPurpose[];
  terms: readonly string[];
  available: boolean;
};

export function pickerPurposes(entries: readonly PickerEntry[], preferred: PickerPurpose | undefined) {
  const available = new Set(entries.flatMap(entry => entry.purposes));
  const ordered = Object.entries(purposes) as [PickerPurpose, string][];
  return ordered.filter(([id]) => available.has(id)).sort(([left], [right]) => Number(right === preferred) - Number(left === preferred));
}

const normalize = (text: string): string => text.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");

export function selectPickerEntries<T extends PickerEntry>(
  entries: readonly T[],
  filters: { query: string; purpose: PickerPurpose | ""; kind: PickerEntry["kind"] | ""; preferred?: PickerPurpose },
): T[] {
  const query = normalize(filters.query);
  const words = query.split(" ").filter(Boolean);
  return entries.flatMap(entry => {
    if (filters.kind && entry.kind !== filters.kind || filters.purpose && !entry.purposes.includes(filters.purpose)) return [];
    const name = normalize(entry.title);
    const text = normalize([entry.title, entry.label, ...entry.terms, ...entry.purposes.map(id => purposes[id])].join(" "));
    return words.every(word => text.includes(word)) ? [{ entry, exact: query !== "" && name === query }] : [];
  }).sort((left, right) =>
    Number(right.exact) - Number(left.exact) ||
    Number(right.entry.available) - Number(left.entry.available) ||
    Number(filters.preferred !== undefined && right.entry.purposes.includes(filters.preferred)) -
    Number(filters.preferred !== undefined && left.entry.purposes.includes(filters.preferred))
  ).map(({ entry }) => entry);
}
