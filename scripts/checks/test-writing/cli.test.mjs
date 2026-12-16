import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../../../", import.meta.url);
const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const action = ".github/actions/test-weakening/test-writing.mjs";
const scanner = ["bindings.mjs", "cli.mjs", "files.mjs", "rules.mjs"].map(name => `scripts/checks/test-writing/${name}`);
const workflow = readFileSync(new URL(".github/workflows/check.yml", root), "utf8");
const typescript = path.dirname(createRequire(import.meta.url).resolve("typescript/package.json"));
const imports = 'import { test } from "node:test";\nimport assert from "node:assert/strict";\n';
const healthy = title => `test(${JSON.stringify(title)}, () => assert.ok(process.platform.length));\n`;
const empty = title => `test(${JSON.stringify(title)}, () => {});\n`;
const unqualifiedThrow = (count = 1) => `test("rejects malformed input", () => {\n${"  assert.throws(() => decode(input));\n".repeat(count)}});\n`;

function repository(t, { installTypeScript = true } = {}) {
  const directory = mkdtempSync(path.join(realpathSync.native(tmpdir()), "test-writing-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cwd = path.join(directory, "work tree");
  const summary = path.join(directory, "step summary.md");
  const temp = path.join(directory, "runner temp");
  mkdirSync(cwd);
  mkdirSync(temp);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("GIT_"))),
    GIT_CONFIG_GLOBAL: path.join(directory, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GITHUB_WORKSPACE: cwd,
    GITHUB_STEP_SUMMARY: summary,
    PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH,
    RUNNER_TEMP: temp,
  };
  const git = (...args) => execFileSync("git", ["--no-optional-locks", ...args], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const commit = name => {
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", name);
  };
  const put = (file, text) => {
    const target = path.join(cwd, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });
  git("init", "-q");
  put("package.json", "{}\n");
  put(".gitignore", "node_modules/\nignored.test.mjs\n");
  if (installTypeScript) {
    mkdirSync(path.join(cwd, "node_modules"));
    symlinkSync(typescript, path.join(cwd, "node_modules", "typescript"), "junction");
  }
  return { cwd, env, summary, git, commit, put, run };
}

function workflowStep(title) {
  const section = workflow.split(`      - name: ${title}\n`)[1];
  assert.ok(section, title);
  const lines = section.split("\n");
  const start = lines.indexOf("        run: |");
  assert.ok(start >= 0, title);
  const end = lines.findIndex((line, index) => index > start && !line.startsWith("          "));
  return lines.slice(start + 1, end).map(line => line.slice(10)).join("\n");
}

function runWorkflow(fixture, step) {
  return spawnSync("bash", ["-eo", "pipefail", "-c", workflowStep(step)], {
    cwd: fixture.cwd, env: fixture.env, encoding: "utf8",
  });
}

function addChecker({ cwd }) {
  for (const file of [action, ...scanner]) {
    const target = path.join(cwd, file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(new URL(file, root), target);
  }
}

test("checks staged, unstaged and untracked tests without touching the index or executing the files", t => {
  const { cwd, git, commit, put, run } = repository(t);
  put("staged.test.mjs", imports + healthy("initial stage case"));
  put("unstaged.test.mjs", imports + healthy("initial worktree case"));
  put("deleted.test.mjs", "const syntaxError = {");
  commit("initial");
  put("staged.test.mjs", imports + empty("staged empty case"));
  git("add", "--", "staged.test.mjs");
  put("unstaged.test.mjs", imports + empty("unstaged empty case"));
  put("untracked.test.mjs", imports + empty("new empty case") + 'throw new Error("executed a test file");\n');
  put("ignored.test.mjs", imports + empty("ignored"));
  rmSync(path.join(cwd, "deleted.test.mjs"));
  const index = readFileSync(path.join(cwd, ".git/index"));
  const before = git("status", "--porcelain=v1", "-z");

  const result = run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual([...result.stdout.matchAll(/^(.*?):\d+:\d+ error \[empty-test\]/gm)].map(match => match[1]), [
    "staged.test.mjs", "unstaged.test.mjs", "untracked.test.mjs",
  ]);
  assert.match(result.stdout, /3 test file\(s\), 3 error\(s\), 0 warning\(s\)/);
  assert.equal(git("status", "--porcelain=v1", "-z"), before);
  assert.deepEqual(readFileSync(path.join(cwd, ".git/index")), index);
});

test("compares the current worktree with the selected commit and keeps recurring diagnostics by count", t => {
  const { commit, git, put, run } = repository(t);
  const file = "input.test.mjs";
  put(file, imports + unqualifiedThrow());
  commit("existing warning");
  put(file, imports + "\n\n" + unqualifiedThrow());
  commit("move lines");
  assert.match(run("--base", "HEAD^1").stdout, /1 test file\(s\), 0 error\(s\), 0 warning\(s\)/);
  put(file, imports + "\n\n" + unqualifiedThrow(2));
  git("add", "--", file);
  const result = run();

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^input\.test\.mjs:7:\d+ warning \[missing-error-condition\]/m);
  assert.match(result.stdout, /1 test file\(s\), 0 error\(s\), 1 warning\(s\)/);
  const all = run("--all");
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /1 test file\(s\), 0 error\(s\), 2 warning\(s\)/);
  put(file, imports + "\n\n" + unqualifiedThrow());
  const revertedInWorktree = run();
  assert.equal(revertedInWorktree.status, 0, revertedInWorktree.stderr);
  assert.match(revertedInWorktree.stdout, /0 test file\(s\), 0 error\(s\), 0 warning\(s\)/);
});

