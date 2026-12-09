import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assertionCounts, skippedTests } from "./assertions.mjs";
import { invokedScripts, isTestFile } from "./coverage.mjs";

export const SECTION = "## 테스트 변경";
const DESCRIPTION_LIMIT = 140;
const SETTING_FILES = Object.freeze([".github/workflows/check.yml", ".github/workflows/test-changes.yml", "scripts/test-server-integration.mjs"]);
const CHECKER_DIRECTORY = ".github/actions/test-weakening/";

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
  return paths.filter(file => watched.has(file) || file.startsWith(CHECKER_DIRECTORY)).sort();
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

export function judge({ changes, settings, body }) {
  const listed = changes.filter(needsReason);
  const reasons = declaredReasons(body);
  const missing = listed.filter(change => !reasons.has(change.file)).map(change => change.file);
  const state = missing.length ? "failure" : "success";
  const parts = [];
  if (missing.length) parts.push(`${missing.length} test file(s) need a reason under "${SECTION}"`);
  else if (listed.length) parts.push(`${listed.length} test file(s) weakened, each with a reason`);
  else parts.push("No existing test was removed, skipped or lost an assertion");
  if (settings.length) parts.push(`checker settings changed: ${settings.length}`);
  return { state, description: parts.join("; ").slice(0, DESCRIPTION_LIMIT), listed: listed.map(change => change.file), missing, reasons: Object.fromEntries(reasons) };
}

const quote = text => text.replace(/\|/g, "\\|");

export function summary({ changes, settings, verdict }) {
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
  if (settings.length) lines.push("", "Checker settings changed by this pull request:", ...settings.map(file => `- ${file}`));
  const unparsed = changes.filter(change => change.unparsed).map(change => change.file);
  if (unparsed.length) lines.push("", `Not parsed: ${unparsed.join(", ")}`);
  lines.push("", "Rules: docs/architecture/test-writing.md section 7.");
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
  return { changes, settings };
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
  const { changes, settings } = collectChanges({ repo, base, head: value("--head") ?? "HEAD", ts });
  const verdict = judge({ changes, settings, body });
  const result = { state: verdict.state, description: verdict.description, summary: summary({ changes, settings, verdict }) };
  if (out) writeFileSync(out, JSON.stringify(result));
  console.log(result.summary);
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exitCode = main(process.argv.slice(2));
