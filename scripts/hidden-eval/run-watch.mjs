import path from "node:path";
import { pathToFileURL } from "node:url";
import { alert, all, client, readText, record, setStatus, update } from "./github.mjs";
import { dueFromBacklog } from "./limit.mjs";
import { GUARDED, PROMPT, REPOSITORY, REQUEST_WORKFLOW, classify } from "./paths.mjs";
import { TEXT } from "./run-hidden.mjs";
import { sha256 } from "./score.mjs";
import { accept, forgedStatuses, inProgress, rewritten, runGaps, summaryDue, unaccepted, untested } from "./watch.mjs";

const DAY = 24 * 3600 * 1000;
export const eventKind = name => name.replace(/^\d{8}T\d{6}-/, "").replace(/-[0-9a-f]{8}\.json$/, "");
const readJson = async (api, repo, file, fallback) => {
  const found = await readText(api, repo, file);
  return found ? JSON.parse(found.text) : fallback;
};

export const dispatch = (watch, config, inputs) => watch("POST", `/repos/${config.hiddenRepo}/actions/workflows/run.yml/dispatches`, { ref: config.hiddenRef, inputs: { pr: "", sha: "", request_run: "", ...inputs } });

async function openPullRequests(sk) {
  const prs = [];
  for (const pr of await all(sk, `/repos/${REPOSITORY}/pulls?state=open`)) {
    const files = (await all(sk, `/repos/${REPOSITORY}/pulls/${pr.number}/files`)).flatMap(entry => [entry.filename, entry.previous_filename].filter(Boolean));
    const statuses = await all(sk, `/repos/${REPOSITORY}/commits/${pr.head.sha}/statuses`);
    prs.push({ number: pr.number, sha: pr.head.sha, fork: pr.head.repo?.full_name !== REPOSITORY, kind: classify(files).kind, statuses });
  }
  return prs;
}

export async function watchOnce({ sk, watch, config, now = () => new Date() }) {
  const { appLogin, watchRepo, mention } = config;
  const at = now();
  const state = await readJson(watch, watchRepo, "records/watch.json", {});
  const alerted = new Set(state.alerted ?? []);
  const notify = async (id, title, body) => {
    if (alerted.has(id)) return;
    alerted.add(id);
    await alert(watch, watchRepo, mention, title, body);
  };
  const hiddenRuns = (await watch("GET", `/repos/${config.hiddenRepo}/actions/runs?per_page=100`))?.workflow_runs ?? [];
  const prs = await openPullRequests(sk);
  const dispatched = [];

  for (const pr of prs) for (const status of forgedStatuses(pr.statuses, appLogin)) await notify(`forged-${status.id}`, `Forged hidden-eval status on PR #${pr.number}`, `${status.creator?.login ?? "unknown"} set ${status.state}: ${status.description ?? ""}`);

  for (const pr of untested(prs, appLogin)) {
    if (inProgress(hiddenRuns, pr.sha)) continue;
    if (pr.fork) {
      if (pr.kind !== "record") await setStatus(sk, REPOSITORY, pr.sha, "pending", TEXT.fork);
      continue;
    }
    await dispatch(watch, config, { mode: "test", pr: String(pr.number), sha: pr.sha });
    dispatched.push(pr.number);
  }

  const backlog = await readJson(watch, watchRepo, "records/backlog.json", []);
  const usage = await readJson(watch, watchRepo, "records/usage.json", null);
  const heads = new Map(prs.filter(pr => !pr.fork).map(pr => [pr.number, pr.sha]));
  for (const item of dueFromBacklog({ backlog, heads, usage, now: at })) {
    if (dispatched.includes(item.pr) || inProgress(hiddenRuns, item.sha)) continue;
    await dispatch(watch, config, { mode: "test", pr: String(item.pr), sha: item.sha });
    dispatched.push(item.pr);
  }
  if (backlog.some(item => !heads.has(item.pr))) await update(watch, watchRepo, "records/backlog.json", value => (value ?? []).filter(item => heads.has(item.pr)), "drop closed pull requests from the backlog");

  const since = new Date(at.getTime() - 2 * DAY).toISOString().slice(0, 10);
  const requestRuns = (await sk("GET", `/repos/${REPOSITORY}/actions/workflows/${path.basename(REQUEST_WORKFLOW)}/runs?created=>=${since}&per_page=100`))?.workflow_runs ?? [];
  const gaps = runGaps({ requestRuns, hiddenRuns, before: new Date(at.getTime() - 15 * 60 * 1000).toISOString() });
  for (const id of gaps.missing) await notify(`missing-${id}`, "A hidden-eval request has no hidden run", `Request run ${id} dispatched a run that is missing or was deleted.`);
  for (const id of gaps.cancelled) await notify(`cancelled-${id}`, "A hidden run was cancelled", `Hidden run ${id} was cancelled.`);

  const tips = { ...(state.tips ?? {}) };
  const accepted = await readJson(watch, watchRepo, "records/accepted.json", null);
  let seed = accepted ? null : {};
  for (const branch of ["dev", "main"]) {
    const tip = (await sk("GET", `/repos/${REPOSITORY}/branches/${branch}`))?.commit?.sha;
    if (!tip) {
      await notify(`branch-missing-${branch}-${at.toISOString().slice(0, 10)}`, `${branch} could not be read`, `The watch could not read ${branch}.`);
      continue;
    }
    if (tips[branch] && tips[branch] !== tip && rewritten(await sk("GET", `/repos/${REPOSITORY}/compare/${tips[branch]}...${tip}`))) {
      await notify(`rewritten-${branch}-${tip}`, `${branch} history was rewritten`, `${tips[branch]} is no longer an ancestor of ${tip}.`);
    }
    tips[branch] = tip;
    const contents = {};
    for (const file of GUARDED) {
      const found = await readText(sk, REPOSITORY, file, tip);
      contents[file] = found ? sha256(found.text) : null;
    }
    if (seed) {
      for (const [file, hash] of Object.entries(contents)) if (hash) seed = accept(seed, file, hash);
      continue;
    }
    for (const entry of unaccepted(contents, accepted)) await notify(`unaccepted-${branch}-${entry.hash}`, `Untested ${path.basename(entry.file)} on ${branch}`, `${entry.file} at ${tip} has content no hidden eval passed.`);
  }
  if (seed) {
    await update(watch, watchRepo, "records/accepted.json", value => value ?? seed, "seed the accepted contents");
    await record(watch, watchRepo, "seeded", { accepted: seed }, at);
  }

  let lastSummary = state.lastSummary ?? null;
  if (summaryDue(lastSummary, at)) {
    const from = new Date(at.getTime() - 7 * DAY).toISOString().replace(/[-:]/g, "").slice(0, 15);
    const events = ((await watch("GET", `/repos/${watchRepo}/contents/records/events`)) ?? []).map(entry => entry.name).filter(name => name >= from);
    const counts = {};
    for (const kind of events.map(eventKind)) counts[kind] = (counts[kind] ?? 0) + 1;
    const lines = Object.entries(counts).sort().map(([kind, count]) => `- ${kind}: ${count}`);
    await alert(watch, watchRepo, mention, `Weekly hidden-eval summary ${at.toISOString().slice(0, 10)}`, lines.length ? lines.join("\n") : "- no events");
    lastSummary = at.toISOString();
  }

  await update(watch, watchRepo, "records/watch.json", () => ({ tips, lastSummary, alerted: [...alerted].slice(-500), checkedAt: at.toISOString() }), "record a watch run");
  return { dispatched, gaps, tips };
}

