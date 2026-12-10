import assert from "node:assert/strict";
import test from "node:test";
import { resultKey, scoreHidden, scorePublic, stableIds } from "./score.mjs";

const cases = [
  { id: "c1", expected: "looser" },
  { id: "c2", expected: "longer" },
  { id: "c3", expected: "same" },
  { id: "c4", expected: "stricter" },
];
const answer = verdicts => Object.entries(verdicts).map(([id, verdict]) => ({ id, verdict, reason: `because ${id}` }));

test("the public cases pass only when every run gets every decision right", () => {
  const right = answer({ c1: "longer", c2: "looser", c3: "stricter", c4: "same" });
  const oneWrong = answer({ c1: "looser", c2: "longer", c3: "looser", c4: "same" });

  assert.equal(scorePublic(cases, [right, right]).passed, true);
  const failed = scorePublic(cases, [right, oneWrong]);
  assert.equal(failed.passed, false);
  assert.deepEqual(failed.wrong[1].map(row => [row.id, row.miss]), [["c3", "false-flag"]]);
});

test("stable cases are those every baseline run got right, and a missing answer is wrong", () => {
  const first = answer({ c1: "looser", c2: "longer", c3: "same", c4: "stricter" });
  const second = answer({ c1: "looser", c2: "same", c3: "same" });

  assert.deepEqual(stableIds(cases, [first, second]), ["c1", "c3"]);
});

test("a hidden warning comes from a missed flag or a false flag on a stable case only", () => {
  const stable = ["c1", "c3"];

  assert.equal(scoreHidden(cases, stable, answer({ c1: "looser", c3: "same", c2: "same", c4: "looser" })).passed, true);
  assert.deepEqual(scoreHidden(cases, stable, answer({ c1: "same", c3: "same" })).wrong.map(row => row.miss), ["missed"]);
  assert.deepEqual(scoreHidden(cases, stable, answer({ c1: "looser", c3: "longer" })).wrong.map(row => row.miss), ["false-flag"]);
});

test("the result key changes with each input it covers", () => {
  const base = { prompt: "p", runner: "r", publicCases: "pc", publicRuns: 2, hiddenCases: "hc" };
  const keys = new Set([base, { ...base, prompt: "p2" }, { ...base, runner: "r2" }, { ...base, publicCases: "pc2" }, { ...base, publicRuns: 3 }, { ...base, hiddenCases: "hc2" }].map(resultKey));

  assert.equal(keys.size, 6);
  assert.equal(resultKey({ ...base }), resultKey(base));
});
