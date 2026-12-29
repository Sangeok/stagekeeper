import assert from "node:assert/strict";
import { test } from "node:test";
import { ScreenScopeError, readScreenChecks, screenCheckTargets, unansweredChecks } from "./scope.mjs";

const body = (...lines) => ["## Summary", "- Not an item.", "", "## Screen checks", "", ...lines, "", "## Verification", "- Not an item either."].join("\n");

test("each item covers both widths unless it names one, and every screen its heading names", () => {
  const checks = readScreenChecks(body("### /billing, scene:remove", "- The table contains \"Free\".", "* [1280] [look] The menu is open.", "### `/`", "- [375] The title is exactly \"Home\"."));
  assert.deepEqual(checks.map(({ number, target, width }) => [number, target, width]), [
    [1, "/billing", 375], [1, "/billing", 1280], [1, "scene:remove", 375], [1, "scene:remove", 1280],
    [2, "/billing", 1280], [2, "scene:remove", 1280], [3, "/", 375],
  ]);
  assert.equal(checks[0].text, 'The table contains "Free".');
  assert.deepEqual(screenCheckTargets(checks), ["/", "/billing", "scene:remove"]);
});

test("a description without the section, or with it only in a comment or a code block, has no items", () => {
  for (const text of [null, "", "## Summary\n- Text.", "<!--\n## Screen checks\n### /\n- A.\n-->", "```\n## Screen checks\n### /\n- A.\n```"]) assert.deepEqual(readScreenChecks(text), [], String(text));
});

test("a reason line inside the section is not an item", () => {
  assert.deepEqual(readScreenChecks(body("No screen change: only a helper name.")), []);
  assert.deepEqual(readScreenChecks(body("### /", "- [375] [look] A.", "- Not captured: the menu needs a card.")).map(check => check.text), ["[look] A."]);
});

test("a section that cannot be read as screens with items is refused instead of graded in part", () => {
  const cases = [
    ["no items", body(), /no item/],
    ["two sections", `${body("### /", "- [look] A.")}\n${body("### /", "- [look] B.")}`, /exactly one heading/],
    ["a screen without items", body("### /", "### /billing", "- [look] A."), /heading \/ has no item/],
    ["an item before a screen", body("- [look] A."), /before the first screen heading/],
    ["prose", body("### /", "Shows A."), /one-line list items/],
    ["a wrapped item", body("### /", "- [look] The page shows A", "  and B."), /one-line list items/],
    ["a task box", body("### /", "- [ ] A."), /one-line list items/],
    ["the old JSON", body("```json", "{}", "```"), /one-line list items/],
    ["a pattern", body("### scene:remove-*", "- [look] A."), /exact address or scene/],
    ["a parent folder", body("### /a/../b", "- [look] A."), /exact address or scene/],
    ["another width", body("### /", "- [768] A."), /\[375\] or \[1280\]/],
    ["an item twice", body("### /", "- [look] A.", "- [375] [look] A."), /repeated/],
    ["a screen twice", body("### /, /", "- [look] A."), /names a screen twice/],
    ["the earlier screen", body("### /", "- [before the change] A."), /after the change/],
    ["a long item", body("### /", `- [look] ${"a".repeat(594)}`), /longer than 600/],
    ["61 items", body("### /", ...Array.from({ length: 61 }, (_, index) => `- [look] Row ${index}.`)), /at most 60/],
  ];
  for (const [name, text, message] of cases) assert.throws(() => readScreenChecks(text), error => error instanceof ScreenScopeError && message.test(error.message), name);
  assert.equal(readScreenChecks(body("### /", `- [look] ${"a".repeat(593)}`)).length, 2);
  assert.equal(readScreenChecks(body("### /", ...Array.from({ length: 60 }, (_, index) => `- [look] Row ${index}.`))).length, 120);
});

test("a screen name is compared with the known screens only when they are given", () => {
  const text = body("### /billings", "- [look] A.");
  assert.equal(readScreenChecks(text).length, 2);
  assert.throws(() => readScreenChecks(text, new Set(["/billing"])), /there is no screen \/billings/);
  assert.equal(readScreenChecks(text, new Set(["/billings"])).length, 2);
});

test("an item stays open for each width its picture did not settle", () => {
  const checks = readScreenChecks(body("### /", "- [look] A.", "- [375] [look] B."));
  const screen = (width, ...answers) => ({ route: "/", width, answers: answers.map(([number, verdict]) => ({ number, verdict })) });
  const open = screens => unansweredChecks(checks, screens).map(({ number, width }) => [number, width]);
  assert.deepEqual(open([screen(375, [1, "held"], [2, "not_held"]), screen(1280, [1, "absent"])]), [[1, 1280]]);
  assert.deepEqual(open([screen(375, [1, "missing"], [2, "held"])]), [[1, 375], [1, 1280]]);
});

test("an item compares one quoted text in one of four ways, or says with [look] what no text can show", () => {
  const accepted = [
    'The heading is exactly "Connected devices".', 'The first line starts with "No devices"', 'The page does not contain "Retry".',
    'The "Pro" column contains "$12 per month".', 'The heading is exactly “Say "hello"”.',
    '[look] The "Billing" tab is underlined.', "[look] The names in the list are aligned.", "[look] The read-only field is grey.",
  ];
  for (const text of accepted) assert.equal(readScreenChecks(body("### /", `- [375] ${text}`))[0].text, text, text);
  const refused = [
    ["The banner names K-8 as waiting for your commit.", /end each item with one of/],
    ['The box says "No devices connected yet."', /end each item with one of/],
    ['The heading is exactly "Free" in blue.', /end each item with one of/],
    ['The heading is exactly "Free" and the line contains "Pro".', /one text in each item/],
    ['The heading is exactly " ".', /quoted text is empty/],
    ["[look] The banner names K-8 as waiting for your commit.", /\[look\] is for color/],
    ["[look] The page says Implemented.", /\[look\] is for color/],
    ['[look] The page contains "Free".', /\[look\] is for color/],
    ["[look] [375] The menu is open.", /width before \[look\]/],
  ];
  for (const [text, message] of refused) assert.throws(() => readScreenChecks(body("### /", `- ${text}`)), message, text);
});

test("a button or another label is compared whole, while a part near a label can be compared in part", () => {
  const read = text => readScreenChecks(body("### /", `- [375] ${text}`)).length;
  for (const text of ['The button on the "Free" card contains "Start".', "The second tab starts with \"Mod\".", 'K-2\'s status chip contains "review".']) {
    assert.throws(() => read(text), /button or another label with is exactly/, text);
  }
  for (const text of ['A button on K-2\'s card is exactly "Resume planning".', 'The line under the "Backlog" tab contains "K-7".', 'The button on K-2\'s card does not contain "instead".']) assert.equal(read(text), 1, text);
});
