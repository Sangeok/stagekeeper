import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { repositoryRoot, testSources } from "./files.mjs";
import { inspectTestWriting } from "./rules.mjs";

const USAGE = `Usage: npm run verify:test-writing -- [--base <ref> | --all]
       node scripts/checks/test-writing/cli.mjs [--repo <directory>] [--base <ref> | --all]

Compare the current tracked and non-ignored untracked test files with HEAD or --base.
Use --all to report existing findings across all test files.
Exit 0 for no errors, 1 for test writing errors, and 2 if the check cannot run.`;

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--all" && !options.all) options.all = true;
    else if ((arg === "--repo" || arg === "--base") && options[arg.slice(2)] === undefined) {
      const value = argv[++index];
      if (!value || value.startsWith("-")) throw new Error(`${arg} needs a value`);
      options[arg.slice(2)] = value;
    } else {
      throw new Error(`Unexpected argument ${JSON.stringify(arg)}`);
    }
  }
  if (options.all && options.base) throw new Error("--all and --base cannot be combined");
  return { ...options, base: options.base ?? "HEAD" };
}

function loadTypeScript(repo) {
  try {
    return createRequire(path.join(repo, "package.json"))("typescript");
  } catch (error) {
    throw new Error(`Cannot load TypeScript from ${repo}. Run npm ci in the repository. ${error.message}`, { cause: error });
  }
}

function addedDiagnostics(current, previous) {
  const countByKey = new Map();
  const keyOf = ({ rule, key }) => JSON.stringify([rule, key]);
  for (const diagnostic of previous) {
    const key = keyOf(diagnostic);
    countByKey.set(key, (countByKey.get(key) ?? 0) + 1);
  }
  return current.filter(diagnostic => {
    const key = keyOf(diagnostic);
    const count = countByKey.get(key) ?? 0;
    if (!count) return true;
    countByKey.set(key, count - 1);
    return false;
  });
}

function inspect({ repo, base, all, ts }) {
  const diagnostics = [];
  let files = 0;
  for (const { file, text, before, beforeFile } of testSources({ repo, base, all })) {
    const current = inspectTestWriting({ text, file, ts });
    const previous = before === undefined ? [] : inspectTestWriting({ text: before, file: beforeFile, ts });
    diagnostics.push(...addedDiagnostics(current, previous).map(diagnostic => ({ file, ...diagnostic })));
    files++;
  }
  const errors = diagnostics.filter(diagnostic => diagnostic.severity === "error").length;
  return { diagnostics, files, errors, warnings: diagnostics.length - errors };
}

const singleLine = text => text.replace(/[\p{Cc}\u2028\u2029]/gu, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function formatDiagnostic({ file, line, column, severity, rule, message, fix }) {
  return singleLine(`${file}:${line}:${column} ${severity} [${rule}] ${message} ${fix}`);
}

export function formatCounts({ files, errors, warnings }) {
  return `Test writing checks: ${files} test file(s), ${errors} error(s), ${warnings} warning(s).`;
}

function reportConsole(result) {
  for (const diagnostic of result.diagnostics) console.log(formatDiagnostic(diagnostic));
  console.log(formatCounts(result));
}

export function runCli(argv, { report = reportConsole, fail = console.error } = {}) {
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0])) {
    console.log(USAGE);
    return 0;
  }

  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    fail(`${error.message}\n${USAGE}`);
    return 2;
  }

  try {
    const repo = repositoryRoot(options.repo ?? process.cwd());
    const result = inspect({ ...options, repo, ts: loadTypeScript(repo) });
    report(result);
    return result.errors ? 1 : 0;
  } catch (error) {
    fail(`Test writing checks could not run: ${singleLine(error.message)}`);
    return 2;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = runCli(process.argv.slice(2));
}
