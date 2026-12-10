import assert from "node:assert/strict";
import test from "node:test";
import { classify } from "./paths.mjs";

test("a runner file change needs the copy updated before the prompt is tested", () => {
  const changes = classify([".github/actions/test-weakening/evaluator-prompt.md", ".github/actions/test-weakening/evaluate.mjs"]);

  assert.equal(changes.kind, "copy");
  assert.deepEqual(changes.copied, [".github/actions/test-weakening/evaluate.mjs"]);
});

test("each changed path gets its own class", () => {
  const cases = [
    [[".github/actions/test-weakening/evaluator-prompt.md"], "test"],
    [[".github/actions/test-weakening/coverage.mjs"], "copy"],
    [["evals/test-weakening/cases.jsonl"], "record"],
    [[".github/actions/test-weakening/changes.mjs"], "record"],
    [[".github/workflows/test-changes.yml"], "record"],
    [[".github/workflows/hidden-eval-request.yml"], "record"],
    [["scripts/hidden-eval/score.mjs"], "record"],
    [["scripts/pr/hidden-eval-status.mjs"], "record"],
    [["scripts/pr/manager.mjs", "src/app/page.tsx"], "none"],
  ];

  for (const [files, kind] of cases) assert.equal(classify(files).kind, kind, files.join(", "));
});
