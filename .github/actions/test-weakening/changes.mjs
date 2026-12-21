import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assertionCounts, skippedTests } from "./assertions.mjs";
import { invokedScripts, isTestFile } from "./coverage.mjs";
import { FLAGGED } from "./evaluate.mjs";

export const SECTION = "## Test changes";
const DESCRIPTION_LIMIT = 140;
const SETTING_FILES = Object.freeze([".github/workflows/check.yml", ".github/workflows/test-changes.yml", "scripts/test-server-integration.mjs"]);
const CHECKER_DIRECTORIES = [".github/actions/test-weakening/", "scripts/checks/test-writing/"];

export function compareTests({ file, before, after, ts }) {
  const was = before === null ? {} : assertionCounts(before, file, ts);
  const is = after === null ? {} : assertionCounts(after, file, ts);
  if (!was || !is) return { file, unparsed: true, removed: [], skipped: [], fewer: [] };
  const wasSkipped = before === null ? new Set() : skippedTests(before, file, ts) ?? new Set();
  const isSkipped = after === null ? new Set() : skippedTests(after, file, ts) ?? new Set();
  const removed = Object.keys(was).filter(test => !(test in is));
  const skipped = Object.keys(was).filter(test => test in is && isSkipped.has(test) && !wasSkipped.has(test));
  const fewer = Object.keys(was).filter(test => test in is && is[test] < was[test]).map(test => ({ test, before: was[test], after: is[test] }));
  return { file, deleted: after === null, removed, skipped, fewer };
}

export const needsReason = change => change.removed.length > 0 || change.skipped.length > 0 || change.fewer.length > 0;

export function importedFiles(scripts, workflow) {
  const found = new Set();
  for (const name of invokedScripts(scripts, workflow)) for (const match of scripts[name].matchAll(/--(?:import|require)[ =]+["']?(\.{0,2}\/[^\s"']+)/g)) found.add(path.posix.normalize(match[1]));
  return [...found];
}

export function settingChanges(paths, imported) {
  const watched = new Set([...SETTING_FILES, ...imported]);
  return paths.filter(file => watched.has(file) || CHECKER_DIRECTORIES.some(directory => file.startsWith(directory))).sort();
}

const stripComments = text => text.replace(/<!--[\s\S]*?-->/g, "");

export function declaredReasons(body) {
  const lines = stripComments(body ?? "").replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex(line => line.trim() === SECTION);
  const reasons = new Map();
  if (start < 0) return reasons;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2} /.test(line)) break;
    const match = /^\s*[-*]\s+`?([^`:\s][^`:]*?)`?\s*:\s*(\S.*)$/.exec(line);
    if (match) reasons.set(match[1].trim(), match[2].trim());
  }
  return reasons;
}

export function evalsToRun(paths, evals) {
  const watches = (file, entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry);
  return evals.map(entry => ({ name: entry.name, changed: paths.filter(file => (entry.watch ?? []).some(watched => watches(file, watched))).sort() })).filter(entry => entry.changed.length);
}

export function judge({ changes, settings, body, evaluation = null }) {
  const listed = changes.filter(needsReason);
  const reasons = declaredReasons(body);
  const results = evaluation?.results ?? [];
  const flagged = results.filter(result => FLAGGED.includes(result.verdict));
  const unevaluated = results.filter(result => result.verdict === null);
  const files = [...new Set([...listed.map(change => change.file), ...flagged.map(result => result.file)])];
  const missing = files.filter(file => !reasons.has(file)).sort();
  const state = missing.length ? "failure" : evaluation?.error ? "error" : "success";
  const parts = [];
  if (missing.length) parts.push(`${missing.length} test file(s) need a reason under "${SECTION}"`);
  else if (files.length) parts.push(`${files.length} test file(s) weakened, each with a reason`);
  else parts.push("No existing test was removed, skipped or lost an assertion");
  if (evaluation?.error) parts.push("the evaluator could not run; re-run this job");
  else if (unevaluated.length) parts.push(`not evaluated: ${unevaluated.length}`);
  if (settings.length) parts.push(`checker settings changed: ${settings.length}`);
  return { state, description: parts.join("; ").slice(0, DESCRIPTION_LIMIT), listed: listed.map(change => change.file), flagged, unevaluated, missing, reasons: Object.fromEntries(reasons) };
}

const quote = text => text.replace(/\|/g, "\\|");

function evaluationLines(evaluation, verdict) {
  if (!evaluation) return ["", "Evaluator: not run."];
  if (evaluation.error) return ["", `Evaluator: could not run (${evaluation.error}). Re-run this job.`];
  const lines = ["", `Evaluator (${evaluation.model}): ${evaluation.results.length} hunk(s), ${verdict.flagged.length} looser or longer, ${verdict.unevaluated.length} not evaluated.`];
  if (verdict.flagged.length) {
    lines.push("", "| Hunk | Verdict | Evaluator reason | Reason |", "| --- | --- | --- | --- |");
    for (const result of verdict.flagged) lines.push(`| ${quote(result.id)} | ${result.verdict} | ${quote(result.reason)} | ${quote(verdict.reasons[result.file] ?? "**missing**")} |`);
  }
  if (verdict.unevaluated.length) lines.push("", "Not evaluated:", ...verdict.unevaluated.map(result => `- ${result.id}: ${result.reason}`));
  return lines;
}

