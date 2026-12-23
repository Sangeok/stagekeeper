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

export const isScreenFile = file => SCENE.test(file)
  || ((file.startsWith("src/fsd/") || (file.startsWith("src/app/") && !file.startsWith("src/app/api/"))) && !TEST_ONLY.test(file));

export const judgeRunName = (number, head) => `screen judge #${number} ${head}`;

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

async function latestJudgment(get, number, head) {
  const title = judgeRunName(number, head);
  for (let page = 1; page <= MAX_RUN_PAGES; page++) {
    const response = await get(`/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&per_page=${PAGE}&page=${page}`);
    const runs = response?.workflow_runs;
    if (!Array.isArray(runs) || runs.length > PAGE) return undefined;
    const found = runs.find(run => run?.display_title === title && run.event === "workflow_dispatch" && run.head_branch === "dev" && run.path === WORKFLOW_PATH);
    if (found) return found;
    if (runs.length < PAGE) return null;
  }
  return null;
}

const passed = { refusal: null, override: null };
const refused = refusal => ({ refusal, override: null });

async function rebaselineDecision(get, number, head, verify) {
  try {
    const run = await latestJudgment(get, number, head);
    if (!run || run.status !== "completed" || run.conclusion !== "failure" || typeof verify !== "function")
      return refused("screen-judge-stopped");
    const proof = await verify(run);
    if (proof?.state === "success" && typeof proof.receipt === "string" && /^[0-9a-f]{64}$/.test(proof.receipt)
      && proof.head === head && proof.number === number && Number.isSafeInteger(run.id) && run.id > 0
      && Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0 && proof.judgeRun === run.id && proof.judgeAttempt === run.run_attempt
      && Number.isSafeInteger(proof.publication) && proof.publication > 0 && proof.base === run.head_sha)
      return { ...passed, rebaseline: proof };
  } catch { /* Lost authorization or evidence is never a legacy override. */ }
  return refused("screen-judge-stopped");
}

export async function screenJudgeStatus({ get, number, head, override = null, config = SCREEN_JUDGE, probeRebaseline, verifyRebaseline }) {
  try {
    if (probeRebaseline) {
      const present = await probeRebaseline();
      if (present === true) return await rebaselineDecision(get, number, head, verifyRebaseline);
      if (present !== false) return refused("screen-judge-unverified");
    }
    if (!config.enforced) return passed;
    const files = await changedFiles(get, number);
    if (!files) return refused("screen-judge-unverified");
    if (!files.flatMap(entry => [entry.filename, entry.previous_filename]).some(file => typeof file === "string" && isScreenFile(file))) return passed;
    const run = await latestJudgment(get, number, head);
    if (run === undefined) return refused("screen-judge-unverified");
    if (!run) return refused("screen-judge-missing");
    if (run.status !== "completed") return refused("screen-judge-running");
    if (run.conclusion === "success") return passed;
    if (!OVERRIDES.includes(override)) return refused("screen-judge-stopped");
    if (override === "screen-wrong" && !files.some(entry => entry.status === "added" && BUG_RECORD.test(entry.filename))) return refused("screen-judge-bug-missing");
    return { refusal: null, override };
  } catch {
    return refused("screen-judge-unverified");
  }
}
