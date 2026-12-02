import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { readActionRegistry, resolveActionId } from "./fixtures/action-manifest";

const loaderPath = "src/fsd/features/manage-project-connection/api/manage-project-connection.server.ts";
const adapterPath = "src/fsd/features/manage-project-connection/api/project-connection-actions.server.ts";

it("the fresh build exposes both named mutations and no remote loader", () => {
  assert.ok(existsSync(loaderPath), loaderPath);
  const entries = readActionRegistry(".next/server/server-reference-manifest.json");
  assert.ok(!entries.some(entry => entry.filename?.endsWith(loaderPath)));
  const actions = entries.filter(entry => entry.filename?.endsWith(adapterPath));
  assert.deepEqual(actions.map(entry => entry.exportedName).sort(), ["disconnectRepository", "reconnectRepository"]);
  for (const exportName of ["disconnectRepository", "reconnectRepository"]) {
    assert.ok(resolveActionId(entries, { sourcePath: adapterPath, exportName, runtime: "node" }));
  }
});
