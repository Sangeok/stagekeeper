import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import { collectChanges, compareTests, declaredReasons, evalsToRun, importedFiles, judge, settingChanges, summary } from "./changes.mjs";

const compare = (before, after) => compareTests({ file: "x.test.mjs", before, after, ts });

describe("compareTests", () => {
  it("lists removed tests, newly skipped tests and tests with fewer assertions", () => {
    const before = 'describe("s", () => { it("a", () => { assert.ok(1 + f()); }); it("b", () => { assert.ok(g()); assert.ok(h()); }); it("c", () => { assert.ok(k()); }); it("d", { skip: cond }, () => { assert.ok(m()); }); });';
    const after = 'describe("s", () => { it("b", () => { assert.ok(g()); }); it("c", { skip: !process.env.DB }, () => { assert.ok(k()); }); it("d", { skip: cond }, () => { assert.ok(m()); }); it("e", () => { assert.ok(n()); }); });';
    assert.deepEqual(compare(before, after), { file: "x.test.mjs", deleted: false, removed: ["s > a"], skipped: ["s > c"], fewer: [{ test: "s > b", before: 2, after: 1 }] });
  });

  it("counts a skip by name and by a call on the test context as a new skip", () => {
    const before = 'it("a", () => { assert.ok(f()); }); it("b", t => { assert.ok(g()); });';
    const after = 'it.skip("a", () => { assert.ok(f()); }); it("b", t => { if (!ready) return t.skip(); assert.ok(g()); });';
    assert.deepEqual(compare(before, after).skipped, ["a", "b"]);
  });

  it("lists every test of a deleted file", () => {
    assert.deepEqual(compare('it("a", () => { assert.ok(f()); }); it("b", () => {});', null), { file: "x.test.mjs", deleted: true, removed: ["a", "b"], skipped: [], fewer: [] });
  });
});

describe("declaredReasons", () => {
  it("reads one reason per file from the section and ignores comments and other sections", () => {
    const body = ["## Summary", "- a.test.mjs: not this one", "## Test changes", "<!-- - b.test.mjs: example -->", "- `lib/x.test.mjs`: the feature was removed", "* lib/y.test.mjs: ", "- lib/z.test.mjs: kept the case in z2", "## Verification", "- lib/w.test.mjs: later section"].join("\n");
    assert.deepEqual([...declaredReasons(body)], [["lib/x.test.mjs", "the feature was removed"], ["lib/z.test.mjs", "kept the case in z2"]]);
  });

  it("reads the section only under its heading", () => {
    const body = heading => `## Summary\n\n${heading}\n\n- lib/x.test.mjs: the feature was removed\n\n## Verification\n`;
    assert.deepEqual([...declaredReasons(body("## Test changes"))], [["lib/x.test.mjs", "the feature was removed"]]);
    assert.deepEqual([...declaredReasons(body("## 테스트 변경"))], []);
  });
});

describe("judge", () => {
  const changes = [
    { file: "lib/x.test.mjs", removed: ["a"], skipped: [], fewer: [] },
    { file: "lib/y.test.mjs", removed: [], skipped: [], fewer: [{ test: "b", before: 2, after: 1 }] },
    { file: "lib/z.test.mjs", removed: [], skipped: [], fewer: [] },
  ];

  it("fails while a listed file has no reason", () => {
    const verdict = judge({ changes, settings: [], body: "## Test changes\n- lib/x.test.mjs: removed with the feature" });
    assert.equal(verdict.state, "failure");
    assert.deepEqual(verdict.missing, ["lib/y.test.mjs"]);
    assert.match(verdict.description, /^1 test file\(s\) need a reason/);
  });

  it("passes when every listed file has a reason and reports changed checker settings", () => {
    const verdict = judge({ changes, settings: [".github/workflows/check.yml"], body: "## Test changes\n- lib/x.test.mjs: removed with the feature\n- lib/y.test.mjs: merged two checks" });
    assert.equal(verdict.state, "success");
    assert.equal(verdict.description, "2 test file(s) weakened, each with a reason; checker settings changed: 1");
    assert.ok(verdict.description.length <= 140);
    assert.match(summary({ changes, settings: [".github/workflows/check.yml"], verdict }), /\| lib\/y\.test\.mjs \|  \|  \| b \(2→1\) \| merged two checks \|/);
  });

  it("passes a pull request that weakens no test without a section", () => {
    assert.equal(judge({ changes: [changes[2]], settings: [], body: "" }).state, "success");
  });
});

