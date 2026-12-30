import assert from "node:assert/strict";
import { test } from "node:test";
import { MARKER, codeText, escapeText, renderComment } from "./comment.mjs";

const checks = [
  { number: 1, target: "/z", width: 375, text: "The Remove button opens a confirm panel." },
  { number: 1, target: "/z", width: 1280, text: "The Remove button opens a confirm panel." },
  { number: 2, target: "/z", width: 375, text: "The panel names the item." },
];

const base = overrides => ({
  head: "0123456789abcdef0123456789abcdef01234567", captureUrl: "https://capture", runUrl: "https://judge",
  toolsChanged: false, previousUnread: false, checks, added: [], screens: [], unanswered: [], undeclared: false,
  proposals: [], warnings: { items: [], unlisted: [] }, textNotes: [], failure: null, decision: { stop: false, reasons: [], held: null }, ...overrides,
});

const screen = (name, verdict, answers, extra = {}) => ({ name, route: `/${name}`, width: 375, result: "changed", verdict, answers, ...extra });
const stop = (...reasons) => ({ stop: true, reasons });

test("the summary line follows the merge result: red stop with reasons, purple pass with the unchecked count, green pass", () => {
  const mismatch = screen("billing", "mismatch", [{ number: 1, verdict: "not_held", seen: "a dialog" }]);
  const stopped = renderComment(base({ screens: [mismatch, screen("new", "not-listed", []), screen("old", "not-listed", [])], unanswered: [checks[0]], decision: stop("undeclared", "uncovered", "mismatch", "no-scene") }));
  assert.match(stopped, /^<!-- screen-judge -->\n### Screen judge\n\nHead `0123456` · \[capture run\]\(https:\/\/capture\) · \[judge run\]\(https:\/\/judge\)\n\n\*\*🔴 Stop\*\*: screen files changed, but the description has no Screen checks and no reason line; 2 changed screens are not listed in Screen checks; 1 screen does not match Screen checks; 1 check was not answered by the picture\.\n/);
  assert.match(renderComment(base({ failure: "the model call failed: <b>", decision: stop("failure") })), /\*\*🔴 Stop\*\*: the judge failed: the model call failed: &lt;b&gt;\./);
  assert.match(renderComment(base({ screens: [screen("a", "not-checked", []), screen("b", "match", [{ number: 1, verdict: "held", seen: "x" }])] })), /\*\*🟣 Pass\*\*: 1 screen was not checked\./);
  assert.match(renderComment(base({ screens: [screen("b", "match", [{ number: 1, verdict: "held", seen: "x" }])] })), /\n\*\*🟢 Pass\*\*\n/);
  assert.ok(stopped.startsWith(MARKER));
});

test("the table lists stopping screens first with the items and what the picture shows, then unchecked screens with the reason", () => {
  const comment = renderComment(base({
    screens: [
      screen("z-match", "match", [{ number: 1, verdict: "held", seen: "panel below the row" }]),
      screen("a-unstable", "not-checked", [], { result: "unstable", reason: "Two captures of the head side differ." }),
      screen("m-wrong", "mismatch", [{ number: 1, verdict: "held", seen: "ok" }, { number: 2, verdict: "not_held", seen: "shows K-1 instead" }]),
      screen("n-none", "incomplete", [{ number: 1, verdict: "held", seen: "ok" }, { number: 2, verdict: "absent", seen: "no panel" }]),
      screen("o-other", "not-listed", [], { reason: "No item names it." }),
    ],
    unanswered: [checks[2]],
  }));
  assert.deepEqual(comment.split("\n").filter(line => /^\| (?:🔴|🟠|🟣|🟢)/u.test(line)), [
    '| 🔴 Mismatch | `/m-wrong` | 375 | 2. "The panel names the item." | 2: shows K-1 instead |',
    "| 🟠 Not listed | `/o-other` | 375 |  | No item names it. |",
    '| 🟠 Not shown | `/n-none` | 375 | 2. "The panel names the item." | 2: no panel |',
    "| 🟣 Not checked | `/a-unstable` | 375 |  | Two captures of the head side differ. |",
    '| 🟢 Match | `/z-match` | 375 | 1. "The Remove button opens a confirm panel." | 1: panel below the row |',
  ]);
  assert.match(comment, /\n- 🟠 Not shown: 2\. "The panel names the item\." on `\/z` at 375\n/);
});

test("the item list joins the widths of an item and marks items added after the first judgment", () => {
  const comment = renderComment(base({ added: [JSON.stringify(["/z", 375, "The panel names the item."])] }));
  assert.match(comment, /<summary>Screen checks<\/summary>\n\n- 1\. "The Remove button opens a confirm panel\." · `\/z` · 375 and 1280\n- 2\. "The panel names the item\." · `\/z` · 375 · \*\*added after the first judgment\*\*\n/);
});

test("warnings are shown apart from the result, and only when there are any", () => {
  const comment = renderComment(base({ proposals: ["docs/proposals/active/x.md"], warnings: { items: [{ number: 2, problem: "several" }], unlisted: [{ source: "Summary", text: "A <b>new</b> tab." }] } }));
  assert.ok(comment.includes('These do not change the result.\n\n- Item 2. "The panel names the item." says more than one thing; write one item for each.\n- Not graded, only in Summary: "A &lt;b&gt;new&lt;/b&gt; tab."\n- Linked proposals are not graded: `docs/proposals/active/x.md`.\n'));
  assert.match(renderComment(base({ warnings: null })), /could not be reviewed\. This does not change the result/);
  assert.doesNotMatch(renderComment(base({})), /Warnings/);
  assert.doesNotMatch(renderComment(base({ warnings: null, failure: "x", decision: stop("failure") })), /Warnings/);
});

test("text notes name the screen, its widths and the text, and a long list is cut with a count", () => {
  const note = (kind, text, widths = [375]) => ({ route: "/billing", kind, text, widths });
  const many = Array.from({ length: 12 }, (_, index) => note("added", `Line ${index + 1}`));
  const comment = renderComment(base({ textNotes: [...many, note("removed", "Old | note", [375, 1280]), note("cut", "Max")] }));
  assert.ok(comment.includes('These do not change the result.\n\n- `/billing` at 375 has new text that no item mentions: "Line 1"\n'));
  assert.match(comment, /"Line 10"\n- 2 more with new text that no item mentions are in `judge\.json` of the judge run\.\n- `\/billing` at 375 and 1280 has text that is gone and that no item mentions: "Old \\\| note"\n- `\/billing` at 375 has text cut off at the side: "Max"\n/);
});

test("flags say when the capture tools changed or an earlier judgment could not be read", () => {
  assert.match(renderComment(base({ toolsChanged: true, previousUnread: true })), /- This pull request changes the capture tools, so the head's own tools took these pictures\.\n- An earlier judgment of this pull request could not be read/);
  assert.match(renderComment(base({})), /No screen differs from the base and Screen checks names none, so no picture was judged\./);
});

test("text from the pull request and the model cannot add markup, links or table cells", () => {
  assert.equal(escapeText("<img src=x> | [a](b) **c** `d` & ~e~ #f"), "&lt;img src=x&gt; \\| \\[a\\](b) \\*\\*c\\*\\* \\`d\\` &amp; \\~e\\~ \\#f");
  assert.equal(escapeText("line\nbreak"), "line break");
  assert.equal(escapeText("x".repeat(400)).length, 300);
  assert.equal(codeText("/a|b`c\nd"), "/a b c d");
  const comment = renderComment(base({ checks: [{ ...checks[0], text: "</details><script>" }], screens: [screen("x", "mismatch", [{ number: 1, verdict: "not_held", seen: "| fake | cell |" }])], decision: stop("mismatch") }));
  assert.match(comment, /- 1\. "&lt;\/details&gt;&lt;script&gt;"/);
  assert.match(comment, /1: \\\| fake \\\| cell \\\| \|$/m);
});

test("a changed basis shows the removed and added items escaped, the scenes that changed and how many lines were left out", () => {
  const changed = changes => renderComment(base({ decision: { ...stop("basis-changed"), changes } }));
  const shown = changed({ removed: ["/a at 375px: Shows <b>K-1</b>."], added: ["/a at 375px: Shows K-2."], scenes: ["scene:remove"] });
  assert.match(shown, /\*\*🔴 Stop\*\*: Screen checks changed after a stop\./);
  assert.ok(shown.includes('#### What changed since the stop\n\n- Removed: "/a at 375px: Shows &lt;b&gt;K-1&lt;/b&gt;."\n- Added: "/a at 375px: Shows K-2."\n- The steps or settings of `scene:remove` changed.\n'));
  const long = changed({ removed: [], added: Array.from({ length: 63 }, (_, index) => `Line ${index}.`), scenes: [] });
  assert.equal(long.split("\n").filter(line => line.startsWith("- Added: ")).length, 60);
  assert.ok(long.includes("- 3 more changed lines are in `judge.json` of the judge run."));
  assert.ok(!renderComment(base({})).includes("What changed since the stop"));
});

test("an item whose two answers differed says so next to what the picture shows", () => {
  const answer = { number: 1, verdict: "not_held", seen: "a dialog" };
  const shown = split => renderComment(base({ screens: [screen("billing", "mismatch", [{ ...answer, ...split }])], decision: stop("mismatch") }));
  assert.match(shown({ split: ["held", "not_held"] }), /1: a dialog \(the two answers differed; the stricter one counts\) \|/);
  assert.doesNotMatch(shown({}), /two answers differed/);
});

test("items judged by appearance are named for a person to look at", () => {
  const look = { number: 3, target: "/z", text: "[look] The tab is underlined." };
  const comment = renderComment(base({ checks: [...checks, { ...look, width: 375 }, { ...look, width: 1280 }] }));
  assert.match(comment, /\nLook at the pictures of item 3 yourself: `\[look\]` items are judged by appearance, not by text\.\n/);
  assert.doesNotMatch(renderComment(base({})), /yourself/);
});
