import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import { emptiedTests } from "./assertions.mjs";
import { inspectRepository, report } from "./check.mjs";
import { filterFlags, integrationPatterns, invokedScripts, testPatterns, unrunTests } from "./coverage.mjs";
import { literalSkips } from "./skips.mjs";

const kinds = (text, file = "x.test.mjs") => literalSkips(text, file, ts).map(found => found.kind);

describe("literalSkips", () => {
  it("finds skip and todo that no condition decides", () => {
    assert.deepEqual(kinds('it.skip("a", () => {});'), ["it.skip()"]);
    assert.deepEqual(kinds('describe.todo("a", () => {});'), ["describe.todo()"]);
    assert.deepEqual(kinds('test("a", { skip: true }, () => {});'), ["{ skip: true }"]);
    assert.deepEqual(kinds('it("a", { todo: "later" }, () => {});'), ['{ todo: "later" }']);
    assert.deepEqual(kinds('it("a", { skip: !0 }, () => {});'), ["{ skip: !0 }"]);
    assert.deepEqual(kinds('it("a", t => { t.skip(); });'), ["t.skip() outside a condition"]);
    assert.deepEqual(kinds('it("a", (t) => t.todo("x"));'), ["t.todo() outside a condition"]);
    assert.deepEqual(kinds('test("a", async t => { await t.test("b", { skip: "flaky" }, () => {}); });'), ['{ skip: "flaky" }']);
  });

  it("passes skips that a condition or a variable decides", () => {
    assert.deepEqual(kinds('it("a", { skip: process.platform === "win32" }, () => {});'), []);
    assert.deepEqual(kinds('const skip = !process.env.DB; it("a", { skip }, () => {});'), []);
    assert.deepEqual(kinds('it("a", { skip: false, todo: "" }, () => {});'), []);
    assert.deepEqual(kinds('it("a", t => { if (!ready) { t.skip("no db"); return; } });'), []);
    assert.deepEqual(kinds('it("a", t => { ready || t.skip(); });'), []);
    assert.deepEqual(kinds('it("a", () => { stream.skip(); });'), []);
  });

  it("returns null for a file that does not parse", () => {
    assert.equal(literalSkips('it("a", () => {', "x.test.ts", ts), null);
  });
});

describe("emptiedTests", () => {
  it("lists tests that had assertions and now have none", () => {
    const before = 'it("a", () => { assert.equal(f(), 1); }); it("b", () => { assert.ok(g()); });';
    const after = 'it("a", () => { f(); }); it("b", () => { assert.ok(g()); });';
    assert.deepEqual(emptiedTests({ files: ["x.test.mjs", "gone.test.mjs"], before: file => (file === "x.test.mjs" ? before : "x"), after: file => (file === "x.test.mjs" ? after : null), ts }), [{ file: "x.test.mjs", test: "a" }]);
  });
});

describe("test run coverage", () => {
  const scripts = {
    check: "eslint && tsc --noEmit && npm run test:scripts",
    test: 'node --test "packages/**/*.test.mjs"',
    "test:scripts": 'node --import tsx --test "scripts/**/*.test.mjs"',
    "test:server:integration": "node scripts/test-server-integration.mjs",
    "test:unused": 'node --test "unused/*.test.mjs"',
  };
  const workflow = ["      - run: npm run check", "      - run: npm test", "      - run: npm run test:server:integration", '        run: npm exec --call "node --test tools/a.test.mjs tools/b.test.mjs"'].join("\n");
  const integration = 'export function integrationCommands() { return [["--test", "tests/server/integration/*.test.ts"]]; }';

  it("follows the npm scripts that the workflow runs", () => {
    assert.deepEqual([...invokedScripts(scripts, workflow)].sort(), ["check", "test", "test:scripts", "test:server:integration"]);
    assert.deepEqual(testPatterns(workflow), ["tools/a.test.mjs", "tools/b.test.mjs"]);
    assert.deepEqual(integrationPatterns(integration, ts), ["tests/server/integration/*.test.ts"]);
  });

  it("lists test files that no command of the workflow runs", () => {
    const files = ["packages/a/x.test.mjs", "scripts/y.test.mjs", "tools/a.test.mjs", "tests/server/integration/db.test.ts", "unused/z.test.mjs", "tests/templates/release.test.ts", "packages/a/types.test.ts", "loose/w.test.mjs"];
    const { unrun } = unrunTests({ files, scripts, workflow, integration, tsconfig: { include: ["**/*.ts"], exclude: ["node_modules"] }, typeOnly: file => file === "packages/a/types.test.ts", ts });
    assert.deepEqual(unrun, ["unused/z.test.mjs", "loose/w.test.mjs"]);
  });

  it("does not count a type-only file when the workflow runs no type check", () => {
    const { unrun } = unrunTests({ files: ["lib/types.test.ts"], scripts: { test: "node --test" }, workflow: "npm test", integration: null, tsconfig: { include: ["**/*.ts"] }, typeOnly: () => true, ts });
    assert.deepEqual(unrun, ["lib/types.test.ts"]);
  });

  it("finds test filter options wherever they can reach node", () => {
    assert.deepEqual(filterFlags([["check.yml", "env:\n  NODE_OPTIONS: --test-skip-pattern=slow"], ["script", "node --test --test-shard=1/2 a.test.mjs"], [".npmrc", "node-options=--test-only"], ["none", null]]), [
      { where: "check.yml", flag: "--test-skip-pattern" },
      { where: "script", flag: "--test-shard" },
      { where: ".npmrc", flag: "--test-only" },
    ]);
  });
});

describe("inspectRepository", () => {
  it("reports weakened tests of a commit against its base", t => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "test-weakening-"));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    const put = (file, text) => {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), text);
    };
    const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    put("package.json", JSON.stringify({ scripts: { test: 'node --test "lib/*.test.mjs"' } }));
    put(".github/workflows/check.yml", "jobs:\n  test:\n    steps:\n      - run: npm test\n");
    put("lib/a.test.mjs", 'it("keeps", () => { assert.ok(run()); }); it("empties", () => { assert.equal(run(), 1); });');
    git("init", "-q");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "base");
    put("lib/a.test.mjs", 'it("keeps", () => { assert.ok(run()); }); it("empties", () => { run(); }); it.skip("later", () => {});');
    put("other/b.test.mjs", 'it("b", () => { assert.ok(1 + 1); });');
    put(".npmrc", "node-options=--test-name-pattern=keeps\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "change");
    const result = inspectRepository({ repo, base: "HEAD~1", ts });
    assert.deepEqual(report(result), [
      "skip without a condition: lib/a.test.mjs:1 it.skip()",
      "test lost every assertion: lib/a.test.mjs › empties",
      "test file not run by check.yml: other/b.test.mjs. Add it to a test command that check.yml runs",
      "test filter --test-name-pattern in .npmrc",
    ]);
  });
});
