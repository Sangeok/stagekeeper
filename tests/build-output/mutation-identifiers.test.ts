import { it } from "node:test";
import { assertActions } from "./fixtures/action-manifest";

const projectPath = "src/fsd/features/manage-token/api/manage-token.server.ts";
const userPath = "src/fsd/features/manage-user-token/api/manage-user-token.server.ts";
const backlogPath = "src/fsd/features/edit-backlog/api/edit-backlog.server.ts";

it("fresh build exposes the guarded eight mutation exports", () => {
  assertActions(projectPath, ["revokeToken", "revokeOwnerToken", "renameToken", "renameOwnerToken"]);
  assertActions(userPath, ["revokeUserToken", "renameUserToken"]);
  assertActions(backlogPath, ["updateBacklogItem", "removeBacklogItem"]);
});
