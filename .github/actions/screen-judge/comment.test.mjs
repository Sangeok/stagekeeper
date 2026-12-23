import assert from "node:assert/strict";
import { test } from "node:test";
import { MARKER, codeText, escapeText, renderComment } from "./comment.mjs";

const statements = [
  { number: 1, source: "summary", text: "The Remove button opens a confirm panel.", summary: true, changes: true },
  { number: 2, source: "doc-1", text: "The panel names the item.", summary: false, changes: true },
];

const base = overrides => ({
  head: "0123456789abcdef0123456789abcdef01234567", captureUrl: "https://capture", runUrl: "https://judge",
  basisWrittenHere: [], toolsChanged: false, unreadDocs: [], previousUnread: false, statements, dropped: [], screens: [], noScene: [],
  sourceNames: { summary: "Pull request Summary", "doc-1": "docs/bugs/active/x.md" }, failure: null,
  decision: { stop: false, reasons: [], heldBasis: null }, ...overrides,
});

const screen = (name, verdict, answers, extra = {}) => ({ name, route: `/${name}`, width: 375, result: "changed", verdict, answers, ...extra });

test("the summary line follows the merge result: red stop with reasons, purple pass with the unchecked count, green pass", () => {
  const mismatch = screen("billing", "mismatch", [{ number: 1, verdict: "not_held", seen: "a dialog" }]);
  const stop = renderComment(base({ screens: [mismatch], noScene: [statements[0]], decision: { stop: true, reasons: ["mismatch", "no-scene"] } }));
  assert.match(stop, /^<!-- screen-judge -->\n### Screen judge\n\nHead `0123456` · \[capture run\]\(https:\/\/capture\) · \[judge run\]\(https:\/\/judge\)\n\n\*\*🔴 Stop\*\*: 1 screen does not match the description; 1 statement has no scene\.\n/);
  assert.match(renderComment(base({ decision: { stop: true, reasons: ["basis-changed"] } })), /\*\*🔴 Stop\*\*: the description or a linked document changed after a stop\./);
  assert.match(renderComment(base({ failure: "the model call failed: <b>", decision: { stop: true, reasons: ["failure"] } })), /\*\*🔴 Stop\*\*: the judge failed: the model call failed: &lt;b&gt;\./);
  assert.match(renderComment(base({ screens: [screen("a", "not-checked", []), screen("b", "match", [{ number: 1, verdict: "held", seen: "x" }])] })), /\*\*🟣 Pass\*\*: 1 screen was not checked\./);
  assert.match(renderComment(base({ screens: [screen("b", "match", [{ number: 1, verdict: "held", seen: "x" }])] })), /\n\*\*🟢 Pass\*\*\n/);
  assert.ok(stop.startsWith(MARKER));
});

test("a statement about the screen before the change is marked wherever the comment quotes it", () => {
  const before = { number: 3, source: "summary", text: "The page said open a gate.", summary: true, changes: false, before: true };
  const comment = renderComment(base({
    statements: [...statements, before],
    screens: [screen("devices", "mismatch", [{ number: 3, verdict: "not_held", seen: "the before picture shows Approve" }])],
    decision: { stop: true, reasons: ["mismatch"] },
  }));
  assert.match(comment, /\n\| 🔴 Mismatch \| `\/devices` \| 375 \| 3\. \(before the change\) "The page said open a gate\." \| 3: the before picture shows Approve \|\n/);
  assert.match(comment, /\n- 3\. \(before the change\) "The page said open a gate\." \(Summary\)\n/);
});

test("the table lists mismatches first with the statements and what the picture shows, then unchecked screens with the reason", () => {
  const comment = renderComment(base({
    screens: [
      screen("z-match", "match", [{ number: 1, verdict: "held", seen: "panel below the row" }, { number: 2, verdict: "absent", seen: "" }]),
      screen("a-unstable", "not-checked", [], { result: "unstable", reason: "Two captures of the head side differ." }),
      screen("m-wrong", "mismatch", [{ number: 1, verdict: "held", seen: "ok" }, { number: 2, verdict: "not_held", seen: "shows K-1 instead" }]),
      screen("n-none", "not-checked", [{ number: 1, verdict: "absent", seen: "" }]),
    ],
    noScene: [statements[0]],
  }));
  const rows = comment.split("\n").filter(line => line.startsWith("| 🔴") || line.startsWith("| 🟣") || line.startsWith("| 🟢"));
  assert.deepEqual(rows, [
    '| 🔴 Mismatch | `/m-wrong` | 375 | 2. "The panel names the item." | 2: shows K-1 instead |',
    "| 🟣 Not checked | `/a-unstable` | 375 |  | Two captures of the head side differ. |",
    "| 🟣 Not checked | `/n-none` | 375 |  | No statement is about this screen. |",
    '| 🟢 Match | `/z-match` | 375 | 1. "The Remove button opens a confirm panel." | 1: panel below the row |',
  ]);
  assert.match(comment, /\n- 🟠 No scene: 1\. "The Remove button opens a confirm panel\."\n/);
  assert.match(comment, /<details><summary>Statements the judge checked<\/summary>\n\n- 1\. "The Remove button opens a confirm panel\." \(Summary\)\n- 2\. "The panel names the item\." \(docs\/bugs\/active\/x\.md\)\n/);
});

test("flags say when the basis was written in the pull request, the capture tools changed, or a document or earlier judgment could not be read", () => {
  const comment = renderComment(base({ basisWrittenHere: ["docs/bugs/active/x.md"], toolsChanged: true, unreadDocs: ["docs/bugs/active/`gone`.md"], previousUnread: true }));
  assert.match(comment, /- The basis was written in this pull request: `docs\/bugs\/active\/x\.md`\.\n- This pull request changes the capture tools, so the head's own tools took these pictures\.\n- Linked documents that could not be read: `docs\/bugs\/active\/ gone \.md`\.\n- No earlier judgment of this pull request could be read/);
  assert.match(renderComment(base({})), /No screen differs from the base, so no picture was judged\./);
});

test("text from the pull request and the model cannot add markup, links or table cells", () => {
  assert.equal(escapeText("<img src=x> | [a](b) **c** `d` & ~e~ #f"), "&lt;img src=x&gt; \\| \\[a\\](b) \\*\\*c\\*\\* \\`d\\` &amp; \\~e\\~ \\#f");
  assert.equal(escapeText("line\nbreak"), "line break");
  assert.equal(escapeText("x".repeat(400)).length, 300);
  assert.equal(codeText("/a|b`c\nd"), "/a b c d");
  const comment = renderComment(base({ dropped: [{ source: "summary", text: "</details><script>" }], screens: [screen("x", "mismatch", [{ number: 1, verdict: "not_held", seen: "| fake | cell |" }])], decision: { stop: true, reasons: ["mismatch"] } }));
  assert.match(comment, /- "&lt;\/details&gt;&lt;script&gt;"/);
  assert.match(comment, /1: \\\| fake \\\| cell \\\| \|$/m);
});

test("a changed basis shows the removed and added lines escaped, the scenes that changed and how many lines were left out", () => {
  const changed = basisChanges => renderComment(base({ basisChanges, decision: { stop: true, reasons: ["basis-changed"] } }));
  const shown = changed({ sections: [{ name: "Summary", removed: ["Shows <b>K-1</b>."], added: ["Shows K-2."] }], scenes: ["scene:remove"] });
  assert.ok(shown.includes('#### What changed since the stop\n\n- Summary\n  - Removed: "Shows &lt;b&gt;K-1&lt;/b&gt;."\n  - Added: "Shows K-2."\n- The steps or settings of `scene:remove` changed.\n'));
  const long = changed({ sections: [{ name: "Summary", removed: [], added: Array.from({ length: 63 }, (_, index) => `Line ${index}.`) }], scenes: [] });
  assert.equal(long.split("\n").filter(line => line.startsWith("  - Added: ")).length, 60);
  assert.ok(long.includes("- 3 more changed lines are in `judge.json` of the judge run."));
  assert.ok(changed(null).includes("The text of the earlier basis could not be read"));
  assert.ok(changed({ sections: [], scenes: [] }).includes("Only the order, the spacing or the source of the lines changed."));
  assert.ok(!renderComment(base({})).includes("What changed since the stop"));
});
