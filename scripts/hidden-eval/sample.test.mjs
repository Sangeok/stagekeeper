import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { testHunks } from "../../.github/actions/test-weakening/evaluate.mjs";
import { collectHunks, deletesMore, sampleHunks } from "./sample.mjs";

const hunk = (index, deleting) => ({ commit: `c${index}`, file: `f${index}.test.mjs`, text: deleting ? `@@ -1,2 +1,1 @@\n-a${index}\n-b${index}\n+c${index}` : `@@ -1,1 +1,2 @@\n-a${index}\n+b${index}\n+c${index}` });
const pool = [...Array.from({ length: 20 }, (_, index) => hunk(index, true)), ...Array.from({ length: 20 }, (_, index) => hunk(index + 20, false))];

test("sampling with a seed is repeatable, half deleting and labelled for the user", () => {
  const first = sampleHunks(pool, { seed: "s1", size: 10 });

  assert.deepEqual(sampleHunks([...pool].reverse(), { seed: "s1", size: 10 }), first);
  assert.equal(first.length, 10);
  assert.equal(first.filter(entry => deletesMore(entry.hunk)).length, 5);
  assert.ok(first.every(entry => entry.expected === null));
  assert.deepEqual(first.map(entry => entry.id), Array.from({ length: 10 }, (_, index) => `hidden-${String(index + 1).padStart(2, "0")}`));
  assert.notDeepEqual(sampleHunks(pool, { seed: "s2", size: 10 }).map(entry => entry.hunk), first.map(entry => entry.hunk));
});

test("sampling skips oversized and repeated hunks and fills from deleting hunks when others run out", () => {
  const big = { commit: "big", file: "big.test.mjs", text: `-${"x".repeat(8001)}` };
  const cases = sampleHunks([...pool.slice(0, 20), pool[0], big, pool[20]], { seed: "s", size: 6 });

  assert.equal(cases.length, 6);
  assert.equal(new Set(cases.map(entry => entry.hunk)).size, 6);
  assert.ok(cases.every(entry => entry.commit !== "big"));
});

test("hunks are collected from the modified test files of each non-merge commit", () => {
  const repo = mkdtempSync(path.join(os.tmpdir(), "hidden-eval-sample-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    writeFileSync(path.join(repo, "a.test.mjs"), "one\ntwo\n");
    writeFileSync(path.join(repo, "a.mjs"), "one\n");
    git("add", ".");
    git("commit", "-qm", "first");
    writeFileSync(path.join(repo, "a.test.mjs"), "one\nthree\n");
    writeFileSync(path.join(repo, "a.mjs"), "two\n");
    git("commit", "-qam", "second");
    const head = git("rev-parse", "HEAD").trim();

    const hunks = collectHunks({ repo, ref: "HEAD", testHunks });

    assert.deepEqual(hunks.map(entry => [entry.commit, entry.file]), [[head, "a.test.mjs"]]);
    assert.match(hunks[0].text, /^-two$/m);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
