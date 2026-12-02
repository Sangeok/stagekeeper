import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { guardedActions } from "../server/fixtures/guarded-actions";
import { assertActions, manifestEntries } from "./fixtures/action-manifest";

const guardPath = "src/server/auth/guard.ts";

it("fresh build keeps every guarded Action registered and the guard private", () => {
  for (const file of new Set(guardedActions.map(target => target.file))) assertActions(file, guardedActions.filter(target => target.file === file).map(target => target.name));
  assert.ok(existsSync(guardPath), guardPath);
  assert.equal(manifestEntries().filter(entry => entry.filename?.replaceAll("\\", "/").endsWith(guardPath)).length, 0);
});
