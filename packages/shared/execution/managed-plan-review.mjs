export const MANAGED_PLAN_HANDOFF = [
  "Read the submitted plan at the current planCommit and select the checks this item needs from docs/plans/verification-paths.md.",
  "Run your own review using the supplied verifier instructions. Keep any working notes under the scratch directory in the briefing. The managed runner records the repository round log when placing the item on hold.",
  "When the main loop provides resident_review_decide, record request-verification, revise-plan or blocked for this planCommit and follow the tool result. For request-verification, supply the selected nonempty requiredVerificationPaths.",
  "On runners with only the individual actions, use resident_plan_submit for a fixable defect and review the new commit, resident_dispatch with the item key and requiredVerificationPaths for a clean review needing an independent pass, or board_transition to on_hold with the owner's reason when review cannot proceed.",
  "Keep prior review conclusions private to the main loop. The helper supplies the committed plan and the selected paths to plan-verifier.",
].join(" ");
