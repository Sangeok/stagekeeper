import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { expand, refStep } from "./pipeline.mjs";
import { legacySlotId, validModelPolicy } from "./model-policy.mjs";

it("binds an override to an included occurrence and rejects replacement of that occurrence", () => {
  const ref = refStep("checks");
  const childSlot = randomUUID(), parentSlot = randomUUID(), path = parentSlot + "/" + childSlot;
  const claude = { client: "claude", model: "opus" }, codex = { client: "codex", model: "model-a" };
  const child = { steps: ["doc-auditor"], gates: [], modelPolicy: {
    version: 1, slots: { "doc-auditor": childSlot }, workflow: claude, overrides: { [childSlot]: claude },
  } };
  const parent = { steps: [ref], gates: [], modelPolicy: {
    version: 1, slots: { [ref]: parentSlot }, workflow: codex, overrides: { [path]: codex },
  } };
  assert.deepEqual(expand("release", { release: parent, checks: child }).graph.modelRouting,
    { workflow: codex, roles: { "doc-auditor": { path, target: codex } } });
  assert.deepEqual(expand("checks", { checks: child }).graph.modelRouting.roles["doc-auditor"].target, claude);
  const replacement = { ...child, modelPolicy: { ...child.modelPolicy, slots: { "doc-auditor": randomUUID() }, overrides: {} } };
  assert.equal(expand("release", { release: parent, checks: replacement }).ok, false) ;
});

it("accepts a normalized legacy occurrence and rejects an override for the main loop", () => {
  const oldId = legacySlotId("project-a", "scout");
  const policy = { version: 1, slots: { "feature-scout": oldId }, workflow: null, overrides: {} };
  assert.ok(validModelPolicy(policy, ["feature-scout"], "project-a"));
  assert.equal(validModelPolicy(policy, ["feature-scout"], "other-project"), false);
  const id = randomUUID(), value = { ...policy, slots: { accept: id }, overrides: { [id]: { client: "codex", model: null } } };
  assert.equal(expand("release", { release: { steps: ["accept"], gates: [], modelPolicy: value } }).ok, false) ;
});