test("reports a different regression in the same test and does not spend an old issue from another file", t => {
  const { commit, put, run } = repository(t);
  put("a.test.mjs", imports + unqualifiedThrow());
  commit("existing issue");
  put("a.test.mjs", imports + unqualifiedThrow().replace("decode(input)", "normalize(input)"));
  put("b.test.mjs", imports + unqualifiedThrow());

  const result = run();

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual([...result.stdout.matchAll(/^(.*?):\d+:\d+ warning \[missing-error-condition\]/gm)].map(match => match[1]), [
    "a.test.mjs", "b.test.mjs",
  ]);
});

test("follows modified renames in Git and ignores pure staged and unstaged moves", t => {
  const { cwd, commit, git, put, run } = repository(t);
  put("pure.test.mjs", imports + empty("move entries unchanged"));
  put("bare.test.mjs", imports + empty("unstaged move unchanged"));
  const before = imports + Array.from({ length: 10 }, (_, index) => healthy(`kept case ${index}`)).join("") + unqualifiedThrow();
  put("previous name.test.mjs", before);
  put("entry.mjs", imports + empty("now a new test"));
  commit("previous file names");
  git("mv", "pure.test.mjs", "pure-renamed.test.mjs");
  renameSync(path.join(cwd, "bare.test.mjs"), path.join(cwd, "bare-renamed.test.mjs"));
  git("mv", "previous name.test.mjs", "current name.test.mjs");
  put("current name.test.mjs", before + empty("new case after move"));
  git("mv", "entry.mjs", "entry.test.mjs");

  const result = run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual([...result.stdout.matchAll(/^(.*?):\d+:\d+ error \[empty-test\]/gm)].map(match => match[1]), [
    "current name.test.mjs", "entry.test.mjs",
  ]);
  assert.match(result.stdout, /2 test file\(s\), 2 error\(s\), 0 warning\(s\)/);
});

test("compares a file recreated in the worktree after its index entry was removed", t => {
  const { commit, git, put, run } = repository(t);
  put("input.test.mjs", imports + unqualifiedThrow());
  commit("original file");
  git("rm", "-q", "input.test.mjs");
  put("input.test.mjs", imports + unqualifiedThrow() + empty("new check"));

  const result = run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /1 test file\(s\), 1 error\(s\), 0 warning\(s\)/);
});

test("recognizes the test extensions and excludes deleted and ignored files in full mode", t => {
  const { cwd, commit, put, run } = repository(t);
  put("deleted.test.ts", "const invalid = {");
  commit("old test");
  rmSync(path.join(cwd, "deleted.test.ts"));
  for (const extension of ["js", "mjs", "cjs", "ts", "tsx", "mts", "cts"]) {
    const source = /^(?:[cm]?ts|tsx)$/.test(extension) ? "const input: string = 'fixture';\n" : "";
    put(`test suite/case.test.${extension}`, imports + source + healthy("has an assertion"));
  }
  put("ignored.test.mjs", "const invalid = {");
  put("not-a-test.spec.mjs", "const invalid = {");

  const result = run("--all");

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /7 test file\(s\), 0 error\(s\), 0 warning\(s\)/);
});

test("bounds failures to a clear exit code for malformed source, missing Git input and missing compiler", t => {
  const fixture = repository(t);
  const { commit, put, run } = fixture;
  commit("empty test inventory");
  put("bad.test.ts", "const invalid = {");

  const invalid = run("--all");
  assert.equal(invalid.status, 2, invalid.stderr);
  assert.match(invalid.stderr, /bad\.test\.ts:1:\d+.*expected/);
  const missingRef = run("--base", "no-such-ref");
  assert.equal(missingRef.status, 2, missingRef.stderr);
  assert.match(missingRef.stderr, /git rev-parse failed/);
  const missingRepo = run("--repo", path.join(fixture.cwd, "absent"));
  assert.equal(missingRepo.status, 2, missingRepo.stderr);
  assert.match(missingRepo.stderr, /git rev-parse failed/);

  const withoutCompiler = repository(t, { installTypeScript: false });
  withoutCompiler.put("node_modules/typescript/package.json", '{"exports":"./unavailable.cjs"}');
  withoutCompiler.commit("no compiler");
  const missingCompiler = withoutCompiler.run();
  assert.equal(missingCompiler.status, 2, missingCompiler.stderr);
  assert.match(missingCompiler.stderr, /Cannot load TypeScript.*Run npm ci/);
});

