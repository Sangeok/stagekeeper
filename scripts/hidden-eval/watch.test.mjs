import assert from "node:assert/strict";
import test from "node:test";
import { forgedStatuses, inProgress, rewritten, runGaps, unaccepted } from "./watch.mjs";

const APP = "hidden-eval[bot]";

test("a hidden-eval status the app did not create is forged", () => {
  const statuses = [
    { id: 1, context: "hidden-eval", creator: { login: APP } },
    { id: 2, context: "hidden-eval", creator: { login: "Sangeok" } },
    { id: 3, context: "test-changes", creator: { login: "Sangeok" } },
  ];

  assert.deepEqual(forgedStatuses(statuses, APP).map(status => status.id), [2]);
});

test("guarded content on a branch is accepted only by its hash, whatever the merge method", () => {
  const accepted = { "prompt.md": ["h1"], "evaluate.mjs": ["e1"] };

  assert.deepEqual(unaccepted({ "prompt.md": "h1", "evaluate.mjs": "e1", "coverage.mjs": null }, accepted), []);
  assert.deepEqual(unaccepted({ "prompt.md": "h2", "evaluate.mjs": "e1" }, accepted), [{ file: "prompt.md", hash: "h2" }]);
});

test("history counts as rewritten when the old tip is gone or not an ancestor", () => {
  assert.equal(rewritten({ status: "ahead" }), false);
  assert.equal(rewritten({ status: "identical" }), false);
  assert.equal(rewritten({ status: "diverged" }), true);
  assert.equal(rewritten({ status: "behind" }), true);
  assert.equal(rewritten(null), true);
});

test("a successful request without its hidden run, and a cancelled hidden run, are gaps", () => {
  const requestRuns = [
    { id: 10, conclusion: "success", updated_at: "2026-12-10T01:00:00Z" },
    { id: 11, conclusion: "success", updated_at: "2026-12-10T01:00:00Z" },
    { id: 12, conclusion: "failure", updated_at: "2026-12-10T01:00:00Z" },
    { id: 13, conclusion: "success", updated_at: "2026-12-10T02:59:00Z" },
  ];
  const hiddenRuns = [
    { id: 20, status: "completed", conclusion: "success", display_title: "hidden-eval test pr-7 sha-abc request-10" },
    { id: 21, status: "completed", conclusion: "cancelled", display_title: "hidden-eval test pr-8 sha-def request-110" },
  ];

  assert.deepEqual(runGaps({ requestRuns, hiddenRuns, before: "2026-12-10T02:45:00Z" }), { missing: [11], cancelled: [21] });
});

test("a pull request head with an unfinished hidden run is in progress", () => {
  const hiddenRuns = [{ status: "queued", display_title: "hidden-eval test pr-7 sha-abc request-" }, { status: "completed", display_title: "hidden-eval test pr-8 sha-def request-" }];

  assert.equal(inProgress(hiddenRuns, "abc"), true);
  assert.equal(inProgress(hiddenRuns, "def"), false);
});
