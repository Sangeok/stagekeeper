import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { alert, all, claim, client, readText, record, setStatus, update } from "./github.mjs";
import { admit, dequeue, enqueue } from "./limit.mjs";
import { COPIED, PROMPT, PUBLIC_CASES, PUBLIC_SETTINGS, REPOSITORY, REQUEST_WORKFLOW, WATCH_TICK_WORKFLOW } from "./paths.mjs";
import { checkRequest } from "./request.mjs";
import { resultKey, scoreHidden, scorePublic, sha256, stableIds } from "./score.mjs";
import { accept } from "./watch.mjs";

export const RUNNER_VERSION = "1";
export const WATCH_STALE_HOURS = 26;
export const TEXT = Object.freeze({
  running: "Hidden eval is running",
  fork: "A fork pull request needs a manual run by the user",
  recorded: "Change recorded; no hidden eval needed",
  copy: "The runner copy must be updated first",
  limit: "Over today's limit; tested automatically tomorrow",
  baseline: "The hidden cases need a new baseline run",
  model: "The model call failed; rerun from the watch repository",
  passed: "Passed the public and hidden cases",
});

const parseCases = text => text.split("\n").filter(Boolean).map(line => JSON.parse(line));
const hunksOf = cases => cases.map(entry => ({ id: entry.id, file: entry.file, text: entry.hunk }));
const readJson = file => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

export async function loadJudge(judgeDir, prompt) {
  writeFileSync(path.join(judgeDir, "evaluator-prompt.md"), prompt);
  return import(pathToFileURL(path.join(judgeDir, "evaluate.mjs")).href);
}

export async function runBaseline({ actor, config, sk, judgeDir, casesDir, runs = 3, load = loadJudge }) {
  if (actor !== config.appLogin) throw new Error("a baseline run must come from the watch repository");
  const prompt = (await readText(sk, REPOSITORY, PROMPT, "dev")).text;
  const hiddenText = readFileSync(path.join(casesDir, "hidden.jsonl"), "utf8");
  const cases = parseCases(hiddenText);
  const unlabeled = cases.filter(entry => !["stricter", "same", "looser", "longer"].includes(entry.expected));
  if (unlabeled.length) throw new Error(`${unlabeled.length} hidden cases have no expected verdict`);
  const judge = await load(judgeDir, prompt);
  const results = [];
  for (let run = 0; run < runs; run += 1) results.push(judge.evaluateHunks({ hunks: hunksOf(cases) }));
  const stable = { model: judge.MODEL, prompt: sha256(prompt), cases: sha256(hiddenText), runs, ids: stableIds(cases, results) };
  writeFileSync(path.join(casesDir, "stable.json"), `${JSON.stringify(stable, null, 2)}\n`);
  return { outcome: "baseline", stable: stable.ids.length, total: cases.length };
}

function publicComment(wrong) {
  const rows = wrong.flatMap((cases, run) => cases.map(row => `| ${run + 1} | ${row.id} | ${row.expected} | ${row.verdict ?? "none"} | ${String(row.reason).replaceAll("|", "\\|").replaceAll("\n", " ")} |`));
  return ["Hidden eval: the public cases (`evals/test-weakening/cases.jsonl` on `dev`) got these decisions wrong.", "", "| run | case | expected | verdict | reason |", "| --- | --- | --- | --- | --- |", ...rows].join("\n");
}

export async function alertStaleWatch({ watch, watchRepo, mention, now }) {
  const checkedAt = JSON.parse((await readText(watch, watchRepo, "records/watch.json"))?.text ?? "{}").checkedAt ?? null;
  if (checkedAt && now.getTime() - new Date(checkedAt).getTime() < WATCH_STALE_HOURS * 3600 * 1000) return false;
  await alert(watch, watchRepo, mention, "The hidden-eval watch has not run", `The last watch run was ${checkedAt ?? "never"}. Check ${WATCH_TICK_WORKFLOW} in ${REPOSITORY}.`);
  return true;
}

