import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

const SCHEMA = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8");
const DEFERRED_WITHIN_ONE_PROJECT = new Set([
  "PipelineRun.modelWorkRun",
  "PipelineRun.sourceWorkRun",
  "PipelineRun.continuedFromRun",
  "ModelAttempt.parent",
]);
const REMOVED_WITH_THE_ROW = new Set(["Cascade", "SetNull"]);

function relations(schema) {
  const found = [];
  for (const [, model, body] of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    for (const line of body.split(/\r?\n/)) {
      const field = line.match(/^\s*(\w+)\s+(\w+)\??\s.*@relation\(([^)]*fields:[^)]*)\)/);
      if (field) found.push({ model, field: field[1], parent: field[2], onDelete: field[3].match(/onDelete:\s*(\w+)/)?.[1] ?? "default" });
    }
  }
  return found;
}

function blockingRelations(schema) {
  const all = relations(schema);
  const removed = new Set(["User"]);
  for (let grew = true; grew;) {
    grew = false;
    for (const relation of all) {
      if (removed.has(relation.parent) && !removed.has(relation.model)) { removed.add(relation.model); grew = true; }
    }
  }
  return all
    .filter((relation) => removed.has(relation.parent))
    .filter((relation) => !REMOVED_WITH_THE_ROW.has(relation.onDelete))
    .map((relation) => `${relation.model}.${relation.field}`)
    .filter((name) => !DEFERRED_WITHIN_ONE_PROJECT.has(name));
}

it("deleting a User row removes every row that points to it, directly or through other rows", () => {
  assert.ok(relations(SCHEMA).some((relation) => relation.model === "Project" && relation.parent === "User"));
  assert.deepEqual(blockingRelations(SCHEMA), []);
});

it("names a relation that would refuse or outlive the deletion", () => {
  const restricted = SCHEMA.replace(
    /(model Subscription \{[\s\S]*?references: \[id\]), onDelete: Cascade\)/,
    "$1, onDelete: Restrict)",
  );
  assert.notEqual(restricted, SCHEMA);
  assert.deepEqual(blockingRelations(restricted), ["Subscription.user"]);
  const unstated = SCHEMA.replace(/(model Subscription \{[\s\S]*?references: \[id\]), onDelete: Cascade\)/, "$1)");
  assert.deepEqual(blockingRelations(unstated), ["Subscription.user"]);
});

it("keeps the deletion record free of a relation to User", () => {
  const record = SCHEMA.match(/^model AccountDeletion \{([\s\S]*?)^\}/m)?.[1] ?? "";
  assert.match(record, /githubIdHash/);
  assert.doesNotMatch(record, /@relation|login|userId/);
});
