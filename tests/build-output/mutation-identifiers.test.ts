import { it } from "node:test";
import { assertActions } from "./fixtures/action-manifest";

const devicePath = "src/fsd/features/manage-device/api/manage-device.server.ts";
const connectPath = "src/fsd/features/connect-device/api/connect-device.server.ts";
const backlogPath = "src/fsd/features/edit-backlog/api/edit-backlog.server.ts";

it("fresh build exposes the guarded mutation exports", () => {
  assertActions(devicePath, ["disconnectDevice", "renameDevice", "setSessionApprovals"]);
  assertActions(connectPath, ["findConnectRequest", "decideConnectRequest"]);
  assertActions(backlogPath, ["updateBacklogItem", "removeBacklogItem"]);
});
