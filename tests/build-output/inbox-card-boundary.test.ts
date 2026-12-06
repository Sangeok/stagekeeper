import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { assertActions, manifestEntries } from "./fixtures/action-manifest";
import { readClientManifests } from "./fixtures/client-manifest";

const read = (path: string) => readFileSync(path, "utf8");

it("fresh Action registry contains all mutations and no display, loader, composition or schema modules", () => {
  assertActions("src/fsd/features/review-gate/api/review-gate.server.ts", ["retryAcceptance", "humanTransition", "approveGate", "discardItem"]);
  assertActions("src/fsd/features/propose-item/api/propose-item.server.ts", ["proposeItem"]);
  const forbidden = /device-table|project-inbox-page|connected-devices-page|connect-device-page|connect-request|review-gate-input|propose-input|project-connection-input|select-project-input|reopen-actions-boundary|project-board\.server|project-history\.server|inbox-data\.server/;
  for (const entry of manifestEntries()) assert.doesNotMatch(entry.filename ?? "", forbidden);
  const selection = manifestEntries().filter(entry => entry.filename?.replaceAll("\\", "/").endsWith("src/fsd/features/select-project-for-use/api/select-project-for-use.server.ts"));
  assert.equal(selection.length, 1);
  assert.ok(selection[0].exportedName?.startsWith("$$RSC_SERVER_ACTION_"));
});

it("checks the fresh inbox client-reference manifest when explicitly run after build", () => {
  const manifests = readClientManifests();
  assert.ok(manifests.length > 0, "fresh client manifests are required");
  const allModules = manifests.flatMap(manifest => manifest.modules);
  assert.ok(!allModules.some(name => /[\\/](device-table|project-inbox-page|connected-devices-page|connect-device-page)\.tsx$/.test(name)));
  assert.ok(allModules.some(name => name.includes("rename-device-form.tsx")));
  assert.ok(allModules.some(name => name.includes("connect-device-form.tsx")));
  for (const removed of ["src/fsd/features/manage-token", "src/fsd/features/manage-user-token", "src/fsd/entities/project-token", "src/fsd/pages/user-tokens", "src/app/(app)/settings/tokens"]) assert.equal(existsSync(removed), false, removed);
  const routes = JSON.parse(read(".next/server/app-paths-manifest.json"));
  for (const route of ["/page", "/(app)/p/[slug]/page", "/(app)/p/[slug]/backlog/page", "/(app)/p/[slug]/inbox/page", "/(app)/p/[slug]/items/[key]/page", "/(app)/settings/devices/page", "/(app)/connect/page", "/(app)/p/new/page"]) { assert.equal(typeof routes[route], "string", route); assert.ok(existsSync(join(".next/server", routes[route]))); }
  assert.equal(existsSync("app"), false);
  const inbox = manifests.find(manifest => manifest.path.replaceAll("\\", "/").includes("/(app)/p/[slug]/inbox/")); assert.ok(inbox);
  const modules = inbox.modules;
  assert.ok(modules.some(name => name.includes("inbox-card-controls.tsx")));
  assert.ok(modules.some(name => name.includes("inbox-card-boundary.tsx")));
  assert.ok(modules.some(name => name.includes("gate-card-lock.tsx")));
  assert.ok(!modules.some(name => /[\\/]inbox-card\.tsx$/.test(name)));
  const actions = JSON.parse(read(".next/server/server-reference-manifest.json")) as { node: Record<string, { filename?: string }> };
  assert.ok(!Object.values(actions.node).some(action => /(?:owner-gate|inbox-card)\.tsx?$/.test(action.filename ?? "")));
});