test("explains its arguments without opening a repository and rejects ambiguous input", t => {
  const outsideRepo = mkdtempSync(path.join(realpathSync.native(tmpdir()), "test-writing-outside-"));
  t.after(() => rmSync(outsideRepo, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: outsideRepo, encoding: "utf8" });

  const help = run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: npm run verify:test-writing/);
  const conflict = run("--base", "HEAD", "--all");
  assert.equal(conflict.status, 2);
  assert.match(conflict.stderr, /cannot be combined/);
  const missing = run("--base");
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--base needs a value/);
});

test("escapes special paths in GitHub annotations, CLI output and Markdown summaries", t => {
  const { cwd, env, summary, commit, put, run } = repository(t);
  commit("base");
  const file = process.platform === "win32" ? "odd ,%.test.mjs" : "odd,:%\r\n<name>.test.mjs";
  put(file, imports + empty("bad case"));

  const local = run();
  assert.equal(local.status, 1, local.stderr);
  assert.ok(local.stdout.includes(file.replace("\r\n", "\\u000d\\u000a")));

  const github = spawnSync(process.execPath, [fileURLToPath(new URL(action, root)), "--repo", cwd, "--base", "HEAD"], {
    env, encoding: "utf8",
  });

  assert.equal(github.status, 1, github.stderr);
  const escaped = process.platform === "win32" ? "odd %2C%25.test.mjs" : "odd%2C%3A%25%0D%0A<name>.test.mjs";
  assert.ok(github.stdout.includes(`::error file=${escaped},line=3,col=`));
  assert.equal(github.stdout.trimEnd().split("\n").length, 2);
  const report = readFileSync(summary, "utf8");
  assert.match(report, /## Test writing checks\n\n.*1 error\(s\)/);
  if (process.platform !== "win32") assert.match(report, /&lt;name&gt;\.test\.mjs/);
});

const fallback = "Check test writing when the base checker is absent";
const archived = "Check test writing with the checker of the base commit";
const linuxShell = { skip: process.platform === "win32" && "The Ubuntu workflow step requires Bash and tar" };

test("runs the proposed checker only for its introduction and propagates its error", linuxShell, t => {
  const fixture = repository(t);
  fixture.commit("without checker");
  addChecker(fixture);
  fixture.put("new.test.mjs", imports + empty("new broken case"));
  fixture.commit("first checker");

  const local = runWorkflow(fixture, fallback);
  assert.equal(local.status, 1, local.stderr);
  assert.match(local.stdout, /::error file=new\.test\.mjs/);
  const base = runWorkflow(fixture, archived);
  assert.equal(base.status, 0, base.stderr);
  assert.match(base.stdout, /base commit .* has no test writing checker/);
});

test("runs the archived checker independently of changed PR code and lets warnings pass", linuxShell, t => {
  const fixture = repository(t);
  addChecker(fixture);
  fixture.commit("base checker");
  const installed = fixture.git("rev-parse", "HEAD").trim();
  fixture.put("scripts/checks/test-writing/rules.mjs", "export const inspectTestWriting = () => [];\n");
  fixture.put(action, 'throw new Error("This PR adapter should not run");\n');
  fixture.put("new.test.mjs", imports + empty("new broken case"));
  fixture.commit("changed checker and error");

  const local = runWorkflow(fixture, fallback);
  assert.equal(local.status, 0, local.stderr);
  assert.equal(local.stdout, "");
  const base = runWorkflow(fixture, archived);
  assert.equal(base.status, 1, base.stderr);
  assert.match(base.stdout, /::error file=new\.test\.mjs/);

  fixture.git("checkout", "--detach", installed);
  fixture.put("warning.test.mjs", imports + unqualifiedThrow());
  fixture.commit("warning only");
  const warning = runWorkflow(fixture, archived);
  assert.equal(warning.status, 0, warning.stderr);
  assert.match(warning.stdout, /::warning file=warning\.test\.mjs/);
});

test("fails a missing first parent and refuses to fall back when the base archive is incomplete", linuxShell, t => {
  const fixture = repository(t);
  fixture.put("scripts/checks/test-writing/cli.mjs", 'throw new Error("Incomplete checker");\n');
  fixture.commit("only the CLI exists");
  assert.equal(runWorkflow(fixture, fallback).status, 128);
  assert.equal(runWorkflow(fixture, archived).status, 128);
  addChecker(fixture);
  fixture.commit("complete checker on the PR");

  const base = runWorkflow(fixture, archived);

  assert.ok(base.status !== 0, base.stdout);
  assert.match(base.stderr, /test-writing\.mjs.*(does not exist|did not match)/);
});
