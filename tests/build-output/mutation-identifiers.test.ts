import { it } from "node:test";
import { assertActions } from "./fixtures/action-manifest";

const userPath = "src/fsd/features/manage-user-token/api/manage-user-token.server.ts";
const backlogPath = "src/fsd/features/edit-backlog/api/edit-backlog.server.ts";

it("fresh build exposes the guarded mutation exports", () => {
  assertActions(userPath, ["revokeUserToken", "renameUserToken", "setSessionApprovals"]);
  assertActions(backlogPath, ["updateBacklogItem", "removeBacklogItem"]);
});
