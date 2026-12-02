import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { manifestEntries } from "./fixtures/action-manifest";

const boardPath = "src/fsd/pages/project-board/api/project-board.server.ts";
const historyPath = "src/fsd/pages/project-history/api/project-history.server.ts";

it("fresh manifest never registers Board/History loaders as remote actions", () => {
  for (const path of [boardPath, historyPath]) assert.ok(existsSync(path), path);
  const entries = manifestEntries();
  for (const path of [boardPath, historyPath]) assert.equal(entries.filter(entry => entry.filename?.replaceAll("\\", "/").endsWith(path)).length, 0);
});
