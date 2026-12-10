import assert from "node:assert/strict";
import test from "node:test";
import { fakeGitHub } from "./fake-github.mjs";
import { eventKind, runCommand, watchOnce } from "./run-watch.mjs";
import { sha256 } from "./score.mjs";

const R = "Sangeok/stagekeeper";
const W = "watcher/watch";
const APP = "hidden-eval[bot]";
const PROMPT = ".github/actions/test-weakening/evaluator-prompt.md";
const config = { appLogin: APP, watchRepo: W, hiddenRepo: "watcher/hidden", hiddenRef: "main", mention: "watcher" };

function setup({ statuses = [], fork = false, devPrompt = "accepted", watchFiles = {} } = {}) {
  const sk = fakeGitHub({
    files: { [`${R}@dev-tip:${PROMPT}`]: devPrompt, [`${R}@main-tip:${PROMPT}`]: "accepted" },
    routes: {
      [`/repos/${R}/pulls?state=open`]: [{ number: 7, head: { sha: "s7", repo: { full_name: fork ? "x/stagekeeper" : R } } }, { number: 8, head: { sha: "s8", repo: { full_name: R } } }],
      [`/repos/${R}/pulls/7/files`]: [{ filename: PROMPT }],
      [`/repos/${R}/pulls/8/files`]: [{ filename: "src/app/page.tsx" }],
      [`/repos/${R}/commits/s7/statuses`]: statuses,
      [`/repos/${R}/commits/s8/statuses`]: [],
      [`/repos/${R}/branches/dev`]: { commit: { sha: "dev-tip" } },
      [`/repos/${R}/branches/main`]: { commit: { sha: "main-tip" } },
    },
  });
  const watch = fakeGitHub({
    files: { [`${W}:records/accepted.json`]: JSON.stringify({ [PROMPT]: [sha256("accepted")] }), [`${W}:records/watch.json`]: JSON.stringify({ lastSummary: "2026-12-09T00:00:00Z" }), ...watchFiles },
  });
  const once = () => watchOnce({ sk: sk.api, watch: watch.api, config, now: () => new Date("2026-12-10T03:00:00Z") });
  return { sk, watch, once };
}

const issues = watch => watch.sent("POST", /\/issues$/).map(call => call.body.title);

test("a guarded pull request without an app status is dispatched once and others are left alone", async () => {
  const env = setup();

  const answer = await env.once();

  assert.deepEqual(answer.dispatched, [7]);
  assert.deepEqual(env.watch.sent("POST", /dispatches$/).map(call => call.body.inputs), [{ pr: "7", sha: "s7", request_run: "", mode: "test" }]);
  assert.deepEqual(issues(env.watch), []);
});

test("a fork pull request gets the manual-run status instead of a dispatch", async () => {
  const env = setup({ fork: true });

  await env.once();

  assert.equal(env.watch.sent("POST", /dispatches$/).length, 0);
  assert.deepEqual(env.sk.sent("POST", /statuses\/s7$/).map(call => call.body.state), ["pending"]);
});

test("a forged status is alerted once across watch runs", async () => {
  const env = setup({ statuses: [{ id: 5, context: "hidden-eval", state: "success", creator: { login: "Sangeok" } }] });

  await env.once();
  await env.once();

  assert.deepEqual(issues(env.watch), ["Forged hidden-eval status on PR #7"]);
});

test("untested prompt content on dev is alerted", async () => {
  const env = setup({ devPrompt: "merged without a test" });

  await env.once();

  assert.deepEqual(issues(env.watch), ["Untested evaluator-prompt.md on dev"]);
});

test("the first watch seeds the accepted contents instead of alerting", async () => {
  const env = setup({ devPrompt: "current" });
  env.watch.store.delete(`${W}:records/accepted.json`);

  await env.once();

  assert.deepEqual(issues(env.watch), []);
  assert.deepEqual(env.watch.json(`${W}:records/accepted.json`)[PROMPT].sort(), [sha256("accepted"), sha256("current")].sort());
});

test("a dev tip that is not a descendant of the last seen tip is alerted", async () => {
  const env = setup({ watchFiles: { [`${W}:records/watch.json`]: JSON.stringify({ lastSummary: "2026-12-09T00:00:00Z", tips: { dev: "old-dev", main: "main-tip" } }) } });

  await env.once();

  assert.deepEqual(issues(env.watch), ["dev history was rewritten"]);
});

test("an approval needs a reason and then sets an app success status", async () => {
  const env = setup();
  env.sk.store.set(`${R}@s7:${PROMPT}`, "approved prompt");
  const routes = { pulls: { state: "open", head: { sha: "s7" } } };
  const sk = { ...env.sk, api: async (method, route, body) => (route === `/repos/${R}/pulls/7` ? routes.pulls : env.sk.api(method, route, body)) };

  await assert.rejects(runCommand({ mode: "approve", pr: 7, reason: "", sk: sk.api, watch: env.watch.api, config }));
  await runCommand({ mode: "approve", pr: 7, reason: "the case was wrong", sk: sk.api, watch: env.watch.api, config, now: () => new Date("2026-12-10T03:00:00Z") });

  assert.deepEqual(env.sk.sent("POST", /statuses\/s7$/).map(call => [call.body.state, call.body.description]), [["success", "Approved by the user: the case was wrong"]]);
  assert.ok(env.watch.json(`${W}:records/accepted.json`)[PROMPT].includes(sha256("approved prompt")));
});

test("event kinds keep their hyphens", () => {
  assert.equal(eventKind("20261210T030000-over-limit-0a1b2c3d.json"), "over-limit");
});
