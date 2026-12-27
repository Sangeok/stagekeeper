import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { forbiddenFiles } from "../../.github/actions/post-merge-auto-fix/fix.mjs";

test("an automatic fix cannot change any code copied into or validating a native installation", () => {
  const prefix = "scripts/rehearsals/client-init/native-arm/";
  const folder = new URL("../../" + prefix, import.meta.url);
  const files = readdirSync(folder).filter(name => /\.(mjs|sh)$/.test(name)).map(name => prefix + name);
  files.push("scripts/rehearsals/client-init/resolve-previous.mjs");
  assert.ok(files.includes(prefix + "tcp-port.mjs"));
  assert.ok(files.includes(prefix + "validate.mjs"));
  assert.deepEqual(forbiddenFiles(files), files);
});
