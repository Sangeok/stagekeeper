import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { saveScreenText } from "./screen-text.mjs";

test("the text is saved beside its picture, and a page that gives no text keeps the picture without one", async t => {
  const dir = mkdtempSync(join(tmpdir(), "save-text-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const warn = t.mock.method(console, "warn", () => {});
  const page = { ariaSnapshot: async () => '- button "Remove"', evaluate: async () => ({ text: "Remove", cut: [] }) };

  await saveScreenText(page, join(dir, "home.375.png"));
  await saveScreenText({ ...page, evaluate: async () => { throw new Error("page closed\nstack"); } }, join(dir, "terms.375.png"));

  assert.deepEqual(JSON.parse(readFileSync(join(dir, "home.375.json"), "utf8")), { text: "Remove", cut: [], outline: '- button "Remove"' });
  assert.equal(existsSync(join(dir, "terms.375.json")), false);
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [[`The text of ${join(dir, "terms.375.png")} was not saved: page closed`]]);
});