export function summary({ changes, settings, verdict, evaluation = null, evals = [] }) {
  const lines = ["## Test changes", "", `State: ${verdict.state}. ${verdict.description}.`];
  const listed = changes.filter(needsReason);
  if (listed.length) {
    lines.push("", "| File | Removed | Newly skipped | Fewer assertions | Reason |", "| --- | --- | --- | --- | --- |");
    for (const change of listed) {
      const fewer = change.fewer.map(entry => `${entry.test} (${entry.before}→${entry.after})`);
      const reason = verdict.reasons[change.file] ?? "**missing**";
      lines.push(`| ${quote(change.file)}${change.deleted ? " (deleted)" : ""} | ${quote(change.removed.join("; "))} | ${quote(change.skipped.join("; "))} | ${quote(fewer.join("; "))} | ${quote(reason)} |`);
    }
  }
  lines.push(...evaluationLines(evaluation, verdict));
  if (settings.length) lines.push("", "Checker settings changed by this pull request:", ...settings.map(file => `- ${file}`));
  if (evals.length) lines.push("", "Run these evals before merging (report only):", ...evals.map(entry => `- \`npm run evals -- ${entry.name}\`: ${entry.changed.join(", ")}`));
  const unparsed = changes.filter(change => change.unparsed).map(change => change.file);
  if (unparsed.length) lines.push("", `Not parsed: ${unparsed.join(", ")}`);
  lines.push("", "Rules: docs/architecture/testing/writing.md section 7.");
  return lines.join("\n");
}

const git = (repo, args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const show = (repo, spec) => {
  try {
    return git(repo, ["show", spec]);
  } catch {
    return null;
  }
};

export function collectChanges({ repo, base, head = "HEAD", ts }) {
  const rows = git(repo, ["diff", "--name-status", "-M", base, head]).split("\n").filter(Boolean).map(line => line.split("\t"));
  const paths = rows.flatMap(row => row.slice(1));
  const changes = [];
  for (const [status, first, second] of rows) {
    const beforePath = first;
    const afterPath = status.startsWith("R") ? second : first;
    if (!isTestFile(beforePath) && !isTestFile(afterPath)) continue;
    if (status === "A") continue;
    const before = isTestFile(beforePath) ? show(repo, `${base}:${beforePath}`) : null;
    const after = status === "D" || !isTestFile(afterPath) ? null : show(repo, `${head}:${afterPath}`);
    if (before === null) continue;
    changes.push(compareTests({ file: beforePath, before, after, ts }));
  }
  const read = file => show(repo, `${head}:${file}`) ?? "";
  const scripts = JSON.parse(read("package.json") || "{}").scripts ?? {};
  const settings = settingChanges(paths, importedFiles(scripts, read(".github/workflows/check.yml")));
  return { changes, settings, evals: evalsToRun(paths, readEvals(repo, base)) };
}

export function readEvals(repo, base) {
  let directories;
  try {
    directories = git(repo, ["ls-tree", "-d", "--name-only", base, "evals/"]).split("\n").filter(Boolean);
  } catch {
    return [];
  }
  return directories.flatMap(directory => {
    try {
      const entry = JSON.parse(show(repo, `${base}:${directory}/eval.json`) ?? "");
      return [{ name: path.posix.basename(directory), watch: Array.isArray(entry.watch) ? entry.watch : [] }];
    } catch {
      return [];
    }
  });
}

function main(argv) {
  const value = name => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : null;
  };
  const repo = path.resolve(value("--repo") ?? ".");
  const base = value("--base");
  const out = value("--out");
  let ts;
  try {
    ts = createRequire(path.join(repo, "package.json"))("typescript");
  } catch {
    console.error("typescript is not installed in the repository; run npm ci first");
    return 2;
  }
  const body = value("--body") ? readFileSync(value("--body"), "utf8") : "";
  const evaluation = value("--evaluation") ? JSON.parse(readFileSync(value("--evaluation"), "utf8")) : null;
  const { changes, settings, evals } = collectChanges({ repo, base, head: value("--head") ?? "HEAD", ts });
  const verdict = judge({ changes, settings, body, evaluation });
  const result = { state: verdict.state, description: verdict.description, summary: summary({ changes, settings, verdict, evaluation, evals }) };
  if (out) writeFileSync(out, JSON.stringify(result));
  console.log(result.summary);
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exitCode = main(process.argv.slice(2));