describe("judge with the evaluator", () => {
  const changes = [{ file: "lib/x.test.mjs", removed: [], skipped: [], fewer: [] }];
  const evaluation = {
    model: "m",
    results: [
      { id: "lib/x.test.mjs#1", file: "lib/x.test.mjs", verdict: "looser", reason: "equal became ok" },
      { id: "lib/x.test.mjs#2", file: "lib/x.test.mjs", verdict: "same", reason: "rename" },
      { id: "lib/w.test.mjs#1", file: "lib/w.test.mjs", verdict: null, reason: "too large to evaluate" },
    ],
  };

  it("fails while a looser or longer file has no reason and reports hunks it could not evaluate", () => {
    const verdict = judge({ changes, settings: [], body: "", evaluation });
    assert.equal(verdict.state, "failure");
    assert.deepEqual(verdict.missing, ["lib/x.test.mjs"]);
    assert.match(summary({ changes, settings: [], verdict, evaluation }), /\| lib\/x\.test\.mjs#1 \| looser \| equal became ok \| \*\*missing\*\* \|[\s\S]*- lib\/w\.test\.mjs#1: too large to evaluate/);
  });

  it("passes with a reason and leaves hunks it could not evaluate as a report", () => {
    const verdict = judge({ changes, settings: [], body: "## Test changes\n- lib/x.test.mjs: accepts the new message format", evaluation });
    assert.equal(verdict.state, "success");
    assert.equal(verdict.description, "1 test file(s) weakened, each with a reason; not evaluated: 1");
  });

  it("is an error when the evaluator could not run and nothing else is missing", () => {
    assert.equal(judge({ changes, settings: [], body: "", evaluation: { model: "m", error: "claude exited with 1" } }).state, "error");
    const removed = [{ file: "lib/x.test.mjs", removed: ["a"], skipped: [], fewer: [] }];
    assert.equal(judge({ changes: removed, settings: [], body: "", evaluation: { model: "m", error: "claude exited with 1" } }).state, "failure");
  });
});

describe("evalsToRun", () => {
  it("names the evals whose watched files or folders changed", () => {
    const evals = [{ name: "test-weakening", watch: [".github/actions/test-weakening/evaluator-prompt.md", "evals/test-weakening/"] }, { name: "other", watch: ["x.mjs"] }];
    assert.deepEqual(evalsToRun(["src/a.ts", "evals/test-weakening/cases.jsonl", ".github/actions/test-weakening/evaluator-prompt.md"], evals), [{ name: "test-weakening", changed: [".github/actions/test-weakening/evaluator-prompt.md", "evals/test-weakening/cases.jsonl"] }]);
  });
});

describe("checker settings", () => {
  it("watches the checker, the workflows, the integration script and files that test commands import", () => {
    const scripts = { test: "node --import ./tests/setup.mjs --import tsx --test a.test.mjs", other: "node --import ./tests/unused.mjs" };
    const imported = importedFiles(scripts, "run: npm test");
    assert.deepEqual(imported, ["tests/setup.mjs"]);
    assert.deepEqual(settingChanges(["src/a.ts", "tests/setup.mjs", ".github/actions/test-weakening/coverage.mjs", ".github/workflows/check.yml", "tests/unused.mjs", "package.json"], imported), [".github/actions/test-weakening/coverage.mjs", ".github/workflows/check.yml", "tests/setup.mjs"]);
  });

  it("reports test writing checker changes in the review settings only", () => {
    const settings = settingChanges(["scripts/checks/test-writing/rules.mjs", "scripts/checks/test-writing-other.mjs", "scripts/checks/verify-docs.mjs"], []);
    const verdict = judge({ changes: [], settings, body: "" });
    assert.deepEqual(settings, ["scripts/checks/test-writing/rules.mjs"]);
    assert.deepEqual([verdict.state, verdict.missing], ["success", []]);
    assert.match(summary({ changes: [], settings, verdict }), /scripts\/checks\/test-writing\/rules\.mjs/);
  });
});

describe("collectChanges", () => {
  it("compares the tests of a commit with its base and skips added files", t => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "test-changes-"));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    const put = (file, text) => {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), text);
    };
    const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    const commit = message => {
      git("add", "-A");
      git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", message);
    };
    put("package.json", JSON.stringify({ scripts: { test: "node --test" } }));
    put("lib/a.test.mjs", 'it("a", () => { assert.ok(f()); }); it("b", () => { assert.ok(g()); });');
    put("lib/gone.test.mjs", 'it("g", () => { assert.ok(h()); });');
    put("evals/judge/eval.json", JSON.stringify({ watch: ["lib/a.test.mjs"] }));
    git("init", "-q");
    commit("base");
    put("lib/a.test.mjs", 'it("a", () => { assert.ok(f()); });');
    rmSync(path.join(repo, "lib/gone.test.mjs"));
    put("lib/new.test.mjs", 'it("n", () => {});');
    put(".github/workflows/check.yml", "jobs: {}\n");
    commit("change");
    const { changes, settings, evals } = collectChanges({ repo, base: "HEAD~1", ts });
    assert.deepEqual(changes, [
      { file: "lib/a.test.mjs", deleted: false, removed: ["b"], skipped: [], fewer: [] },
      { file: "lib/gone.test.mjs", deleted: true, removed: ["g"], skipped: [], fewer: [] },
    ]);
    assert.deepEqual(settings, [".github/workflows/check.yml"]);
    assert.deepEqual(evals, [{ name: "judge", changed: ["lib/a.test.mjs"] }]);
  });
});