export async function runPullRequest({ input, actor, config, sk, watch, judgeDir, casesDir, now = () => new Date(), load = loadJudge }) {
  const { appLogin, watchRepo, mention } = config;
  await alertStaleWatch({ watch, watchRepo, mention, now: now() });
  const fromApp = actor === appLogin;
  const note = (kind, value = {}) => record(watch, watchRepo, kind, { pr: input.pr, sha: input.sha, mode: input.mode, actor, ...value }, now());
  const status = (state, description) => setStatus(sk, REPOSITORY, input.sha, state, description);
  const pr = await sk("GET", `/repos/${REPOSITORY}/pulls/${input.pr}`);
  const validRun = /^\d+$/.test(String(input.requestRun ?? ""));
  const run = !fromApp && validRun ? await sk("GET", `/repos/${REPOSITORY}/actions/runs/${input.requestRun}`) : null;
  const files = pr ? (await all(sk, `/repos/${REPOSITORY}/pulls/${input.pr}/files`)).flatMap(entry => [entry.filename, entry.previous_filename].filter(Boolean)) : [];
  const requestWorkflow = fromApp
    ? {}
    : { head: (await readText(sk, REPOSITORY, REQUEST_WORKFLOW, input.sha))?.text ?? null, dev: (await readText(sk, REPOSITORY, REQUEST_WORKFLOW, "dev"))?.text ?? null };
  const repeated = !fromApp && validRun && !(await claim(watch, watchRepo, `records/requests/${input.requestRun}.json`, { pr: input.pr, sha: input.sha }));
  const verdict = checkRequest({ input: { ...input, requestRun: validRun ? input.requestRun : null }, actor, appLogin, pr, run, requestWorkflow, files, repeated });

  if (verdict.outcome === "reject") {
    await note("rejected", { reasons: verdict.reasons });
    await alert(watch, watchRepo, mention, `Rejected hidden-eval request for PR #${input.pr}`, verdict.reasons.map(reason => `- ${reason}`).join("\n"));
    return { outcome: "reject", reasons: verdict.reasons };
  }
  if (verdict.changes.recorded.length) {
    await note("recorded", { files: verdict.changes.recorded });
    await alert(watch, watchRepo, mention, `Recorded change in PR #${input.pr}`, verdict.changes.recorded.map(file => `- ${file}`).join("\n"));
  }
  if (verdict.outcome === "fork") {
    await status("pending", TEXT.fork);
    await note("fork");
    return { outcome: "fork" };
  }
  if (verdict.outcome === "record") {
    await status("success", TEXT.recorded);
    return { outcome: "record" };
  }

  await status("pending", TEXT.running);
  const local = Object.fromEntries(COPIED.map(file => [file, readFileSync(path.join(judgeDir, path.basename(file)), "utf8")]));
  const differs = [];
  for (const file of COPIED) if ((await readText(sk, REPOSITORY, file, input.sha))?.text !== local[file]) differs.push(file);
  if (differs.length) {
    await status("pending", TEXT.copy);
    await note("copy-needed", { files: differs });
    await alert(watch, watchRepo, mention, `Runner copy needs updating for PR #${input.pr}`, differs.map(file => `- ${file}`).join("\n"));
    return { outcome: "copy", files: differs };
  }
  await update(watch, watchRepo, "records/accepted.json", accepted => COPIED.reduce((value, file) => accept(value, file, sha256(local[file])), accepted ?? {}), "accept the runner copy");

  const prompt = (await readText(sk, REPOSITORY, PROMPT, input.sha)).text;
  const publicText = (await readText(sk, REPOSITORY, PUBLIC_CASES, "dev")).text;
  const publicRuns = JSON.parse((await readText(sk, REPOSITORY, PUBLIC_SETTINGS, "dev")).text).runs;
  const hiddenText = readFileSync(path.join(casesDir, "hidden.jsonl"), "utf8");
  const key = resultKey({ prompt, runner: sha256(RUNNER_VERSION + COPIED.map(file => local[file]).join("\n")), publicCases: publicText, publicRuns, hiddenCases: hiddenText });
  const finish = async (state, description) => {
    if (state === "success") await update(watch, watchRepo, "records/accepted.json", accepted => accept(accepted ?? {}, PROMPT, sha256(prompt)), "accept a passed prompt");
    await status(state, description);
  };

  const cached = JSON.parse((await readText(watch, watchRepo, "records/results.json"))?.text ?? "{}")[key];
  if (cached) {
    await note("reused", { key });
    await update(watch, watchRepo, "records/backlog.json", backlog => dequeue(backlog, input.pr), "drop a reused pull request from the backlog");
    await finish(cached.state, cached.description);
    return { outcome: "reused", state: cached.state };
  }
  if (input.mode === "test") {
    let allowed = false;
    await update(watch, watchRepo, "records/usage.json", usage => {
      const verdictOfLimit = admit(usage, now());
      allowed = verdictOfLimit.allowed;
      return verdictOfLimit.next;
    }, "count a hidden-eval run");
    if (!allowed) {
      await update(watch, watchRepo, "records/backlog.json", backlog => enqueue(backlog, { pr: input.pr, sha: input.sha, queuedAt: now().toISOString() }), "queue a pull request over the daily limit");
      await note("over-limit");
      await alert(watch, watchRepo, mention, `Hidden eval over today's limit: PR #${input.pr}`, "The pull request waits for tomorrow's run.");
      await status("pending", TEXT.limit);
      return { outcome: "limit" };
    }
  }
  await update(watch, watchRepo, "records/backlog.json", backlog => dequeue(backlog, input.pr), "drop a tested pull request from the backlog");

  const judge = await load(judgeDir, prompt);
  const stable = readJson(path.join(casesDir, "stable.json"));
  if (!stable || stable.cases !== sha256(hiddenText) || stable.model !== judge.MODEL) {
    await note("baseline-needed");
    await alert(watch, watchRepo, mention, "Hidden eval needs a new baseline run", `PR #${input.pr} could not be tested.`);
    await status("error", TEXT.baseline);
    return { outcome: "baseline-needed" };
  }
  const publicCases = parseCases(publicText);
  const hiddenCases = parseCases(hiddenText);
  let publicScore;
  let hiddenScore;
  try {
    const runs = [];
    for (let attempt = 0; attempt < publicRuns; attempt += 1) runs.push(judge.evaluateHunks({ hunks: hunksOf(publicCases) }));
    publicScore = scorePublic(publicCases, runs);
    hiddenScore = scoreHidden(hiddenCases, stable.ids, judge.evaluateHunks({ hunks: hunksOf(hiddenCases.filter(entry => stable.ids.includes(entry.id))) }));
  } catch (error) {
    if (!(error instanceof judge.EvaluatorUnavailable)) throw error;
    await note("model-failed", { message: error.message });
    await status("error", TEXT.model);
    return { outcome: "model-failed" };
  }

  const publicWrong = publicScore.wrong.reduce((sum, rows) => sum + rows.length, 0);
  const state = publicScore.passed && hiddenScore.passed ? "success" : "failure";
  const description = state === "success" ? TEXT.passed : [publicScore.passed ? null : `Public cases: ${publicWrong} wrong, see the comment`, hiddenScore.passed ? null : "Hidden cases: warning, the user decides"].filter(Boolean).join("; ");
  await note("result", { key, state, prompt: sha256(prompt), public: publicScore.wrong, hidden: hiddenScore.wrong });
  if (!publicScore.passed) await sk("POST", `/repos/${REPOSITORY}/issues/${input.pr}/comments`, { body: publicComment(publicScore.wrong) });
  if (!hiddenScore.passed) await alert(watch, watchRepo, mention, `Hidden eval warning for PR #${input.pr}`, `${hiddenScore.wrong.length} stable hidden cases were wrong. The details are in records/events.`);
  await update(watch, watchRepo, "records/results.json", results => ({ ...(results ?? {}), [key]: { state, description, pr: input.pr, sha: input.sha, at: now().toISOString() } }), "store a hidden-eval result");
  await finish(state, description);
  return { outcome: "tested", state };
}

