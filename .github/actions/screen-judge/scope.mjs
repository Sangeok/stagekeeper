import { section } from "./basis.mjs";

const TITLE = "Screen checks";
const HEADING = /^##\s+Screen checks\s*#*\s*$/i;
const DOC = /^docs\/(?:bugs|proposals)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9._-]+\.md$/;
const SCENE = /^scene:[a-z0-9][a-z0-9-]*$/;
const ROUTE = /^\/(?:[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)?$/;
const MAX_CHECKS = 20;
const MAX_STATEMENT = 600;
const MAX_TARGET_LENGTH = 180;
export const REQUIRED_WIDTHS = Object.freeze([375, 1280]);

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const validTarget = target => typeof target === "string" && target.length <= MAX_TARGET_LENGTH &&
  (SCENE.test(target) || (ROUTE.test(target) && !target.split("/").some(piece => piece === "." || piece === "..")));
const sourceKey = ({ id, path }) => id === "summary" ? id : path;
const sourceLine = line => line.trim().replace(/^[-*+]\s+/, "");
const identity = ({ source, statement }) => JSON.stringify([source, statement]);

export class ScreenScopeError extends Error {}

function invalid(reason) { throw new ScreenScopeError("Screen checks: " + reason); }

export function readScreenChecks(markdown) {
  const body = String(markdown ?? "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  let fence = null;
  let headings = 0;
  for (const line of body.split(/\r?\n/)) {
    const marker = /^\s*(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (fence === null && HEADING.test(line)) headings++;
  }
  if (!headings) return [];
  if (headings !== 1) invalid("use exactly one heading.");
  const block = /^\x60{3}json[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/.exec(section(body, TITLE));
  if (!block) invalid("use a single fenced JSON object.");
  let spec;
  try { spec = JSON.parse(block[1]); }
  catch { invalid("the JSON is not valid."); }
  if (!exactKeys(spec, ["version", "checks"]) || spec.version !== 1 ||
    !Array.isArray(spec.checks) || spec.checks.length < 1 || spec.checks.length > MAX_CHECKS) {
    invalid("expected version 1 and one to 20 checks.");
  }
  const seen = new Set();
  return spec.checks.map((check, i) => {
    const label = "check " + (i + 1);
    if (!exactKeys(check, ["source", "statement", "target"]) ||
      typeof check.source !== "string" || (check.source !== "summary" && !DOC.test(check.source)) ||
      typeof check.statement !== "string" || check.statement.length > MAX_STATEMENT || check.statement.length === 0 ||
      /[\r\n]/.test(check.statement) || /^\[before the change\](?:\s|$)/i.test(check.statement) ||
      sourceLine(check.statement) !== check.statement || !validTarget(check.target)) {
      invalid(label + " needs a source, one exact source line, and an exact route or scene target.");
    }
    const key = identity(check);
    if (seen.has(key)) invalid(label + " repeats an assertion; use a separate assertion for each state.");
    seen.add(key);
    const { source, statement, target } = check;
    return { source, statement, target };
  });
}

function eligibleLines(text) {
  let fence = null;
  return text.split(/\r?\n/).flatMap((line, index) => {
    const marker = /^\s*(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      return [];
    }
    return fence || /^\s*#/.test(line) || !line.trim() ? [] : [[index, sourceLine(line)]];
  });
}

export function matchScreenChecks(sources, checks) {
  if (!checks.length) return { legacy: sources, scoped: [] };
  const available = sources.map(source => ({ source, lines: eligibleLines(source.text), claimed: new Set() }));
  const scoped = checks.map(({ source, statement, target }, index) => {
    const item = available.find(candidate => sourceKey(candidate.source) === source);
    const matching = item?.lines.filter(([, line]) => line === statement) ?? [];
    if (matching.length !== 1) invalid("check " + (index + 1) + " must match one complete line in its Summary or linked document.");
    item.claimed.add(matching[0][0]);
    return { source: item.source.id, text: statement, summary: item.source.id === "summary", changes: true, before: false, target };
  });
  const scopedTexts = new Set(scoped.map(statement => statement.text));
  const legacy = available.map(({ source, lines, claimed }) => {
    // A verbatim copy left unscoped elsewhere would silently undo the state binding.
    if (lines.some(([index, line]) => !claimed.has(index) && scopedTexts.has(line))) {
      invalid("a scoped assertion is also present as an unscoped source line.");
    }
    return { ...source, text: source.text.split(/\r?\n/).filter((_, index) => !claimed.has(index)).join("\n").trim() };
  }).filter(source => source.text);
  return { legacy, scoped };
}

export const screenCheckTargets = checks => [...new Set(checks.map(check => check.target))].sort();

export function matchingCapturePlan(report, checks) {
  return Array.isArray(report.retainedHeadTargets) &&
    JSON.stringify(report.retainedHeadTargets) === JSON.stringify(screenCheckTargets(checks));
}

export function scopedMissingScenes(statements, screens) {
  return statements.filter(statement => statement.target && REQUIRED_WIDTHS.some(width => {
    const matching = screens.filter(screen => screen.route === statement.target && screen.width === width);
    return matching.length !== 1 || !matching[0].answers.some(answer =>
      answer.number === statement.number && (answer.verdict === "held" || answer.verdict === "not_held"));
  }));
}
