import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const judge = readFileSync(new URL("../../workflows/screen-judge.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const shadow = readFileSync(new URL("../../workflows/screen-verdict-shadow.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");

function job(workflow, name) {
  const match = workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [\\w-]+:\\n|$)`));
  assert.ok(match, `Missing workflow job: ${name}`);
  return match[1];
}

test("ordinary judge success and failure request a dev reconciliation without changing the judge outcome", () => {
  const notify = job(judge, "notify-shadow");
  assert.match(notify, /needs: judge/);
  assert.match(notify, /always\(\)/);
  assert.match(notify, /needs\.judge\.result == 'success' \|\| needs\.judge\.result == 'failure'/);
  assert.match(notify, /inputs\.operation == 'judge' \|\| !inputs\.operation/);
  assert.match(notify, /continue-on-error: true/);
  assert.match(notify, /permissions:\n      actions: write\n    steps:/);
  assert.doesNotMatch(notify, /uses:|secrets\.|environment:|concurrency:|pull-requests:|inputs\.pr|inputs\.head|inputs\.capture/);
});

test("an input-dependent wait is outside the serialized publisher and gates reconciliation", () => {
  const wait = job(shadow, "wait-for-judge");
  const reconcile = job(shadow, "reconcile");
  assert.match(wait, /permissions:\n      actions: read\n    steps:/);
  assert.doesNotMatch(wait, /uses:|secrets\.|environment:|concurrency:|pull-requests:|statuses:/);
  assert.doesNotMatch(shadow.split("\njobs:")[0], /\nconcurrency:/);
  assert.match(reconcile, /needs: wait-for-judge/);
  assert.match(reconcile, /!cancelled\(\)/);
  assert.match(reconcile, /needs\.wait-for-judge\.result == 'success'/);
  assert.match(reconcile, /needs\.wait-for-judge\.result == 'skipped' &&/);
  assert.match(reconcile, /github\.event_name != 'workflow_dispatch' \|\| \(!inputs\.judge_run && !inputs\.judge_attempt\)/);
  assert.match(reconcile, /concurrency:\n      group: screen-verdict-shadow\n      cancel-in-progress: false/);
});

function assertTrustedDevDispatch(workflowJob, workflowName) {
  assert.match(workflowJob, /github\.repository == 'Sangeok\/stagekeeper'/);
  assert.match(workflowJob, /github\.repository_id == '1350406315'/);
  assert.match(workflowJob, /github\.repository_owner_id == '103489700'/);
  assert.match(workflowJob, /github\.ref == 'refs\/heads\/dev'/);
  assert.ok(workflowJob.includes(`github.workflow_ref == 'Sangeok/stagekeeper/.github/workflows/${workflowName}.yml@refs/heads/dev'`));
  assert.match(workflowJob, /github\.event_name == 'workflow_dispatch'/);
  assert.match(workflowJob, /GH_TOKEN: \$\{\{ github\.token \}\}/);
}

test("notification and wait use only the trusted dev dispatch path and judge identity inputs", () => {
  const notify = job(judge, "notify-shadow");
  const wait = job(shadow, "wait-for-judge");
  assertTrustedDevDispatch(notify, "screen-judge");
  assertTrustedDevDispatch(wait, "screen-verdict-shadow");
  assert.match(wait, /github\.event_name == 'workflow_dispatch' && \(inputs\.judge_run \|\| inputs\.judge_attempt\)/);
  assert.match(wait, /JUDGE_RUN: \$\{\{ inputs\.judge_run \}\}/);
  assert.match(wait, /JUDGE_ATTEMPT: \$\{\{ inputs\.judge_attempt \}\}/);
  assert.doesNotMatch(wait.split("\n        run: |")[1], /\$\{\{/);
  assert.doesNotMatch(notify.split("\n        run: |")[1], /\$\{\{/);
  assert.match(shadow, /workflow_dispatch:\n    inputs:\n      judge_run:\n        description: [^\n]+\n        type: string\n      judge_attempt:\n        description: [^\n]+\n        type: string\n/);
  assert.doesNotMatch(job(shadow, "reconcile").split("\n    steps:")[1], /judge_run|judge_attempt|JUDGE_RUN|JUDGE_ATTEMPT|inputs\./);
});

async function runStep(workflowJob, env, respond) {
  const match = workflowJob.match(/\n +node <<'NODE'\n([\s\S]*?)\n +NODE\n?$/);
  assert.ok(match, "Missing inline Node step");
  const calls = [], waits = [], warnings = [], errors = [];
  const process = { env, exitCode: 0 };
  await runInNewContext(match[1], {
    process,
    console: {
      warn: message => warnings.push(message),
      error: message => errors.push(message),
    },
    require(module) {
      if (module === "node:child_process") return {
        spawnSync(command, args, options) {
          calls.push({ command, args: [...args], options: { ...options } });
          return respond();
        },
      };
      if (module === "node:timers/promises") return {
        setTimeout: async delay => { waits.push(delay); },
      };
      throw new Error(`Unexpected dependency: ${module}`);
    },
  });
  return { calls, waits, warnings, errors, exitCode: process.exitCode };
}

const runId = 50981256997;
const runAttempt = 2;
const input = { JUDGE_RUN: String(runId), JUDGE_ATTEMPT: String(runAttempt) };
const repository = { full_name: "Sangeok/stagekeeper", id: 1350406315, owner: { id: 103489700 } };
const source = {
  id: runId,
  run_attempt: runAttempt,
  name: `screen judge #764 ${"a".repeat(40)}`,
  display_title: `screen judge #764 ${"a".repeat(40)}`,
  repository,
  head_repository: repository,
  path: ".github/workflows/screen-judge.yml",
  event: "workflow_dispatch",
  head_branch: "dev",
  head_sha: "b".repeat(40),
  status: "completed",
  conclusion: "success",
};
const api = run => ({ status: 0, stdout: JSON.stringify(run) });
const wait = (env, respond) => runStep(job(shadow, "wait-for-judge"), env, respond);

function assertJudgeRead(call) {
  assert.deepEqual(call, {
    command: "gh",
    args: ["api", `repos/Sangeok/stagekeeper/actions/runs/${runId}`],
    options: { timeout: 10000, encoding: "utf8", maxBuffer: 1024 * 1024 },
  });
}

test("notification sends only the current workflow run and attempt and reports a dispatch error", async () => {
  const env = { GITHUB_RUN_ID: String(runId), GITHUB_RUN_ATTEMPT: String(runAttempt), PR: "7", HEAD_SHA: "ignored" };
  for (const response of [{ status: 0 }, { status: 1 }, { status: null, error: new Error("timeout") }]) {
    const result = await runStep(job(judge, "notify-shadow"), env, () => response);
    assert.deepEqual(result.calls, [{
      command: "gh",
      args: ["workflow", "run", "screen-verdict-shadow.yml", "--ref", "dev", "--repo", "Sangeok/stagekeeper",
        "--raw-field", `judge_run=${runId}`, "--raw-field", `judge_attempt=${runAttempt}`],
      options: { timeout: 30000, stdio: "ignore" },
    }]);
    if (response.status === 0) {
      assert.equal(result.exitCode, 0);
      assert.deepEqual(result.warnings, []);
    } else {
      assert.equal(result.exitCode, 1);
      assert.match(result.warnings[0], /^::warning::Could not request screen verdict reconciliation/);
    }
  }
});

test("notification waits through active status and a transient read until the exact attempt is completed", async () => {
  const responses = [api({ ...source, status: "in_progress", conclusion: null }), { status: 1 },
    api({ ...source, status: "in_progress", conclusion: null }), api(source)];
  const result = await wait(input, () => responses.shift());
  assert.equal(result.exitCode, 0);
  assert.deepEqual(result.errors, []);
  assert.equal(result.calls.length, 4);
  result.calls.forEach(assertJudgeRead);
  assert.deepEqual(result.waits, [5000, 5000, 5000]);
});

test("a completed failure, cancellation or skipped conclusion still requests fresh reconciliation", async () => {
  for (const conclusion of ["success", "failure", "cancelled", "skipped", "timed_out"]) {
    const result = await wait(input, () => api({ ...source, conclusion }));
    assert.equal(result.exitCode, 0, conclusion);
    assert.equal(result.calls.length, 1);
    assertJudgeRead(result.calls[0]);
    assert.deepEqual(result.waits, []);
  }
});

test("partial and invalid run identities fail before a GitHub read", async () => {
  const inputs = [
    { JUDGE_RUN: "", JUDGE_ATTEMPT: "2" }, { JUDGE_RUN: String(runId) },
    { ...input, JUDGE_RUN: "0" }, { ...input, JUDGE_ATTEMPT: "-1" },
    { ...input, JUDGE_RUN: "050981256997" }, { ...input, JUDGE_ATTEMPT: "2; echo fake" },
    { ...input, JUDGE_RUN: "9007199254740992" }, { ...input, JUDGE_RUN: "1e3" },
    { ...input, JUDGE_ATTEMPT: " 2" },
  ];
  for (const env of inputs) {
    const result = await wait(env, () => assert.fail("Invalid input reached GitHub"));
    assert.equal(result.exitCode, 1, JSON.stringify(env));
    assert.match(result.errors[0], /positive decimal IDs/);
    assert.deepEqual(result.calls, []);
    assert.deepEqual(result.waits, []);
  }
});

test("mismatched, foreign, controlled-rerun and superseded attempts cannot unlock reconciliation", async () => {
  for (const change of [
    { id: runId + 1 }, { run_attempt: 1 }, { run_attempt: 3 },
    { repository: { ...repository, full_name: "Other/stagekeeper" } },
    { repository: { ...repository, id: 9 } }, { repository: { ...repository, owner: { id: 9 } } },
    { head_repository: { ...repository, id: 9 } }, { head_repository: null },
    { path: ".github/workflows/screen-capture.yml" }, { event: "push" }, { head_branch: "main" },
    { head_sha: "missing" }, { head_sha: [source.head_sha] }, { display_title: [source.display_title] },
    { display_title: `screen capture rerun #764 ${"a".repeat(40)}` },
  ]) {
    const result = await wait(input, () => api({ ...source, ...change }));
    assert.equal(result.exitCode, 1, JSON.stringify(change));
    assert.match(result.errors[0], /identity or attempt/);
    assert.deepEqual(result.waits, []);
  }
  const responses = [api({ ...source, status: "in_progress", conclusion: null }), api({ ...source, run_attempt: 3 })];
  const delayed = await wait(input, () => responses.shift());
  assert.equal(delayed.exitCode, 1);
  assert.match(delayed.errors[0], /identity or attempt/);
  assert.equal(delayed.calls.length, 2);
});

test("contradictory completed or active responses and malformed JSON fail without further polling", async () => {
  for (const response of [api({ ...source, conclusion: null }), api({ ...source, status: "in_progress" }),
    api({ ...source, status: "future-status", conclusion: null }), { status: 0, stdout: "not JSON" }]) {
    const result = await wait(input, () => response);
    assert.equal(result.exitCode, 1);
    assert.equal(result.calls.length, 1);
    assert.deepEqual(result.waits, []);
  }
});

test("active attempts and persistent API errors fail closed after bounded reads and waits", async () => {
  for (const response of [api({ ...source, status: "in_progress", conclusion: null }), { status: 1 }, { status: null, error: new Error("timeout") }]) {
    const result = await wait(input, () => response);
    assert.equal(result.exitCode, 1);
    assert.match(result.errors[0], /Timed out/);
    assert.equal(result.calls.length, 12);
    result.calls.forEach(assertJudgeRead);
    assert.deepEqual(result.waits, Array(11).fill(5000));
  }
});
