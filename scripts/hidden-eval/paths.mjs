export const REPOSITORY = "Sangeok/stagekeeper";
export const REQUEST_WORKFLOW = ".github/workflows/hidden-eval-request.yml";
export const WATCH_TICK_WORKFLOW = ".github/workflows/hidden-eval-watch-tick.yml";
export const PROMPT = ".github/actions/test-weakening/evaluator-prompt.md";
export const COPIED = Object.freeze([".github/actions/test-weakening/evaluate.mjs", ".github/actions/test-weakening/coverage.mjs"]);
export const PUBLIC_CASES = "evals/test-weakening/cases.jsonl";
export const PUBLIC_SETTINGS = "evals/test-weakening/eval.json";
export const GUARDED = Object.freeze([PROMPT, ...COPIED]);
export const RECORDED = Object.freeze(["evals/test-weakening/", ".github/actions/test-weakening/", ".github/workflows/test-changes.yml", REQUEST_WORKFLOW, WATCH_TICK_WORKFLOW, "scripts/hidden-eval/", "scripts/pr/hidden-eval-status.mjs"]);

const recorded = file => RECORDED.some(entry => (entry.endsWith("/") ? file.startsWith(entry) : file === entry));

export function classify(files) {
  const tested = files.filter(file => file === PROMPT);
  const copied = files.filter(file => COPIED.includes(file));
  const others = files.filter(file => !GUARDED.includes(file) && recorded(file));
  const kind = copied.length ? "copy" : tested.length ? "test" : others.length ? "record" : "none";
  return { kind, tested, copied, recorded: others };
}
