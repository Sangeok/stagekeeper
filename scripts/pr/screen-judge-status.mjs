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

async function latestJudgment(get, number, head, since) {
  const title = judgeRunName(number, head), created = since ? "&created=" + encodeURIComponent(">=" + since) : "";
  const seen = new Set(); let total;
  for (let page = 1; page <= MAX_RUN_PAGES; page++) {
    const response = await get(`/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev${created}&per_page=${PAGE}&page=${page}`);
    const runs = response?.workflow_runs;
    if (!Array.isArray(runs) || runs.length > PAGE) return undefined;
    if (since) {
      if (!Number.isSafeInteger(response.total_count) || response.total_count < 0 || total !== undefined && total !== response.total_count) return undefined;
      total = response.total_count;
      for (const row of runs) {
        if (!Number.isSafeInteger(row?.id) || row.id <= 0 || seen.has(row.id) ||
          typeof row.display_title !== "string" || !row.display_title.trim()) return undefined;
        seen.add(row.id);
      }
      if (seen.size > total || runs.length < PAGE && seen.size !== total) return undefined;
    }
    const found = runs.find(run => run?.display_title === title);
    if (found) return found.event === "workflow_dispatch" && found.head_branch === "dev" && found.path === WORKFLOW_PATH ? found : (since ? undefined : null);
    if (runs.length < PAGE) return null;
  }
  return undefined;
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

export async function screenJudgeStatus({ get, number, head, override = null, config = SCREEN_JUDGE, probeRebaseline, verifyRebaseline, ordinaryPull, classifyOrdinary }) {
  try {
    if (probeRebaseline) {
      const present = await probeRebaseline();
      if (present === true) return await rebaselineDecision(get, number, head, verifyRebaseline);
      if (present !== false) return refused("screen-judge-unverified");
    }
    if (!config.enforced) return passed;
    const files = await changedFiles(get, number);
    if (!files) return refused("screen-judge-unverified");
    const fromFiles = files.flatMap(entry => [entry.filename, entry.previous_filename]).some(file => typeof file === "string" && isScreenFile(file));
    const scope = ordinaryPull ? await ordinaryPull() : null;
    const outside = !fromFiles && !scope?.declaresScreens;
    if (outside && !ordinaryPull) return passed;
    const run = await latestJudgment(get, number, head, scope?.createdAt);
    if (run === undefined) return refused("screen-judge-unverified");
    if (!run) return outside ? passed : refused("screen-judge-missing");
    if (run.status !== "completed") return refused("screen-judge-running");
    if (run.conclusion === "success") {
      if (!classifyOrdinary) return passed;
      const proof = await classifyOrdinary(run);
      return proof?.kind === "match" && /^[a-f0-9]{64}$/.test(proof.token) ? { ...passed, ordinaryToken: proof.token } : refused("screen-judge-unverified");
    }
    if (outside || !OVERRIDES.includes(override)) return refused("screen-judge-stopped");
    let ordinaryToken;
    if (classifyOrdinary) {
      const proof = await classifyOrdinary(run);
      if (!["mismatch","no-scene"].includes(proof?.kind) || !/^[a-f0-9]{64}$/.test(proof.token)) return refused("screen-judge-stopped");
      ordinaryToken = proof.token;
    }
    if (override === "screen-wrong" && !files.some(entry => entry.status === "added" && BUG_RECORD.test(entry.filename))) return refused("screen-judge-bug-missing");
    return { refusal: null, override, ...(ordinaryToken ? { ordinaryToken } : {}) };
  } catch {
    return refused("screen-judge-unverified");
  }
}
