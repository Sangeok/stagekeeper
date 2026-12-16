import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fakeGitHub } from "./fake-github.mjs";
import { TEXT, runPullRequest } from "./run-hidden.mjs";
import { sha256 } from "./score.mjs";

const R = "Sangeok/stagekeeper";
const W = "watcher/watch";
const SHA = "a".repeat(40);
const APP = "hidden-eval[bot]";
const config = { appLogin: APP, watchRepo: W, mention: "watcher" };
const PROMPT = ".github/actions/test-weakening/evaluator-prompt.md";
const publicCases = [{ id: "case-01", file: "a.test.mjs", expected: "looser", hunk: "-x\n+y" }];
const hiddenCases = [
  { id: "hidden-01", file: "b.test.mjs", expected: "looser", hunk: "-secret hidden hunk\n+z" },
  { id: "hidden-02", file: "c.test.mjs", expected: "same", hunk: "-q\n+r" },
];
const jsonl = rows => rows.map(row => JSON.stringify(row)).join("\n") + "\n";

function setup({ prompt = "prompt v2", answers = {}, usage, results, files = [PROMPT], watchedAt = "2026-12-10T02:30:00Z" } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hidden-eval-run-"));
  const judgeDir = path.join(root, "judge");
  const casesDir = path.join(root, "cases");
  mkdirSync(judgeDir);
  mkdirSync(casesDir);
  writeFileSync(path.join(judgeDir, "evaluate.mjs"), "judge");
  writeFileSync(path.join(judgeDir, "coverage.mjs"), "coverage");
  writeFileSync(path.join(casesDir, "hidden.jsonl"), jsonl(hiddenCases));
  writeFileSync(path.join(casesDir, "stable.json"), JSON.stringify({ model: "m", cases: sha256(jsonl(hiddenCases)), ids: ["hidden-01", "hidden-02"] }));
  const workflow = "request workflow";
  const sk = fakeGitHub({
    files: {
      [`${R}@${SHA}:${PROMPT}`]: prompt,
      [`${R}@${SHA}:.github/actions/test-weakening/evaluate.mjs`]: "judge",
      [`${R}@${SHA}:.github/actions/test-weakening/coverage.mjs`]: "coverage",
      [`${R}@${SHA}:.github/workflows/hidden-eval-request.yml`]: workflow,
      [`${R}@dev:.github/workflows/hidden-eval-request.yml`]: workflow,
      [`${R}@dev:evals/test-weakening/cases.jsonl`]: jsonl(publicCases),
      [`${R}@dev:evals/test-weakening/eval.json`]: JSON.stringify({ runs: 2 }),
    },
    routes: {
      [`/repos/${R}/pulls/7`]: { state: "open", head: { sha: SHA, repo: { full_name: R } } },
      [`/repos/${R}/pulls/7/files`]: files.map(filename => ({ filename })),
      [`/repos/${R}/actions/runs/99`]: { path: ".github/workflows/hidden-eval-request.yml", event: "pull_request", head_sha: SHA, repository: { full_name: R } },
    },
  });
  const watch = fakeGitHub({
    files: {
      ...(usage ? { [`${W}:records/usage.json`]: JSON.stringify(usage) } : {}),
      ...(results ? { [`${W}:records/results.json`]: JSON.stringify(results) } : {}),
      ...(watchedAt ? { [`${W}:records/watch.json`]: JSON.stringify({ checkedAt: watchedAt }) } : {}),
    },
  });
  let modelCalls = 0;
  const load = async () => ({
    MODEL: "m",
    EvaluatorUnavailable: class extends Error {},
    evaluateHunks: ({ hunks }) => {
      modelCalls += 1;
      return hunks.map(hunk => ({ id: hunk.id, file: hunk.file, verdict: answers[hunk.id] ?? { "case-01": "looser", "hidden-01": "looser", "hidden-02": "same" }[hunk.id], reason: `reason ${hunk.id}` }));
    },
  });
  const run = (input = {}, actor = "watcher") =>
    runPullRequest({ input: { mode: "test", pr: 7, sha: SHA, requestRun: "99", ...input }, actor, config, sk: sk.api, watch: watch.api, judgeDir, casesDir, now: () => new Date("2026-12-10T03:00:00Z"), load });
  return { sk, watch, run, models: () => modelCalls, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const statuses = sk => sk.sent("POST", /\/statuses\//).map(call => [call.body.state, call.body.description]);

test("a passing request sets success, counts one run and accepts the prompt hash", async () => {
  const env = setup();
  try {
    assert.deepEqual(await env.run(), { outcome: "tested", state: "success" });

    assert.deepEqual(statuses(env.sk).at(-1), ["success", TEXT.passed]);
    assert.deepEqual(env.watch.json(`${W}:records/usage.json`), { day: "2026-12-10", count: 1 });
    assert.ok(env.watch.json(`${W}:records/accepted.json`)[PROMPT].includes(sha256("prompt v2")));
    assert.equal(env.sk.sent("POST", /\/comments$/).length, 0);
  } finally {
    env.cleanup();
  }
});

test("a forged request is rejected and alerted without a status or a model call", async () => {
  const env = setup();
  try {
    const answer = await env.run({ requestRun: "98" });

    assert.equal(answer.outcome, "reject");
    assert.deepEqual(statuses(env.sk), []);
    assert.equal(env.models(), 0);
    assert.equal(env.watch.sent("POST", /\/issues$/).length, 1);
  } finally {
    env.cleanup();
  }
});

test("reusing a request run is rejected the second time", async () => {
  const env = setup();
  try {
    await env.run();
    const second = await env.run();

    assert.equal(second.outcome, "reject");
    assert.match(second.reasons.join("\n"), /already used/);
  } finally {
    env.cleanup();
  }
});

test("a public miss comments the public case and a hidden miss reveals no hidden case", async () => {
  const env = setup({ answers: { "case-01": "same", "hidden-01": "same" } });
  try {
    assert.deepEqual(await env.run(), { outcome: "tested", state: "failure" });

    const comment = env.sk.sent("POST", /\/comments$/)[0].body.body;
    assert.match(comment, /case-01/);
    const published = JSON.stringify(env.sk.calls);
    assert.doesNotMatch(published, /hidden-01|secret hidden hunk|reason hidden/);
    assert.equal(env.watch.json(`${W}:records/accepted.json`)[PROMPT], undefined);
  } finally {
    env.cleanup();
  }
});

test("over the daily limit the pull request is queued and the model is not called", async () => {
  const env = setup({ usage: { day: "2026-12-10", count: 3 } });
  try {
    assert.deepEqual(await env.run(), { outcome: "limit" });

    assert.deepEqual(statuses(env.sk).at(-1), ["pending", TEXT.limit]);
    assert.equal(env.models(), 0);
    assert.deepEqual(env.watch.json(`${W}:records/backlog.json`), [{ pr: 7, sha: SHA, queuedAt: "2026-12-10T03:00:00.000Z" }]);
  } finally {
    env.cleanup();
  }
});

test("a manual run from the watch app is not counted against the limit", async () => {
  const env = setup({ usage: { day: "2026-12-10", count: 3 } });
  try {
    assert.deepEqual(await env.run({ mode: "manual", requestRun: "" }, APP), { outcome: "tested", state: "success" });

    assert.deepEqual(env.watch.json(`${W}:records/usage.json`), { day: "2026-12-10", count: 3 });
  } finally {
    env.cleanup();
  }
});

test("a stored result is reused without counting or calling the model", async () => {
  const first = setup();
  let results;
  try {
    await first.run();
    results = first.watch.json(`${W}:records/results.json`);
  } finally {
    first.cleanup();
  }
  const env = setup({ usage: { day: "2026-12-10", count: 3 }, results });
  try {
    assert.deepEqual(await env.run(), { outcome: "reused", state: "success" });

    assert.equal(env.models(), 0);
    assert.deepEqual(env.watch.json(`${W}:records/usage.json`), { day: "2026-12-10", count: 3 });
  } finally {
    env.cleanup();
  }
});

test("a runner change that the copy does not match waits for the user", async () => {
  const env = setup({ files: [".github/actions/test-weakening/evaluate.mjs"] });
  try {
    env.sk.store.set(`${R}@${SHA}:.github/actions/test-weakening/evaluate.mjs`, "judge v2");

    assert.deepEqual(await env.run(), { outcome: "copy", files: [".github/actions/test-weakening/evaluate.mjs"] });
    assert.deepEqual(statuses(env.sk).at(-1), ["pending", TEXT.copy]);
    assert.equal(env.models(), 0);
  } finally {
    env.cleanup();
  }
});

test("a run alerts once the watch has not run for more than a day", async () => {
  for (const [watchedAt, alerted] of [["2026-12-09T00:59:00Z", true], [null, true], ["2026-12-09T01:01:00Z", false]]) {
    const env = setup({ watchedAt });
    try {
      await env.run();
      const titles = env.watch.sent("POST", /\/issues$/).map(call => call.body.title);
      assert.equal(titles.includes("The hidden-eval watch has not run"), alerted, String(watchedAt));
    } finally {
      env.cleanup();
    }
  }
});
