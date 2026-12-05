import assert from "node:assert/strict";
import { it } from "node:test";
import { connectionControlKey, DISCONNECT_NOTICE, reconnectBlock, reconnectCapReason, reconnectNotice, type ProjectConnectionSummary } from "./project-connection-state";

it("blocks reconnect without a free slot and permits it below the plan limit", () => {
  const model: ProjectConnectionSummary = { plan: "free", limit: 1, version: 2, connectedCount: 1 };
  assert.equal(reconnectBlock(model), "No free slot. The Free plan allows 1 connected repository.");
  assert.equal(reconnectBlock({ ...model, plan: "pro", limit: 5, connectedCount: 6 }), "No free slot. The Pro plan allows 5 connected repositories.");
  assert.equal(reconnectBlock({ ...model, connectedCount: 0 }), null);
  assert.equal(reconnectBlock({ ...model, plan: "max", limit: null, connectedCount: 40 }), null);
});

it("explains a server-side reconnect cap with the same slot sentence", () => {
  assert.equal(reconnectCapReason("free", 1), "No free slot. The Free plan allows 1 connected repository. Disconnect another repository first.");
  assert.equal(reconnectCapReason("pro", 5), "No free slot. The Pro plan allows 5 connected repositories. Disconnect another repository first.");
});

it("explains disconnect and reconnect by the project and its history, without naming tokens", () => {
  assert.equal(DISCONNECT_NOTICE, "The project and its history stay read only. Reconnect the repository to restore them.");
  assert.equal(reconnectNotice({ connectedCount: 1, limit: 1 }), "1 / 1 connected. Reconnect this project with its preserved data, settings, and history.");
  assert.equal(reconnectNotice({ connectedCount: 3, limit: null }), "3 / unlimited connected. Reconnect this project with its preserved data, settings, and history.");
  for (const text of [DISCONNECT_NOTICE, reconnectNotice({ connectedCount: 0, limit: 5 })]) assert.doesNotMatch(text, /token|hs_|ho_|hu_/i);
});

it("invalidates a confirmation when its target, version or plan changes", () => {
  const model: ProjectConnectionSummary = { plan: "free", limit: 1, version: 2, connectedCount: 0 };
  const key = connectionControlKey("a", model);
  for (const changed of [{ ...model, version: 3 }, { ...model, plan: "pro" as const }]) assert.notEqual(connectionControlKey("a", changed), key);
  assert.notEqual(connectionControlKey("b", model), key);
});
