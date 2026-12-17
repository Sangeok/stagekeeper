import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import pngjs from "pngjs";
import { judge } from "./judge.mjs";

const { PNG } = pngjs;
const REPO = "example/stagekeeper";
const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const DOC = "docs/proposals/active/recipes.md";
const ROUTE = "/p/demo/pipeline";
const SCENE = "scene:recipe-selected";
const DEFINITION = { route: ROUTE, steps: [{ click: { role: "button", name: "Preview link" } }] };
const CATALOG = "The catalog shows the names and tags of shared recipes.";
const SELECTED = "The selected recipe opens a pinned link preview.";
const OTHER = "The catalog also shows the published revision.";
const CHECK = { source: DOC, statement: SELECTED, target: SCENE };
const FENCE = String.fromCharCode(96).repeat(3);
const bodyFor = checks => ["## Summary", "- " + CATALOG, "", "## Related", DOC, "",
  ...(checks === null ? [] : ["## Screen checks", FENCE + "json", JSON.stringify({ version: 1, checks }), FENCE])].join("\n");
const inputs = { pr: "7", head: HEAD, captureRun: "111", runId: "500" };

function fixture(t, { body = bodyFor([CHECK]), nextBody = body, retainedHeadTargets = [SCENE],
  amend = () => {}, previous = null, definition = DEFINITION, seen = () => "held" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "screen-scope-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "capture");
  mkdirSync(join(dir, "images"), { recursive: true });
  const results = [[ROUTE, 375, "changed"], [ROUTE, 1280, "changed"],
    [SCENE, 375, "added"], [SCENE, 1280, "same"]].map(([route, width, result]) => {
    const name = (route === ROUTE ? "p_demo_pipeline" : "scene-recipe-selected") + "." + width;
    const picture = "images/" + name + ".head.png";
    writeFileSync(join(dir, picture), PNG.sync.write(new PNG({ width: 10, height: 10 })));
    return {
      name, route, width, result, pictures: { head: picture },
      ...(route === SCENE ? { scene: { head: { route: ROUTE, steps: ['click button "Preview link"'] } } } : {}),
    };
  });
  const report = { headSha: HEAD, baseSha: BASE, errors: [], results, retainedHeadTargets };
  amend(report);
  writeFileSync(join(dir, "report.json"), JSON.stringify(report));
  if (previous) {
    mkdirSync(join(root, "earlier"));
    writeFileSync(join(root, "earlier", "judge.json"), JSON.stringify({ schemaVersion: 1, heldBasis: previous }));
  }

  let reads = 0;
  const pulls = () => ({ state: "open", body: reads++ ? nextBody : body,
    head: { sha: HEAD, repo: { full_name: REPO } }, base: { ref: "dev", sha: BASE } });
  const comments = [];
  const calls = [];
  const port = {
    async get(suffix) {
      if (suffix === "/pulls/7") return pulls();
      if (suffix === "/pulls/7/files?per_page=100&page=1") return [{ filename: DOC, status: "modified" }];
      if (suffix === "/actions/runs/111") return { path: ".github/workflows/screen-capture.yml", event: "pull_request", head_sha: HEAD };
      if (suffix === "/actions/runs/111/artifacts?per_page=100") return { artifacts: [{ id: 5, name: "screen-capture-" + HEAD }] };
      if (suffix === "/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&per_page=100&page=1") {
        return { workflow_runs: previous ? [{ id: 300, status: "completed", head_branch: "dev", display_title: "screen judge #7 " + HEAD }] : [] };
      }
      if (suffix === "/actions/runs/300/artifacts?per_page=100") return { artifacts: [{ id: 6, name: "screen-judge-7-" + HEAD }] };
      throw new Error("Unexpected GET " + suffix);
    },
    async getOptional(suffix) {
      const contents = {
        ["/contents/" + DOC + "?ref=" + HEAD]: ["## Goal", "- " + SELECTED, "- " + OTHER].join("\n"),
        ["/contents/tests/screens/recipe-selected.json?ref=" + HEAD]: JSON.stringify(definition),
      }[suffix];
      return contents ? { type: "file", content: Buffer.from(contents).toString("base64") } : null;
    },
    async download(id, to) { cpSync(id === 5 ? dir : join(root, "earlier"), to, { recursive: true }); },
    async writeComment(pr, text) { comments.push({ pr, text }); },
  };
  const run = async ({ args, input }) => {
    const { required } = JSON.parse(args[args.indexOf("--json-schema") + 1]);
    calls.push(input);
    const statements = [
      { source: "summary", text: CATALOG, changes: true, before: false },
      { source: "doc-1", text: OTHER, changes: false, before: false },
      ...(input.includes(SELECTED) ? [{ source: "doc-1", text: SELECTED, changes: false, before: false }] : []),
    ];
    const route = /^Screen: (.+)$/m.exec(input)?.[1];
    const width = Number(/^Width: (\d+)px$/m.exec(input)?.[1]);
    const answers = [...input.matchAll(/^(\d+)\. (.+)$/gm)].flatMap(([, number, sentence]) => {
      const verdict = sentence === SELECTED && route !== SCENE ? "not_held" : seen({ route, width, sentence });
      return verdict ? [{ number: Number(number), verdict, seen: "Observed picture." }] : [];
    });
    const answer = required[0] === "statements" ? { statements } : { answers };
    return { status: 0, stdout: JSON.stringify({ structured_output: answer, total_cost_usd: 0.01 }) };
  };
  const perform = () => judge({ repo: REPO, inputs, out: join(root, "out"), port, run });
  return { perform, calls, comments };
}

test("a linked assertion is judged only in its selected state, even with an identical desktop picture", async t => {
  const run = fixture(t);
  const result = await run.perform();
  assert.equal(result.outcome, "pass");
  const catalogPrompts = run.calls.filter(input => input.startsWith("Screen: " + ROUTE));
  const selectedPrompts = run.calls.filter(input => input.startsWith("Screen: " + SCENE));
  assert.equal(catalogPrompts.length, 2);
  assert.equal(selectedPrompts.length, 2);
  assert.ok(catalogPrompts.every(input => input.includes(CATALOG) && input.includes(OTHER) && !input.includes(SELECTED)));
  assert.ok(selectedPrompts.every(input => input.includes(SELECTED)));
  assert.equal(result.judgment.statements.filter(statement => statement.text === SELECTED).length, 1);
  assert.deepEqual(result.judgment.screens.filter(screen => screen.route === SCENE).map(({ width, verdict }) => [width, verdict]),
    [[375, "match"], [1280, "match"]]);
  assert.equal(run.comments.length, 1);
});

test("a real mismatch or an unanswered selected desktop picture cannot pass on the phone evidence", async t => {
  for (const [answer, reason] of [["not_held", "mismatch"], ["absent", "no-scene"], [null, "no-scene"]]) {
    await t.test(String(answer), async c => {
      const run = fixture(c, { seen: ({ route, width, sentence }) =>
        route === SCENE && width === 1280 && sentence === SELECTED ? answer : "held" });
      const result = await run.perform();
      assert.equal(result.outcome, "stop");
      assert.deepEqual(result.judgment.decision.reasons, [reason]);
      assert.ok(result.judgment.heldBasis);
    });
  }
});

test("invalid scope or missing exact capture fails without spending a model call", async t => {
  const cases = [
    ["scope is cleared after capture", { body: bodyFor(null) }, /targets no longer declared/],
    ["typo in source line", { body: bodyFor([{ ...CHECK, statement: "selected recipe opens" }]) }, /match one complete line/],
    ["previous body target", { retainedHeadTargets: [ROUTE] }, /current target list/],
    ["missing desktop image", { amend: report => { report.results.pop(); } }, /1280px/],
    ["mobile image reused on desktop", { amend: report => { report.results[3].pictures = report.results[2].pictures; } }, /1280px/],
    ["wrong interaction", { definition: { route: ROUTE, steps: [{ click: { role: "button", name: "Preview copy" } }] } }, /capture state/],
    ["malformed declaration", { body: bodyFor([{ ...CHECK, target: "scene:recipe-*" }]) }, /exact route or scene target/],
    ["before marker under head-only scope", { body: bodyFor([{ ...CHECK, statement: "[before the change] " + SELECTED }]) }, /exact source line/],
  ];
  for (const [name, options, expected] of cases) {
    await t.test(name, async c => {
      const run = fixture(c, options);
      const result = await run.perform();
      assert.equal(result.outcome, "stop");
      assert.match(result.judgment.failure, expected);
      assert.equal(run.calls.length, 0);
    });
  }
});

test("scope has a held basis and an in-flight PR-body edit cannot publish a pass", async t => {
  const rejected = await fixture(t, { seen: ({ sentence }) => sentence === SELECTED ? "not_held" : "held" }).perform();
  assert.equal(rejected.outcome, "stop");
  const newCheck = { source: "summary", statement: CATALOG, target: ROUTE };
  const changed = await fixture(t, {
    body: bodyFor([CHECK, newCheck]), retainedHeadTargets: [ROUTE, SCENE], previous: rejected.judgment.heldBasis,
  }).perform();
  assert.equal(changed.outcome, "stop");
  assert.ok(changed.judgment.decision.reasons.includes("basis-changed"));
  const revised = await fixture(t, { nextBody: bodyFor([newCheck]) }).perform();
  assert.equal(revised.outcome, "stop");
  assert.match(revised.judgment.failure, /basis changed during judgment/);
});
