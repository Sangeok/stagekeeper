import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { decidedByText, readScreenText, shownText, textNotes } from "./screen-text.mjs";

const saved = (text, extra = {}) => ({ text, outline: "", cut: [], ...extra });

function captured(t, files) {
  const dir = mkdtempSync(join(tmpdir(), "screen-text-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "images"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, "images", name), typeof content === "string" ? content : JSON.stringify(content));
  return dir;
}

const both = { base: "images/x.base.png", head: "images/x.head.png" };
const entry = (width, extra = {}) => ({ name: `billing.${width}`, route: "/billing", width, result: "changed", pictures: both, ...extra });
const checksOf = (...texts) => texts.flatMap((text, index) => [375, 1280].map(width => ({ number: index + 1, target: "/billing", width, text })));

test("the text of a picture is read beside it, and a missing, broken, oversized or misnamed file leaves the picture alone", t => {
  const dir = captured(t, {
    "billing.375.head.json": { text: "Pro", outline: "- text: Pro", cut: ["Max", 3] },
    "broken.375.head.json": "{",
    "shape.375.head.json": { text: ["Pro"], outline: "" },
    "long.375.head.json": saved("x".repeat(100_001)),
  });
  writeFileSync(join(dir, "outside.375.head.json"), JSON.stringify(saved("outside")));

  assert.deepEqual(readScreenText(dir, entry(375), "head"), { text: "Pro", outline: "- text: Pro", cut: ["Max"] });
  assert.equal(readScreenText(dir, entry(375), "base"), null);
  assert.equal(readScreenText(dir, entry(375, { pictures: { base: both.base } }), "head"), null);
  for (const name of ["absent.375", "broken.375", "shape.375", "long.375", "../outside.375"]) assert.equal(readScreenText(dir, entry(375, { name }), "head"), null, name);
});

test("the model gets the visible lines with table cells kept apart and the names of disabled buttons", () => {
  const text = "Plan\n\n  Runs   per window \n100\tInbox\n\nAdd QA";
  const outline = '- button "Add QA" [disabled]\n- button "Save"\n- button "Add QA" [disabled]\n- button "Say \\"hi\\"" [disabled] [pressed]';
  assert.equal(shownText({ text, outline }), 'Plan\nRuns per window\n100\tInbox\nAdd QA\n\nDisabled buttons: "Add QA", "Say \\"hi\\""');
  assert.equal(shownText(saved("Plan")), "Plan");
});

test("only a quoted text that is nowhere on the screen is decided without the model, and always as a mismatch", () => {
  const screenText = { text: "LAST USED\nWait for the\nowner’s “yes”", outline: '- textbox "Title": Order totals', cut: [] };
  const statements = [
    'The heading is exactly "Last used"', 'The note contains "wait for the owner\'s"', 'The note contains “owner\'s "yes"”', 'The field is exactly "Order totals"',
    'The button is exactly "Delete"', 'The note starts with "Wait for an owner"', "The note is exactly “Delete”.",
    'The note does not contain "Delete"', '[look] The button beside "Delete" is red',
  ].map((text, index) => ({ number: index + 1, text }));

  const decided = decidedByText(statements, screenText);

  assert.deepEqual(decided.map(answer => [answer.number, answer.verdict]), [[5, "not_held"], [6, "not_held"], [7, "not_held"]]);
  assert.equal(decided[0].seen, 'Compared without the model: "Delete" is nowhere in the text of this screen.');
});

test("text that appears, disappears or gets cut off without an item is noted once for both widths", t => {
  const before = saved("Billing\nYour plan\nOld note\nCheckout is being built.", { cut: ["Max"] });
  const after = saved("Billing\nYour  plan\nNew note\nCheckout is open.\nPay now", { cut: ["Max", "Inbox or your session"] });
  const dir = captured(t, { "billing.375.base.json": before, "billing.375.head.json": after, "billing.1280.base.json": before, "billing.1280.head.json": { ...after, cut: [] } });
  const report = { results: [entry(1280), entry(375)] };

  assert.deepEqual(textNotes({ report, captureDir: dir, checks: checksOf('The button is exactly "Pay now"', 'The last line contains "is open"') }), [
    { route: "/billing", kind: "added", text: "New note", widths: [375, 1280] },
    { route: "/billing", kind: "removed", text: "Old note", widths: [375, 1280] },
    { route: "/billing", kind: "removed", text: "Checkout is being built.", widths: [375, 1280] },
    { route: "/billing", kind: "cut", text: "Inbox or your session", widths: [375] },
  ]);
});

test("a new screen gets only cut-off notes, and an unchanged, unlisted or textless screen gets none", t => {
  const dir = captured(t, { "billing.375.head.json": saved("Billing\nMax", { cut: ["Max"] }), "same.375.base.json": saved("A"), "same.375.head.json": saved("B") });
  const checks = checksOf('The heading is exactly "Billing"');
  const notes = (...results) => textNotes({ report: { results }, captureDir: dir, checks });

  assert.deepEqual(notes(entry(375, { result: "added", pictures: { head: both.head } })), [{ route: "/billing", kind: "cut", text: "Max", widths: [375] }]);
  assert.deepEqual(notes(entry(375, { name: "same.375", result: "same" })), []);
  assert.deepEqual(notes(entry(375, { name: "same.375", route: "/other" })), []);
  assert.deepEqual(notes(entry(375, { name: "absent.375" })), []);
  assert.deepEqual(textNotes({ report: { skipped: true }, captureDir: dir, checks }), []);
});
