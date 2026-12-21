import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assertionCounts, emptiedTests } from "./assertions.mjs";
import { filterFlags, filterSources, isTestFile, unrunTests } from "./coverage.mjs";
import { literalSkips } from "./skips.mjs";

const MAX_ANNOTATIONS = 10;

const git = (repo, args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
const gitText = (repo, spec) => {
  try {
    return git(repo, ["show", spec]);
  } catch {
    return null;
  }
};
const readOrNull = file => (existsSync(file) ? readFileSync(file, "utf8") : null);

export function inspectRepository({ repo, base, ts }) {
  const files = git(repo, ["ls-files"]).split("\n").filter(isTestFile);
  const read = file => readFileSync(path.join(repo, file), "utf8");
  const skips = [];
  const unparsed = [];
  for (const file of files) {
    const found = literalSkips(read(file), file, ts);
    if (found === null) unparsed.push(file);
    else skips.push(...found);
  }
  let emptied = [];
  if (base) {
    const changed = git(repo, ["diff", "--name-status", "-M", base, "HEAD"]).split("\n").filter(Boolean).map(line => line.split("\t"));
    const pairs = changed.filter(([status]) => status === "M" || status.startsWith("R")).map(parts => ({ before: parts[1], after: parts.at(-1) })).filter(pair => isTestFile(pair.after));
    const beforeOf = new Map(pairs.map(pair => [pair.after, pair.before]));
    emptied = emptiedTests({ files: pairs.map(pair => pair.after), before: file => gitText(repo, `${base}:${beforeOf.get(file)}`), after: file => readOrNull(path.join(repo, file)), ts });
  }
  const scripts = JSON.parse(read("package.json")).scripts ?? {};
  const workflow = read(".github/workflows/check.yml");
  const integration = readOrNull(path.join(repo, "scripts/test-server-integration.mjs"));
  const tsconfig = existsSync(path.join(repo, "tsconfig.json")) ? JSON.parse(read("tsconfig.json")) : null;
  const typeOnly = file => {
    const counts = assertionCounts(read(file), file, ts);
    return counts !== null && Object.keys(counts).length === 0;
  };
  const coverage = unrunTests({ files, scripts, workflow, integration, tsconfig, typeOnly, ts });
  const flags = filterFlags(filterSources({ scripts, invoked: coverage.invoked, workflow, integration, npmrc: readOrNull(path.join(repo, ".npmrc")) }));
  return { files: files.length, skips, emptied, unrun: coverage.unrun, flags, unparsed };
}

export function report(result) {
  const lines = [];
  for (const skip of result.skips) lines.push(`skip without a condition: ${skip.file}:${skip.line} ${skip.kind}`);
  for (const entry of result.emptied) lines.push(`test lost every assertion: ${entry.file} › ${entry.test}`);
  for (const file of result.unrun) lines.push(`test file not run by check.yml: ${file}. Add it to a test command that check.yml runs`);
  for (const flag of result.flags) lines.push(`test filter ${flag.flag} in ${flag.where}`);
  return lines;
}

function summary(result, problems) {
  const head = [`## Test weakening checks`, ``, `Test files: ${result.files}. Problems: ${problems.length}.`];
  const body = problems.length ? ["", ...problems.map(line => `- ${line}`)] : [];
  const unparsed = result.unparsed.length ? ["", `Not parsed (skip check skipped): ${result.unparsed.join(", ")}`] : [];
  return [...head, ...body, ...unparsed, "", "Rules: docs/architecture/testing/writing.md section 7."].join("\n");
}

function annotations(result) {
  const located = [
    ...result.skips.map(skip => ({ file: skip.file, line: skip.line, message: `skip without a condition: ${skip.kind}` })),
    ...result.emptied.map(entry => ({ file: entry.file, message: `test lost every assertion: ${entry.test}` })),
    ...result.unrun.map(file => ({ file, message: "test file not run by check.yml" })),
  ];
  return located.slice(0, MAX_ANNOTATIONS).map(entry => `::error file=${entry.file}${entry.line ? `,line=${entry.line}` : ""}::${entry.message.replace(/[\r\n%]/g, " ")}`);
}

function main(argv) {
  const value = name => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : null;
  };
  const repo = path.resolve(value("--repo") ?? ".");
  const base = value("--base");
  let ts;
  try {
    ts = createRequire(path.join(repo, "package.json"))("typescript");
  } catch {
    console.error("typescript is not installed in the repository; run npm ci first");
    return 2;
  }
  const result = inspectRepository({ repo, base, ts });
  const problems = report(result);
  for (const line of problems) console.log(line);
  for (const line of annotations(result)) console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary(result, problems)}\n`);
  console.log(`test weakening checks: ${result.files} test files, ${problems.length} problems`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exitCode = main(process.argv.slice(2));
