export const tokenPath = "src/fsd/features/manage-token/api/manage-token.server.ts";
export const backlogPath = "src/fsd/features/edit-backlog/api/edit-backlog.server.ts";
export const pipelinePath = "src/fsd/features/edit-pipeline/api/edit-pipeline.server.ts";
export const reviewPath = "src/fsd/features/review-gate/api/review-gate.server.ts";
export const proposePath = "src/fsd/features/propose-item/api/propose-item.server.ts";

export const guardedActions = [
  { file: tokenPath, name: "issueToken" },
  { file: tokenPath, name: "issueOwnerToken" },
  { file: tokenPath, name: "revokeToken" },
  { file: tokenPath, name: "revokeOwnerToken" },
  { file: tokenPath, name: "renameToken" },
  { file: tokenPath, name: "renameOwnerToken" },
  { file: backlogPath, name: "addBacklogItem" },
  { file: backlogPath, name: "updateBacklogItem" },
  { file: backlogPath, name: "removeBacklogItem" },
  { file: pipelinePath, name: "savePipeline" },
  { file: reviewPath, name: "retryAcceptance" },
  { file: reviewPath, name: "humanTransition" },
  { file: reviewPath, name: "approveGate" },
  { file: reviewPath, name: "discardItem" },
  { file: proposePath, name: "proposeItem" },
] as const;

export type GuardedActionName = (typeof guardedActions)[number]["name"];