export async function runCommand({ mode, pr, reason, sk, watch, config, now = () => new Date() }) {
  const { watchRepo, mention } = config;
  const head = async () => {
    const found = await sk("GET", `/repos/${REPOSITORY}/pulls/${pr}`);
    if (!found || found.state !== "open") throw new Error(`pull request ${pr} is not open`);
    return found.head.sha;
  };
  if (mode === "approve") {
    if (!reason) throw new Error("an approval needs a reason");
    const sha = await head();
    const prompt = (await readText(sk, REPOSITORY, PROMPT, sha)).text;
    await update(watch, watchRepo, "records/accepted.json", value => accept(value ?? {}, PROMPT, sha256(prompt)), "accept an approved prompt");
    await record(watch, watchRepo, "approved", { pr, sha, reason }, now());
    await setStatus(sk, REPOSITORY, sha, "success", `Approved by the user: ${reason}`);
    return { mode, sha };
  }
  if (mode === "decide") {
    if (!["reject", "fix-case"].includes(reason?.split(":")[0])) throw new Error("a decision starts with reject: or fix-case:");
    await record(watch, watchRepo, "decision", { pr, reason }, now());
    return { mode };
  }
  if (mode === "rerun") {
    const sha = await head();
    await dispatch(watch, config, { mode: "manual", pr: String(pr), sha });
    return { mode, sha };
  }
  if (mode === "baseline") {
    await dispatch(watch, config, { mode: "baseline" });
    return { mode };
  }
  if (mode === "test-alert") {
    await alert(watch, watchRepo, mention, "Hidden-eval test alert", "If this reached your mail, alerts work.");
    return { mode };
  }
  throw new Error(`unknown mode ${mode}`);
}

async function main(env) {
  const config = { appLogin: env.APP_LOGIN, watchRepo: env.WATCH_REPO, hiddenRepo: env.HIDDEN_REPO, hiddenRef: env.HIDDEN_REF ?? "main", mention: env.ALERT_MENTION };
  const sk = client({ token: env.STAGEKEEPER_TOKEN });
  const watch = client({ token: env.WATCH_TOKEN });
  const mode = env.INPUT_MODE || "watch";
  if (mode === "watch") await watchOnce({ sk, watch, config });
  else await runCommand({ mode, pr: Number(env.INPUT_PR), reason: env.INPUT_REASON, sk, watch, config });
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exitCode = await main(process.env);
