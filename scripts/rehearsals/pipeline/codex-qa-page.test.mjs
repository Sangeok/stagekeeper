import assert from "node:assert/strict";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { qaFixturePage, qaFixtureScenarios } from "./codex-qa-page.mjs";

const commit = "a".repeat(40);
const runTag = "b".repeat(32);

class FixtureElement extends EventTarget {
  constructor(value = "", hidden = false) {
    super();
    this.value = value;
    this.hidden = hidden;
  }

  #text = "";

  get textContent() {
    return this.#text;
  }

  set textContent(value) {
    this.#text = value == null ? "" : String(value);
  }
}

function fixedSlugWords(text, limit) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError();
  return text.trim().toLowerCase().split(/\s+/u).slice(0, limit).join("-");
}

function fixture(slugWords = fixedSlugWords) {
  const elements = {
    "#text": new FixtureElement(),
    "#max": new FixtureElement("2"),
    "#preview": new FixtureElement(),
    "#result": new FixtureElement(),
    "#qa-marker": new FixtureElement("", true),
  };
  const html = qaFixturePage(commit, runTag);
  const script = /<script type="module">([\s\S]+)<\/script>/u.exec(html)[1];
  const importLine = "import { slugWords } from '/module.mjs?commit=" + commit + "';";
  assert.ok(script.includes(importLine));
  runInNewContext(script.replace(importLine, ""), {
    document: { querySelector: selector => elements[selector] },
    slugWords,
    RangeError,
  });
  return {
    fill(text, max, eventType = "input") {
      for (const [selector, value] of [["#text", text], ["#max", max]]) {
        const input = elements[selector];
        input.value = value;
        input.dispatchEvent(new Event(eventType));
      }
    },
    preview() {
      elements["#preview"].dispatchEvent(new Event("click"));
    },
    get result() {
      return elements["#result"].textContent;
    },
    get marker() {
      const element = elements["#qa-marker"];
      return element.hidden ? null : element.textContent;
    },
  };
}

it("binds the accessible fixture to a valid commit and leaves the pending marker hidden", () => {
  const pending = qaFixturePage(null, runTag);
  assert.match(pending, /<p>Build: pending<\/p>/u);
  assert.match(pending, /<label>Text<input id="text"><\/label>/u);
  assert.match(pending, /<label>Max words<input id="max" value="2"><\/label>/u);
  assert.match(pending, /<button id="preview">Preview<\/button>/u);
  assert.match(pending, /<p>Result: <output id="result"><\/output><\/p>\s*<p id="qa-marker" hidden><\/p>/u);
  assert.doesNotMatch(pending, /<script/u);
  assert.throws(() => qaFixturePage(commit.toUpperCase(), runTag), /Invalid QA fixture commit/u);
  assert.throws(() => qaFixturePage(commit.slice(1) + "\n", runTag), /Invalid QA fixture commit/u);
  assert.throws(() => qaFixturePage(commit, runTag.slice(1) + "\n"), /Invalid QA fixture run tag/u);
  assert.throws(() => qaFixturePage(commit, null), /Invalid QA fixture run tag/u);
});

it("emits one fixed marker only after Preview produces each expected output", () => {
  const page = fixture();
  const cases = [
    ["One two three", "2", "one-two", "normal one-two"],
    ["   ", "3", "", "whitespace empty"],
    ["", "0", "RangeError", "zero RangeError"],
    ["a b", "1.5", "RangeError", "fraction RangeError"],
  ];
  assert.equal(page.marker, null);
  for (const [text, max, result, marker] of cases) {
    page.fill(text, max);
    assert.equal(page.marker, null);
    page.preview();
    assert.equal(page.result, result);
    assert.equal(page.marker, "QA " + runTag + " " + marker);
  }
});

it("clears a previously observed marker on input and change and requires an exact input pair", () => {
  const page = fixture();
  page.fill("One two three", "2");
  page.preview();
  page.fill("   ", "3");
  assert.equal(page.result, "one-two");
  assert.equal(page.marker, null);
  page.preview();
  assert.equal(page.marker, "QA " + runTag + " whitespace empty");

  page.fill("", "3", "change");
  assert.equal(page.marker, null);
  page.preview();
  assert.equal(page.result, "");
  assert.equal(page.marker, null);

  page.fill("   ", "03");
  page.preview();
  assert.equal(page.result, "");
  assert.equal(page.marker, null);
});

it("withholds the whitespace marker for a stale output, a literal empty string label, and a null result", () => {
  for (const [returned, displayed] of [["one-two", "one-two"], ["empty", "empty"], [null, ""]]) {
    const page = fixture(() => returned);
    page.fill("   ", "3");
    page.preview();
    assert.equal(page.result, displayed);
    assert.equal(page.marker, null);
  }
});

it("requires a thrown RangeError for an invalid-limit marker", () => {
  const impostors = [
    [() => "RangeError", "RangeError"],
    [() => { throw new TypeError(); }, "TypeError"],
    [() => { throw { name: "RangeError" }; }, "RangeError"],
    [() => { throw null; }, ""],
  ];
  for (const [implementation, result] of impostors) {
    const page = fixture(implementation);
    for (const [text, limit] of [["", "0"], ["a b", "1.5"]]) {
      page.fill(text, limit);
      page.preview();
      assert.equal(page.result, result);
      assert.equal(page.marker, null);
    }
  }
});

it("documents all structured scenario IDs and the literal snapshot evidence form", () => {
  const instructions = qaFixtureScenarios();
  for (const [id, value] of [["normal", "one-two"], ["whitespace", "empty"], ["zero", "RangeError"], ["fraction", "RangeError"]]) {
    const row = instructions.split("\n").find(line => line.startsWith("| " + id + " |"));
    assert.ok(row?.endsWith("| `" + value + "` | `" + value + "` |"));
  }
  assert.match(instructions, /literal prefix `qa\.artifactsDir\/`/u);
  assert.match(instructions, /distinct post-click snapshot/u);
});
