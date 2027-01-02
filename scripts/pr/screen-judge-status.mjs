import { readScreenChecks } from "../../.github/actions/screen-judge/scope.mjs";
import { checksDigest } from "../../.github/actions/screen-judge/verdict.mjs";

export const SCREEN_JUDGE = Object.freeze({ enforced: true });
export const OVERRIDES = Object.freeze(["judge-wrong", "screen-wrong", "intent-changed", "not-capturable"]);
export const WORKFLOW_PATH = ".github/workflows/screen-judge.yml";
export const OBSERVATIONAL_STATUSES = Object.freeze(["stagekeeper/screen-verdict", "stagekeeper/screen-rerun-intent"]);

const PAGE = 100;
const MAX_FILE_PAGES = 30;
const MAX_RUN_PAGES = 5;
const MAX_COMPARED_FILES = 300;
const TEST_ONLY = /\.(?:test|fixture)\.[^/]+$|^src\/fsd\/shared\/lib\/testing\//;
const SCENE = /^tests\/screens\/[^/]+\.json$/;
const BUG_RECORD = /^docs\/bugs\/active\/[^/]+\.md$/;
const SCREEN_CHECKS = /^##\s+Screen checks\s*#*\s*$/im;
const JUDGED_HEAD = /^[0-9a-f]{40}$/;
const GRADED = /^([0-9a-f]{64})-([0-9a-f]{40})$/;

export const isScreenFile = file => SCENE.test(file)
  || ((file.startsWith("src/fsd/") || (file.startsWith("src/app/") && !file.startsWith("src/app/api/"))) && !TEST_ONLY.test(file));

export const judgeRunName = (number, head) => `screen judge #${number} ${head}`;
export const basisChangedArtifact = (number, head, attempt) => `screen-basis-changed-${number}-${head}-attempt-${attempt}`;
export const gradedArtifactPrefix = (number, head, attempt) => `screen-graded-${number}-${head}-attempt-${attempt}-`;

async function changedFiles(get, number) {
  const files = [];
  for (let page = 1; page <= MAX_FILE_PAGES; page++) {
    const batch = await get(`/pulls/${number}/files?per_page=${PAGE}&page=${page}`);
    if (!Array.isArray(batch) || batch.length > PAGE || batch.some(entry => typeof entry?.filename !== "string" || typeof entry.status !== "string")) return null;
    files.push(...batch);
    if (batch.length < PAGE) return files;
  }
  return null;
}

async function pullScope(get, number, files) {
  const pull = await get(`/pulls/${number}`);
  if (pull?.number !== number || !Number.isFinite(Date.parse(pull.created_at)) || !(pull.body == null || typeof pull.body === "string")) return null;
  const changesScreens = files.flatMap(entry => [entry.filename, entry.previous_filename]).some(file => typeof file === "string" && isScreenFile(file));
  return { inScope: changesScreens || SCREEN_CHECKS.test(pull.body ?? ""), createdAt: pull.created_at, body: pull.body ?? "" };
}

async function latestJudgment(get, isTarget, createdAt) {
  const created = encodeURIComponent(">=" + createdAt);
  for (let page = 1; page <= MAX_RUN_PAGES; page++) {
    const response = await get(`/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&created=${created}&per_page=${PAGE}&page=${page}`);
    const runs = response?.workflow_runs;
    if (!Array.isArray(runs) || runs.length > PAGE) return undefined;
    const found = runs.find(run => typeof run?.display_title === "string" && isTarget(run.display_title) && run.event === "workflow_dispatch" && run.head_branch === "dev" && run.path === WORKFLOW_PATH);
    if (found) return found;
    if (runs.length < PAGE) return null;
  }
  return undefined;
}

async function onlyBasisChanged(get, number, run) {
  const head = run.display_title.slice(judgeRunName(number, "").length);
  if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) || !JUDGED_HEAD.test(head)) return false;
  const name = basisChangedArtifact(number, head, run.run_attempt);
  const response = await get(`/actions/runs/${run.id}/artifacts?name=${name}&per_page=${PAGE}`);
  return Array.isArray(response?.artifacts) && response.artifacts.some(artifact => artifact?.name === name && artifact.expired === false);
}

async function gradedRecord(get, number, head, run) {
  if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt)) return null;
  const prefix = gradedArtifactPrefix(number, head, run.run_attempt);
  const response = await get(`/actions/runs/${run.id}/artifacts?per_page=${PAGE}`);
  if (!Array.isArray(response?.artifacts)) throw new Error("The artifacts of the judge run could not be read");
  const records = response.artifacts.filter(artifact => artifact?.expired === false && typeof artifact.name === "string" && artifact.name.startsWith(prefix))
    .map(artifact => GRADED.exec(artifact.name.slice(prefix.length)));
  return records.length === 1 && records[0] ? { digest: records[0][1], base: records[0][2] } : null;
}

function currentDigest(body) {
  try { return checksDigest(readScreenChecks(body)); }
  catch { return null; }
}

async function devScreenChanges(get, base) {
  try {
    const { files } = await get(`/compare/${base}...dev?per_page=${PAGE}`);
    if (!Array.isArray(files) || files.some(entry => typeof entry?.filename !== "string")) return { since: base, files: null, complete: false };
    const changed = files.filter(entry => [entry.filename, entry.previous_filename].some(file => typeof file === "string" && isScreenFile(file))).map(entry => entry.filename);
    const complete = files.length < MAX_COMPARED_FILES;
    return changed.length || !complete ? { since: base, files: changed, complete } : null;
  } catch {
    return { since: base, files: null, complete: false };
  }
}

const passed = { refusal: null, override: null, devChanges: null };
const refused = refusal => ({ refusal, override: null, devChanges: null });

export async function screenJudgeStatus({ get, number, head, override = null, config = SCREEN_JUDGE }) {
  if (!config.enforced) return passed;
  try {
    const files = await changedFiles(get, number);
    if (!files) return refused("screen-judge-unverified");
    const scope = await pullScope(get, number, files);
    if (!scope) return refused("screen-judge-unverified");
    const { inScope, createdAt, body } = scope;
    const isTarget = inScope ? title => title === judgeRunName(number, head) : title => title.startsWith(judgeRunName(number, ""));
    const run = await latestJudgment(get, isTarget, createdAt);
    if (run === undefined) return refused("screen-judge-unverified");
    if (!run) return inScope ? refused("screen-judge-missing") : passed;
    if (run.status !== "completed") return refused("screen-judge-running");
    if (run.conclusion === "success") {
      if (!inScope) return passed;
      const graded = await gradedRecord(get, number, head, run);
      if (!graded || graded.digest !== currentDigest(body)) return refused("screen-judge-checks-changed");
      return { ...passed, devChanges: await devScreenChanges(get, graded.base) };
    }
    if (!OVERRIDES.includes(override)) return refused("screen-judge-stopped");
    if (override === "screen-wrong" && !files.some(entry => entry.status === "added" && BUG_RECORD.test(entry.filename))) return refused("screen-judge-bug-missing");
    if (override === "intent-changed" && !await onlyBasisChanged(get, number, run)) return refused("screen-judge-intent-unproven");
    return { ...passed, override };
  } catch {
    return refused("screen-judge-unverified");
  }
}
