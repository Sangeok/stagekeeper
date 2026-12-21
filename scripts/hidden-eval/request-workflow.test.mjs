import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RECORDED, REQUEST_WORKFLOW } from "./paths.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const request = fs.readFileSync(path.join(root, REQUEST_WORKFLOW), "utf8");
const hiddenRun = fs.readFileSync(path.join(root, "scripts/hidden-eval/workflows/hidden-run.yml"), "utf8");
const watch = fs.readFileSync(path.join(root, "scripts/hidden-eval/workflows/watch.yml"), "utf8");

const tokenPermissions = workflow =>
  Object.fromEntries(
    workflow
      .split("- uses: actions/create-github-app-token@")
      .slice(1)
      .map(step => {
        const block = step.split("\n      - ")[0];
        const id = block.match(/^ {8}id: (\w+)$/m)[1];
        const permissions = Object.fromEntries([...block.matchAll(/^ {10}permission-([\w-]+): (\w+)$/gm)].map(match => [match[1], match[2]]));
        return [id, permissions];
      }),
  );

test("the request workflow runs on exactly the guarded and recorded paths", () => {
  const block = request.split("paths:\n")[1].split("\n\n")[0];
  const globs = block.split("\n").map(line => line.trim().replace(/^- "(.*)"$/, "$1"));
  assert.deepEqual(globs, RECORDED.map(entry => (entry.endsWith("/") ? entry + "**" : entry)));
});

test("the request workflow sends the inputs the hidden run reads", () => {
  const inputs = [...hiddenRun.split("inputs:\n")[1].split("\npermissions:")[0].matchAll(/^ {6}(\w+):$/gm)].map(match => match[1]);
  const sent = [...request.matchAll(/-f "inputs\[(\w+)\]=/g)].map(match => match[1]);
  assert.deepEqual(sent, inputs);
  assert.match(request, /-f "inputs\[mode\]=test" /);
  assert.match(request, /actions\/workflows\/run\.yml\/dispatches" -f ref=main /);
  assert.match(request, /"inputs\[request_run\]=\$REQUEST_RUN"/);
  assert.match(request, /REQUEST_RUN: \$\{\{ github\.run_id \}\}/);
  assert.match(request, /head\.repo\.full_name == github\.repository/);
});

test("every app token asks only for what its repositories need", () => {
  const stagekeeperRead = { contents: "read", actions: "read" };
  assert.deepEqual(tokenPermissions(hiddenRun), {
    stagekeeper: { statuses: "write", "pull-requests": "write", ...stagekeeperRead },
    watch: { contents: "write", issues: "write" },
  });
  assert.deepEqual(tokenPermissions(watch), {
    stagekeeper: { statuses: "write", "pull-requests": "read", ...stagekeeperRead },
    own: { contents: "write", issues: "write", actions: "write" },
  });
});
