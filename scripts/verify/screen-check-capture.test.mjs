import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const head = "b".repeat(40);
const checks = [
  { source: "summary", statement: "The chosen item has a preview.", target: "scene:choose" },
  { source: "summary", statement: "The library shows a list.", target: "/library" },
  { source: "summary", statement: "The library shows a search box.", target: "/library" },
];
const summary = ["## Summary", ...checks.map(check => `- ${check.statement}`)].join("\n");
const body = [summary, "## Screen checks", "```json", JSON.stringify({ version: 1, checks }), "```"].join("\n");

function picture(red) {
  const image = new PNG({ width: 1, height: 1 });
  image.data.set([red, 255, 255, 255]);
  return PNG.sync.write(image);
}

function compare(t, markdown, sha = head) {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), "scope-capture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const event = join(root, "event.json");
  const out = join(root, "report");
  writeFileSync(event, JSON.stringify({ pull_request: { body: markdown, head: { sha } } }));
  for (const side of ["base", "head"]) {
    const dir = join(root, side);
    mkdirSync(dir);
    const shots = [];
    for (const [route, id] of [["/library", "library"], ["scene:choose", "scene-choose"], ["scene:choose-other", "scene-choose-other"]]) {
      for (const width of [375, 1280]) {
        const name = `${id}.${width}`;
        const files = [`${name}.png`, `${name}.again.png`];
        const bytes = picture(side === "head" && width === 1280 ? 254 : 255);
        for (const file of files) writeFileSync(join(dir, file), bytes);
        shots.push({ name, route, width, files, errors: [], stable: true });
      }
    }
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ shots }));
  }
  const result = spawnSync(process.execPath, [
    fileURLToPath(new URL("./screens.mjs", import.meta.url)), "compare",
    "--base", join(root, "base"), "--head", join(root, "head"), "--out", out,
    "--base-sha", "a".repeat(40), "--head-sha", head, "--run-id", "42", "--run-url", "https://example.test/run/42", "--artifact", "screens",
  ], { env: { ...process.env, GITHUB_EVENT_PATH: event }, encoding: "utf8", timeout: 30_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { errors: 0, listed: 0, same: 6 });
  return { out, report: JSON.parse(readFileSync(join(out, "report.json"), "utf8")) };
}

test("the compare command keeps only requested same-screen head pictures at both widths, even for a subthreshold pixel difference", t => {
  const { out, report } = compare(t, body);
  const names = ["library.1280", "library.375", "scene-choose.1280", "scene-choose.375"];
  assert.deepEqual(readdirSync(join(out, "images")).sort(), names.map(name => `${name}.head.png`));
  assert.deepEqual(report.retainedHeadTargets, ["/library", "scene:choose"]);
  assert.deepEqual(report.results.filter(entry => entry.pictures).map(entry => entry.pictures), names.map(name => ({ head: `images/${name}.head.png` })));
  assert.deepEqual(readFileSync(join(out, "images", "library.1280.head.png")), picture(254));
  assert.match(readFileSync(join(out, "comment.md"), "utf8"), /gh run download 42/);
});

test("absent, malformed or stale screen checks do not retain unrelated pictures or discard the ordinary comparison", t => {
  for (const [markdown, sha] of [[summary, head], [body.replace('"version":1', '"version":2'), head], [body.replace('"version":1', '"version":'), head], [body, "c".repeat(40)]]) {
    const { out, report } = compare(t, markdown, sha);
    assert.deepEqual(readdirSync(join(out, "images")), []);
    assert.deepEqual(report.skipped, []);
    assert.equal(report.retainedHeadTargets, undefined);
    assert.equal(report.results.filter(entry => entry.pictures).length, 0);
  }
});