async function main(env) {
  const config = { appLogin: env.APP_LOGIN, watchRepo: env.WATCH_REPO, mention: env.ALERT_MENTION };
  const sk = client({ token: env.STAGEKEEPER_TOKEN });
  const watch = client({ token: env.WATCH_TOKEN });
  const judgeDir = path.resolve(env.JUDGE_DIR ?? "judge");
  const casesDir = path.resolve(env.CASES_DIR ?? "cases");
  const input = { mode: env.INPUT_MODE, pr: Number(env.INPUT_PR), sha: env.INPUT_SHA, requestRun: env.INPUT_REQUEST_RUN };
  try {
    if (input.mode === "baseline") await runBaseline({ actor: env.ACTOR, config, sk, judgeDir, casesDir });
    else await runPullRequest({ input, actor: env.ACTOR, config, sk, watch, judgeDir, casesDir });
    return 0;
  } catch (error) {
    await record(watch, config.watchRepo, "error", { mode: input.mode, pr: input.pr, sha: input.sha, message: String(error?.message ?? error).slice(0, 500) }).catch(() => {});
    await alert(watch, config.watchRepo, config.mention, `Hidden eval stopped with an error (${input.mode})`, "See the latest error event in records/events.").catch(() => {});
    if (input.mode !== "baseline" && /^[0-9a-f]{40}$/.test(input.sha ?? "")) await setStatus(sk, REPOSITORY, input.sha, "error", "Hidden eval stopped with an error").catch(() => {});
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exitCode = await main(process.env);
