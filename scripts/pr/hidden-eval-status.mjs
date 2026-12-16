export const HIDDEN_EVAL = Object.freeze({ enforced: true, appLogin: "stagekeeper-hidden-eval[bot]" });
export const TESTED_FILES = Object.freeze([
  ".github/actions/test-weakening/evaluator-prompt.md",
  ".github/actions/test-weakening/evaluate.mjs",
  ".github/actions/test-weakening/coverage.mjs",
]);
export const CONTEXT = "hidden-eval";

const PAGE = 100;
const MAX_PAGES = 30;

async function changedFiles(get, number) {
  const files = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await get(`/pulls/${number}/files?per_page=${PAGE}&page=${page}`);
    if (!Array.isArray(batch) || batch.length > PAGE || batch.some(entry => typeof entry?.filename !== "string")) return null;
    files.push(...batch.flatMap(entry => [entry.filename, entry.previous_filename].filter(name => typeof name === "string")));
    if (batch.length < PAGE) return files;
  }
  return null;
}

export async function hiddenEvalRefusal({ get, number, head, config = HIDDEN_EVAL }) {
  if (!config.enforced) return null;
  if (!config.appLogin) return "hidden-eval-unconfigured";
  const files = await changedFiles(get, number);
  if (!files) return "hidden-eval-unverified";
  if (!files.some(file => TESTED_FILES.includes(file))) return null;
  const statuses = await get(`/commits/${head}/statuses?per_page=${PAGE}`);
  if (!Array.isArray(statuses) || statuses.length >= PAGE) return "hidden-eval-unverified";
  const newest = statuses.find(status => status?.context === CONTEXT && status.creator?.login === config.appLogin);
  return newest?.state === "success" ? null : "hidden-eval-missing";
}
