import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { it } from "node:test";
import { manifestEntries } from "./fixtures/action-manifest";
import { readClientManifests } from "./fixtures/client-manifest";

const detailPath = "src/fsd/pages/board-item/api/board-item-page.server.ts";
const backlogPath = "src/fsd/pages/project-backlog/api/project-backlog-page.server.ts";

it("fresh page loaders and test helpers never become Actions or client references", () => {
  const forbidden = [detailPath, backlogPath, "src/fsd/shared/lib/testing/app-router.ts", "src/fsd/shared/lib/testing/index.ts"];
  for (const path of forbidden) assert.ok(existsSync(path), path);
  for (const entry of manifestEntries()) for (const path of forbidden) assert.ok(!entry.filename?.replaceAll("\\", "/").endsWith(path));
  const routes: Record<string, string> = JSON.parse(readFileSync(".next/server/app-paths-manifest.json", "utf8"));
  for (const route of ["/(app)/p/[slug]/items/[key]/page", "/(app)/p/[slug]/backlog/page", "/(app)/p/[slug]/pipeline/page"]) assert.equal(typeof routes[route], "string");
  const manifests = readClientManifests(); assert.ok(manifests.length > 0);
  for (const name of manifests.flatMap(manifest => manifest.modules)) for (const path of forbidden) assert.ok(!name.replaceAll("\\", "/").includes(path));
});
