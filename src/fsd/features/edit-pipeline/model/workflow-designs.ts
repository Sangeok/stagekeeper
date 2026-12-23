type WorkflowDesign = Readonly<{
  id: string;
  title: string;
  purpose: string;
  inputs: string;
  output: string;
  access: string;
  tags: readonly string[];
  steps: readonly string[];
  ifReturned: string;
}>;

const designs: readonly WorkflowDesign[] = [
  {
    id: "release-announcement", title: "Prepare a release announcement",
    purpose: "Explain an approved product change to customers.",
    inputs: "Approved release changes, intended audience, and brand guidance",
    output: "An approved announcement ready to export",
    access: "Read the supplied material and write a local draft. No account may publish it.",
    tags: ["marketing", "launch", "copy"],
    steps: [
      "Select claims supported by the release evidence.",
      "Write a draft for the intended audience.",
      "Check each claim against its source and review the brand language.",
      "Ask the owner to approve this draft revision.",
      "Export the approved revision without posting it.",
    ],
    ifReturned: "Send unsupported claims back to drafting. If the draft changes, ask for approval again.",
  },
  {
    id: "design-handoff", title: "Prepare a design handoff",
    purpose: "Give implementation owners a clear, reviewed design.",
    inputs: "Screen drafts, requirements, and brand guidance",
    output: "Approved screen specifications and assets",
    access: "Read the supplied designs and export a local bundle. No source code is changed.",
    tags: ["design", "handover", "accessibility"],
    steps: [
      "Match the screen drafts to the requirements.",
      "Check keyboard access and loading, empty, and error states.",
      "Ask the owner to approve the reviewed design revision.",
      "Export that revision and its assets for handoff.",
    ],
    ifReturned: "Return missing states to design. Review the changed screens before approving a new revision.",
  },
];

export function matchingWorkflowDesigns(query: string): readonly WorkflowDesign[] {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return designs.filter(design => {
    const summary = [design.title, design.purpose, design.inputs, design.output, ...design.tags].join(" ").toLowerCase();
    return terms.every(term => summary.includes(term));
  });
}
