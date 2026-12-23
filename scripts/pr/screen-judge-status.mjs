export const SCREEN_JUDGE = Object.freeze({ enforced: true });
export const OVERRIDES = Object.freeze(["judge-wrong", "screen-wrong", "intent-changed", "not-capturable"]);
export const WORKFLOW_PATH = ".github/workflows/screen-judge.yml";
export const OBSERVATIONAL_STATUSES = Object.freeze(["stagekeeper/screen-verdict", "stagekeeper/screen-rerun-intent"]);

const PAGE = 100;
const MAX_FILE_PAGES = 30;
const MAX_RUN_PAGES = 5;
const TEST_ONLY = /\.(?:test|fixture)\.[^/]+$|^src\/fsd\/shared\/lib\/testing\//;
const SCENE = /^tests\/screens\/[^/]+\.json$/;
const BUG_RECORD = /^docs\/bugs\/active\/[^/]+\.md$/;
const SCREEN_CHECKS = /^##\s+Screen checks\s*#*\s*$/im;
const JUDGED_HEAD = /^[0-9a-f]{40}$/;

export const isScreenFile = file => SCENE.test(file)
  || ((file.startsWith("src/fsd/") || (file.startsWith("src/app/") && !file.startsWith("src/app/api/"))) && !TEST_ONLY.test(file));

export const judgeRunName = (number, head) => `screen judge #${number} ${head}`;
export const basisChangedArtifact = (number, head, attempt) => `screen-basis-changed-${number}-${head}-attempt-${attempt}`;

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
  return { inScope: changesScreens || SCREEN_CHECKS.test(pull.body ?? ""), createdAt: pull.created_at };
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

const passed = { refusal: null, override: null };
const refused = refusal => ({ refusal, override: null });

export async function screenJudgeStatus({ get, number, head, override = null, config = SCREEN_JUDGE }) {
  if (!config.enforced) return passed;
  try {
    const files = await changedFiles(get, number);
    if (!files) return refused("screen-judge-unverified");
    const scope = await pullScope(get, number, files);
    if (!scope) return refused("screen-judge-unverified");
    const { inScope, createdAt } = scope;
    const isTarget = inScope ? title => title === judgeRunName(number, head) : title => title.startsWith(judgeRunName(number, ""));
    const run = await latestJudgment(get, isTarget, createdAt);
    if (run === undefined) return refused("screen-judge-unverified");
    if (!run) return inScope ? refused("screen-judge-missing") : passed;
    if (run.status !== "completed") return refused("screen-judge-running");
    if (run.conclusion === "success") return passed;
    if (!OVERRIDES.includes(override)) return refused("screen-judge-stopped");
    if (override === "screen-wrong" && !files.some(entry => entry.status === "added" && BUG_RECORD.test(entry.filename))) return refused("screen-judge-bug-missing");
    if (override === "intent-changed" && !await onlyBasisChanged(get, number, run)) return refused("screen-judge-intent-unproven");
    return { refusal: null, override };
  } catch {
    return refused("screen-judge-unverified");
  }
}
