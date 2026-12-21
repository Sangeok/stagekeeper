import test from "node:test";
import assert from "node:assert/strict";
import { CONTEXT, HIDDEN_EVAL, TESTED_FILES, hiddenEvalRefusal } from "./hidden-eval-status.mjs";
import { GUARDED } from "../hidden-eval/paths.mjs";
import { CONTEXT as WATCHED_CONTEXT } from "../hidden-eval/watch.mjs";

const APP = "hidden-eval-app[bot]";
const HEAD = "a".repeat(40);
const on = { enforced: true, appLogin: APP };
const status = (state, login = APP) => ({ context: "hidden-eval", state, creator: { login } });

function fakeGet({ files, statuses = [] }) {
  const calls = [];
  const get = async suffix => {
    calls.push(suffix);
    if (suffix.startsWith("/pulls/7/files")) {
      const page = Number(new URL("https://x" + suffix).searchParams.get("page"));
      return files.slice((page - 1) * 100, page * 100).map(filename => ({ filename }));
    }
    if (suffix.startsWith(`/commits/${HEAD}/statuses`)) return statuses;
    throw new Error("unexpected " + suffix);
  };
  return { get, calls };
}

const refusal = (setup, config = on) => {
  const fake = fakeGet(setup);
  return hiddenEvalRefusal({ get: fake.get, number: 7, head: HEAD, config }).then(reason => ({ reason, calls: fake.calls }));
};

test("the merge check uses the same files and status context as the hidden eval", () => {
  assert.deepEqual(TESTED_FILES, GUARDED);
  assert.equal(CONTEXT, WATCHED_CONTEXT);
});

test("the merge check is on and trusts only the hidden-eval app", async () => {
  assert.deepEqual(HIDDEN_EVAL, { enforced: true, appLogin: "stagekeeper-hidden-eval[bot]" });
  const files = [".github/actions/test-weakening/evaluator-prompt.md"];
  assert.equal((await refusal({ files, statuses: [status("success", "hidden-eval-app[bot]")] }, HIDDEN_EVAL)).reason, "hidden-eval-missing");
  assert.equal((await refusal({ files, statuses: [status("success", "stagekeeper-hidden-eval[bot]")] }, HIDDEN_EVAL)).reason, null);
});

test("a turned-off merge check reads nothing", async () => {
  const { reason, calls } = await refusal({ files: [".github/actions/test-weakening/evaluator-prompt.md"] }, { enforced: false, appLogin: "" });
  assert.equal(reason, null);
  assert.deepEqual(calls, []);
});

test("an enabled check without the app login refuses", async () => {
  assert.equal((await refusal({ files: [] }, { enforced: true, appLogin: "" })).reason, "hidden-eval-unconfigured");
});

test("only the judge prompt and the copied judge files need a status", async () => {
  for (const file of ["src/app/page.tsx", "evals/test-weakening/cases.jsonl", ".github/workflows/hidden-eval-request.yml"]) {
    const { reason, calls } = await refusal({ files: [file] });
    assert.equal(reason, null, file);
    assert.equal(calls.some(call => call.includes("/statuses")), false, file);
  }
  for (const file of [".github/actions/test-weakening/evaluator-prompt.md", ".github/actions/test-weakening/evaluate.mjs", ".github/actions/test-weakening/coverage.mjs"]) {
    assert.equal((await refusal({ files: [file] })).reason, "hidden-eval-missing", file);
  }
});

test("only the newest status the app created counts", async () => {
  const files = [".github/actions/test-weakening/evaluator-prompt.md"];
  assert.equal((await refusal({ files, statuses: [status("success")] })).reason, null);
  assert.equal((await refusal({ files, statuses: [status("success", "Sangeok")] })).reason, "hidden-eval-missing");
  assert.equal((await refusal({ files, statuses: [status("success", "Sangeok"), status("failure")] })).reason, "hidden-eval-missing");
  assert.equal((await refusal({ files, statuses: [status("pending"), status("success")] })).reason, "hidden-eval-missing");
  assert.equal((await refusal({ files, statuses: [{ ...status("success"), context: "other" }] })).reason, "hidden-eval-missing");
});

test("a guarded file on a later page or under an old name still needs a status", async () => {
  const filler = Array.from({ length: 100 }, (_, index) => `docs/file-${index}.md`);
  assert.equal((await refusal({ files: [...filler, ".github/actions/test-weakening/evaluator-prompt.md"] })).reason, "hidden-eval-missing");
  const renamed = { get: async suffix => suffix.includes("/files")
    ? [{ filename: "docs/prompt.md", previous_filename: ".github/actions/test-weakening/evaluator-prompt.md" }]
    : [] };
  assert.equal(await hiddenEvalRefusal({ get: renamed.get, number: 7, head: HEAD, config: on }), "hidden-eval-missing");
});

test("unreadable or overflowing answers refuse instead of passing", async () => {
  const broken = async suffix => (suffix.includes("/files") ? { message: "no" } : []);
  assert.equal(await hiddenEvalRefusal({ get: broken, number: 7, head: HEAD, config: on }), "hidden-eval-unverified");
  const files = [".github/actions/test-weakening/evaluator-prompt.md"];
  const many = Array.from({ length: 100 }, () => status("failure", "someone"));
  assert.equal((await refusal({ files, statuses: many })).reason, "hidden-eval-unverified");
});
