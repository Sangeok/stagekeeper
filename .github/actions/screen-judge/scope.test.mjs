import assert from "node:assert/strict";
import { test } from "node:test";
import { ScreenScopeError, readScreenChecks, screenCheckTargets, unansweredChecks } from "./scope.mjs";

const body = (...lines) => ["## Summary", "- Not an item.", "", "## Screen checks", "", ...lines, "", "## Verification", "- Not an item either."].join("\n");

test("each item covers both widths unless it names one, and every screen its heading names", () => {
  const checks = readScreenChecks(body("### /billing, scene:remove", "- The table shows \"Free\".", "* [1280] The menu is open.", "### `/`", "- [375] The title is \"Home\"."));
  assert.deepEqual(checks.map(({ number, target, width }) => [number, target, width]), [
    [1, "/billing", 375], [1, "/billing", 1280], [1, "scene:remove", 375], [1, "scene:remove", 1280],
    [2, "/billing", 1280], [2, "scene:remove", 1280], [3, "/", 375],
  ]);
  assert.equal(checks[0].text, 'The table shows "Free".');
  assert.deepEqual(screenCheckTargets(checks), ["/", "/billing", "scene:remove"]);
});

test("a description without the section, or with it only in a comment or a code block, has no items", () => {
  for (const text of [null, "", "## Summary\n- Text.", "<!--\n## Screen checks\n### /\n- A.\n-->", "```\n## Screen checks\n### /\n- A.\n```"]) assert.deepEqual(readScreenChecks(text), [], String(text));
});

test("a reason line inside the section is not an item", () => {
  assert.deepEqual(readScreenChecks(body("No screen change: only a helper name.")), []);
  assert.deepEqual(readScreenChecks(body("### /", "- [375] A.", "- Not captured: the menu needs a card.")).map(check => check.text), ["A."]);
});

test("a section that cannot be read as screens with items is refused instead of graded in part", () => {
  const cases = [
    ["no items", body(), /no item/],
    ["two sections", `${body("### /", "- A.")}\n${body("### /", "- B.")}`, /exactly one heading/],
    ["a screen without items", body("### /", "### /billing", "- A."), /heading \/ has no item/],
    ["an item before a screen", body("- A."), /before the first screen heading/],
    ["prose", body("### /", "Shows A."), /one-line list items/],
    ["a wrapped item", body("### /", "- Shows A", "  and B."), /one-line list items/],
    ["a task box", body("### /", "- [ ] A."), /one-line list items/],
    ["the old JSON", body("```json", "{}", "```"), /one-line list items/],
    ["a pattern", body("### scene:remove-*", "- A."), /exact address or scene/],
    ["a parent folder", body("### /a/../b", "- A."), /exact address or scene/],
    ["another width", body("### /", "- [768] A."), /\[375\] or \[1280\]/],
    ["an item twice", body("### /", "- A.", "- [375] A."), /repeated/],
    ["a screen twice", body("### /, /", "- A."), /names a screen twice/],
    ["the earlier screen", body("### /", "- [before the change] A."), /after the change/],
    ["a long item", body("### /", `- ${"a".repeat(601)}`), /longer than 600/],
    ["41 items", body("### /", ...Array.from({ length: 41 }, (_, index) => `- Row ${index}.`)), /at most 40/],
  ];
  for (const [name, text, message] of cases) assert.throws(() => readScreenChecks(text), error => error instanceof ScreenScopeError && message.test(error.message), name);
  assert.equal(readScreenChecks(body("### /", `- ${"a".repeat(600)}`)).length, 2);
  assert.equal(readScreenChecks(body("### /", ...Array.from({ length: 40 }, (_, index) => `- Row ${index}.`))).length, 80);
});

test("a screen name is compared with the known screens only when they are given", () => {
  const text = body("### /billings", "- A.");
  assert.equal(readScreenChecks(text).length, 2);
  assert.throws(() => readScreenChecks(text, new Set(["/billing"])), /there is no screen \/billings/);
  assert.equal(readScreenChecks(text, new Set(["/billings"])).length, 2);
});

test("an item stays open for each width its picture did not settle", () => {
  const checks = readScreenChecks(body("### /", "- A.", "- [375] B."));
  const screen = (width, ...answers) => ({ route: "/", width, answers: answers.map(([number, verdict]) => ({ number, verdict })) });
  const open = screens => unansweredChecks(checks, screens).map(({ number, width }) => [number, width]);
  assert.deepEqual(open([screen(375, [1, "held"], [2, "not_held"]), screen(1280, [1, "absent"])]), [[1, 1280]]);
  assert.deepEqual(open([screen(375, [1, "missing"], [2, "held"])]), [[1, 375], [1, 1280]]);
});
