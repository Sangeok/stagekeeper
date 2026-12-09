import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { EvaluatorUnavailable, PROMPT_FILE, batches, evaluateHunks, parseAnswer, splitHunks } from "./evaluate.mjs";

const hunk = (id, size = 10) => ({ id, file: id.split("#")[0], text: "-".padEnd(size, "x") });
const answer = hunks => JSON.stringify({ structured_output: { hunks } });

describe("splitHunks", () => {
  it("keeps only hunks that remove or change a line", () => {
    const diff = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,2 +1,3 @@", " a", "+b", "@@ -9,2 +10,2 @@", "-c", "+d"].join("\n");
    assert.deepEqual(splitHunks("x.test.mjs", diff), [{ id: "x.test.mjs#2", file: "x.test.mjs", text: "@@ -9,2 +10,2 @@\n-c\n+d" }]);
  });
});

describe("batches", () => {
  it("sets aside hunks too large to evaluate and the batches past the limit", () => {
    const large = hunk("big.test.mjs#1", 9000);
    const many = Array.from({ length: 20 }, (_, index) => hunk(`f${index}.test.mjs#1`, 7000));
    const { groups, skipped } = batches([large, ...many]);
    assert.equal(groups.length, 6);
    assert.deepEqual(skipped.map(entry => entry.id), ["big.test.mjs#1", "f18.test.mjs#1", "f19.test.mjs#1"]);
  });
});

describe("parseAnswer", () => {
  const group = [hunk("a.test.mjs#1"), hunk("b.test.mjs#1")];

  it("reads the structured answer and reports hunks it left out", () => {
    assert.deepEqual(parseAnswer(group, answer([{ id: "a.test.mjs#1", verdict: "looser", reason: "equal became ok" }])), [
      { id: "a.test.mjs#1", file: "a.test.mjs", verdict: "looser", reason: "equal became ok" },
      { id: "b.test.mjs#1", file: "b.test.mjs", verdict: null, reason: "the evaluator did not answer for this hunk" },
    ]);
  });

  it("falls back to JSON in the result text and treats unreadable output as not evaluated", () => {
    const fallback = JSON.stringify({ result: JSON.stringify({ hunks: [{ id: "b.test.mjs#1", verdict: "same", reason: "rename" }] }) });
    assert.equal(parseAnswer(group, fallback)[1].verdict, "same");
    assert.deepEqual(parseAnswer(group, "not json").map(entry => entry.verdict), [null, null]);
  });

  it("raises when the model call itself failed", () => {
    assert.throws(() => parseAnswer(group, JSON.stringify({ is_error: true, result: "Invalid API key" })), EvaluatorUnavailable);
  });
});

describe("evaluateHunks", () => {
  it("asks once per batch and adds the hunks it could not send", () => {
    const prompts = [];
    const run = ({ prompt }) => {
      prompts.push(prompt);
      return answer([{ id: "a.test.mjs#1", verdict: "longer", reason: "timeout raised" }]);
    };
    const results = evaluateHunks({ hunks: [hunk("a.test.mjs#1"), hunk("big.test.mjs#1", 9000)], model: "m", run });
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /<hunk id="a\.test\.mjs#1">/);
    assert.deepEqual(results.map(entry => [entry.id, entry.verdict]), [["a.test.mjs#1", "longer"], ["big.test.mjs#1", null]]);
  });

  it("stops the whole evaluation when a call cannot run", () => {
    const run = () => {
      throw new EvaluatorUnavailable("claude exited with 1");
    };
    assert.throws(() => evaluateHunks({ hunks: [hunk("a.test.mjs#1")], model: "m", run }), EvaluatorUnavailable);
  });
});

describe("evaluator prompt", () => {
  it("names every verdict", () => {
    const prompt = readFileSync(PROMPT_FILE, "utf8");
    for (const verdict of ["stricter", "same", "looser", "longer"]) assert.match(prompt, new RegExp(`"${verdict}"`));
  });
});
