export const MANAGED_PLAN_HANDOFF = [
  "Read the submitted plan at the current planCommit and select the checks this item needs from docs/plans/verification-paths.md.",
  "Run your own review using the supplied verifier instructions. Keep any working notes under the scratch directory in the briefing. The managed runner records the repository round log when placing the item on hold.",
  "If you find a defect, revise the plan with resident_plan_submit and review the new commit.",
  "Once your review is clean and the commit still needs an independent pass, call resident_dispatch in the same turn with the item key and requiredVerificationPaths, a nonempty array of the selected checks.",
  "Keep prior review conclusions private to the main loop. The helper supplies the committed plan and the selected paths to plan-verifier.",
].join(" ");
