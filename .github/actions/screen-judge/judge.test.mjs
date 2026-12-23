import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import pngjs from "pngjs";
import { InputError, artifactName, judge, readInputs, runName } from "./judge.mjs";
import { basisDigest } from "./verdict.mjs";

const { PNG } = pngjs;
const REPO = "Sangeok/stagekeeper";
const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const OTHER = "c".repeat(40);
const BUG = "docs/bugs/active/remove-confirm.md";
const BODY = `## Summary

- The Remove button opens a confirm panel under the row.
- The billing page shows the plan table.

## Related

- [${BUG}](${BUG})
`;

function png(dir, name, height = 40) {
  mkdirSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "images", name), PNG.sync.write(new PNG({ width: 10, height })));
  return `images/${name}`;
}

function captureFixture(root, { headSha = HEAD, results, artifactAttempt } = {}) {
  const dir = join(root, "capture-artifact");
  const report = {
    runId: "111", ...(artifactAttempt ? {artifact:`screen-capture-${headSha}-attempt-${artifactAttempt}`} : {}), baseSha: BASE, headSha, errors: [], skipped: [],
    results: results ?? [
      { name: "billing.375", route: "/billing", width: 375, result: "changed", pictures: { base: png(dir, "billing.375.base.png"), head: png(dir, "billing.375.head.png"), diff: png(dir, "billing.375.diff.png") } },
      { name: "scene-remove.375", route: "scene:remove", width: 375, result: "added", pictures: { head: png(dir, "scene-remove.375.head.png") } },
      { name: "privacy.375", route: "/privacy", width: 375, result: "unstable", side: "head", pictures: {} },
      { name: "home.375", route: "/", width: 375, result: "same" },
    ],
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "report.json"), JSON.stringify(report));
  return dir;
}

function setup(t, { body = BODY, files = [{ filename: "src/fsd/features/edit-backlog/ui/remove-backlog-button.tsx", status: "modified" }], previous = null, captureRun = {}, artifactAttempt = null, results, moveHeadAfter = Infinity, bugAtHead = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), "screen-judge-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const captureDir = captureFixture(root, { results, artifactAttempt });
  const artifacts = { 5: captureDir };
  const runs = [];
  if (previous) {
    const dir = join(root, "previous");
    mkdirSync(dir);
    writeFileSync(join(dir, "judge.json"), JSON.stringify({ schemaVersion: 1, ...previous }));
    artifacts[6] = dir;
    runs.push({ id: 400, status: "completed", head_branch: "dev", display_title: runName(7, OTHER) });
  }
  runs.push({ id: 300, status: "completed", head_branch: "dev", display_title: runName(8, HEAD) }, { id: 900, status: "completed", head_branch: "dev", display_title: runName(7, OTHER) });
  let pullReads = 0;
  const comments = [];
  const requests = [];
  const pull = () => ({ number: 7, state: "open", body, base: { ref: "dev", sha: BASE, repo: { id: 123, full_name: REPO } }, head: { sha: pullReads > moveHeadAfter ? OTHER : HEAD, repo: { id: 123, full_name: REPO } } });
  const routes = {
    "/pulls/7": () => { pullReads += 1; return pull(); },
    "/actions/runs/111": () => ({ id: 111, path: ".github/workflows/screen-capture.yml", event: "pull_request", head_sha: HEAD, ...captureRun }),
    "/actions/runs/111/artifacts?per_page=100": () => ({ artifacts: [{ id: 5, name: artifactAttempt ? `screen-capture-${HEAD}-attempt-${artifactAttempt}` : `screen-capture-${HEAD}`, expired: false }] }),
    "/pulls/7/files?per_page=100&page=1": () => files,
    "/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&per_page=100&page=1": () => ({ workflow_runs: runs }),
    "/actions/runs/400/artifacts?per_page=100": () => ({ artifacts: [{ id: 6, name: artifactName(7, OTHER), expired: false }] }),
    "/actions/runs/900/artifacts?per_page=100": () => ({ artifacts: [] }),
  };
  const docs = { [`${BUG}?ref=${BASE}`]: "- Actual: it removes at once.\n- Expected: The panel names the item before it is removed.\n", ...(bugAtHead ? { [`${BUG}?ref=${HEAD}`]: bugAtHead } : {}) };
  const port = {
    async get(suffix) {
      requests.push(suffix);
      if (!routes[suffix]) throw new Error(`unexpected GET ${suffix}`);
      return routes[suffix]();
    },
    async getOptional(suffix) {
      requests.push(suffix);
      const text = docs[suffix.replace(/^\/contents\//, "")];
      return text === undefined ? null : { type: "file", content: Buffer.from(text).toString("base64") };
    },
    async download(id, dir) { cpSync(artifacts[id], dir, { recursive: true }); },
    async writeComment(pr, text) { comments.push({ pr, text }); },
  };
  return { root, port, comments, requests, out: join(root, "out") };
}

function model(answers) {
  const calls = [];
  const run = async ({ args, input, cwd }) => {
    const schema = JSON.parse(args[args.indexOf("--json-schema") + 1]);
    calls.push({ input, cwd, pictures: cwd && existsSync(cwd) ? ["base.png", "head.png", "diff.png"].filter(name => existsSync(join(cwd, name))) : [] });
    const answer = schema.required[0] === "statements"
      ? { statements: [
        { source: "summary", text: "The Remove button opens a confirm panel under the row.", changes: true },
        { source: "summary", text: "The billing page shows the plan table.", changes: false },
        { source: "doc-1", text: "The panel names the item before it is removed.", changes: true },
        { source: "summary", text: "Made up.", changes: true },
      ] }
      : { answers: answers(input.split("\n")[0].slice("Screen: ".length)) };
    return { status: 0, stdout: JSON.stringify({ is_error: false, structured_output: answer, total_cost_usd: 0.01 }) };
  };
  return { run, calls };
}

const inputs = { pr: "7", head: HEAD, captureRun: "111", runId: "500" };
const held = (...numbers) => numbers.map(number => ({ number, verdict: "held", seen: `shows ${number}` }));

test("the judge numbers the statements of the Summary and the linked bug, judges each changed and new screen with its pictures, and passes", async t => {
  const { port, comments, out } = setup(t);
  const absent = number => ({ number, verdict: "absent", seen: "" });
  const { run, calls } = model(route => (route === "scene:remove" ? [...held(1, 3), absent(2)] : [...held(2), absent(1), absent(3)]));
  const result = await judge({ repo: REPO, inputs, runUrl: "https://judge", out, port, run });
  assert.equal(result.outcome, "pass");
  assert.equal(result.exitCode, 0);
  const judgment = JSON.parse(readFileSync(join(out, "judge.json"), "utf8"));
  assert.deepEqual(judgment.statements.map(statement => [statement.number, statement.source, statement.changes]), [[1, "summary", true], [2, "summary", false], [3, "doc-1", true]]);
  assert.deepEqual(judgment.dropped, [{ source: "summary", text: "Made up." }]);
  assert.deepEqual(judgment.screens.map(screen => [screen.route, screen.verdict]), [["/billing", "match"], ["scene:remove", "match"], ["/privacy", "not-checked"]]);
  assert.deepEqual(judgment.basis.sources.map(source => [source.id, source.path, source.writtenHere]), [["summary", null, false], ["doc-1", BUG, false]]);
  assert.equal(judgment.basis.digest, basisDigest(judgment.basis.sources));
  assert.deepEqual(judgment.decision, { stop: false, reasons: [] });
  assert.equal(judgment.heldBasis, null);
  assert.equal(judgment.calls, 3);
  assert.deepEqual(calls.slice(1).map(call => call.pictures).sort(), [["base.png", "head.png", "diff.png"], ["head.png"]]);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].text, readFileSync(join(out, "comment.md"), "utf8"));
  assert.match(comments[0].text, /\*\*🟣 Pass\*\*: 1 screen was not checked\./);
});

test("missing answers are not a match or a new stop when another screen covers the Summary change", async t => {
  const { port, comments, out } = setup(t);
  const { run, calls } = model(route => route === "/billing" ? held(2, 3) : held(1, 2, 3));
  const { exitCode, judgment } = await judge({ repo: REPO, inputs, runUrl: "https://judge", out, port, run });
  assert.equal(exitCode, 0);
  assert.equal(calls.length, 3);
  assert.equal(judgment.heldBasis, null);
  assert.deepEqual(judgment.noScene, []);
  assert.equal(judgment.screens[0].verdict, "incomplete");
  assert.equal(judgment.screens[0].answers[0].verdict, "missing");
  assert.equal(judgment.screens[0].reason, "1 missing answer (1).");
  assert.ok(comments[0].text.includes("🟣 Pass**: 1 screen was incomplete; 1 screen was not checked"));
  assert.ok(comments[0].text.includes("🟣 Incomplete | `/billing` | 375 |  | 1 missing answer (1)."));
});

test("a statement shown otherwise and a Summary change no screen shows both stop the merge and hold the basis", async t => {
  const { port, comments, out } = setup(t);
  const { run } = model(route => (route === "/billing" ? [{ number: 2, verdict: "not_held", seen: "the table is gone" }] : held(3)));
  const result = await judge({ repo: REPO, inputs, runUrl: "https://judge", out, port, run });
  assert.equal(result.exitCode, 1);
  const judgment = JSON.parse(readFileSync(join(out, "judge.json"), "utf8"));
  assert.deepEqual(judgment.decision, { stop: true, reasons: ["mismatch", "no-scene"] });
  assert.deepEqual(judgment.noScene, [1]);
  assert.equal(judgment.screens[0].verdict, "mismatch");
  assert.ok(comments[0].text.includes("2: the table is gone<br>2 missing answers (1, 3)."));
  assert.equal(judgment.heldBasis, judgment.basis.digest);
  assert.match(comments[0].text, /🟠 No scene: 1\. "The Remove button opens a confirm panel under the row\."/);
});

test("a pass under another basis than the one an earlier judgment of the pull request stopped under is a stop", async t => {
  const { port, comments, out, requests } = setup(t, { previous: { heldBasis: "f".repeat(64) } });
  const { run } = model(() => held(1, 2, 3));
  const result = await judge({ repo: REPO, inputs, runUrl: "https://judge", out, port, run });
  assert.equal(result.exitCode, 1);
  const judgment = JSON.parse(readFileSync(join(out, "judge.json"), "utf8"));
  assert.deepEqual(judgment.decision, { stop: true, reasons: ["basis-changed"] });
  assert.equal(judgment.previousRun, 400);
  assert.equal(judgment.heldBasis, "f".repeat(64));
  assert.ok(!requests.includes("/actions/runs/300/artifacts?per_page=100"));
  assert.match(comments[0].text, /changed after a stop/);
});

test("a linked document changed by the pull request is read at the head and flagged, as are changed capture tools", async t => {
  const files = [{ filename: BUG, status: "added" }, { filename: "scripts/verify/scenes.mjs", status: "modified" }];
  const { port, comments, out, requests } = setup(t, { files, bugAtHead: "- Expected: The panel names the item before it is removed.\n" });
  const { run } = model(() => held(1, 2, 3));
  await judge({ repo: REPO, inputs, runUrl: "https://judge", out, port, run });
  assert.ok(requests.includes(`/contents/${BUG}?ref=${HEAD}`));
  assert.ok(!requests.includes(`/contents/${BUG}?ref=${BASE}`));
  assert.match(comments[0].text, /The basis was written in this pull request: `docs\/bugs\/active\/remove-confirm\.md`/);
  assert.match(comments[0].text, /changes the capture tools/);
});

test("inputs that do not match the capture run stop the merge without asking the model", async t => {
  for (const captureRun of [{ path: ".github/workflows/check.yml" }, { event: "workflow_dispatch" }, { head_sha: OTHER }]) {
    const { port, comments, out } = setup(t, { captureRun });
    const result = await judge({ repo: REPO, inputs, runUrl: "https://judge", out, port, run: () => assert.fail("no model call") });
    assert.equal(result.exitCode, 1);
    assert.match(comments[0].text, /\*\*🔴 Stop\*\*: the judge failed: the capture run is not the screen-capture run of this head\./);
    assert.equal(JSON.parse(readFileSync(join(out, "judge.json"), "utf8")).failure, "the capture run is not the screen-capture run of this head");
  }
});

test("a capture that compared no screens is a judge failure, while a capture with every screen the same is judged for missing scenes", async t => {
  const failed = setup(t);
  writeFileSync(join(failed.root, "capture-artifact", "report.json"), JSON.stringify({ headSha: HEAD, results: [], errors: [{ side: "head", reason: "Launch failed at build" }] }));
  const stopped = await judge({ repo: REPO, inputs, runUrl: "https://judge", out: failed.out, port: failed.port, run: () => assert.fail("no model call") });
  assert.equal(stopped.exitCode, 1);
  assert.match(failed.comments[0].text, /the capture compared no screens \(head: Launch failed at build\)/);

  const same = setup(t, { results: [{ name: "home.375", route: "/", width: 375, result: "same" }] });
  const { run, calls } = model(() => assert.fail("no screen call"));
  const result = await judge({ repo: REPO, inputs, runUrl: "https://judge", out: same.out, port: same.port, run });
  assert.equal(calls.length, 1);
  assert.equal(result.exitCode, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(same.out, "judge.json"), "utf8")).noScene, [1]);
});

test("a head that is not or no longer the pull request head writes nothing and succeeds", async t => {
  const moved = setup(t, { moveHeadAfter: 0 });
  assert.deepEqual(await judge({ repo: REPO, inputs, runUrl: "https://judge", out: moved.out, port: moved.port, run: () => assert.fail("no model call") }), { outcome: "superseded", exitCode: 0 });
  assert.deepEqual(moved.requests, ["/pulls/7"]);

  const during = setup(t, { moveHeadAfter: 1 });
  const { run } = model(() => held(1, 2, 3));
  assert.deepEqual(await judge({ repo: REPO, inputs, runUrl: "https://judge", out: during.out, port: during.port, run }), { outcome: "superseded", exitCode: 0 });
  assert.equal(during.comments.length, 0);
  assert.equal(existsSync(during.out), false);
});

test("inputs are a pull request number, a full head SHA and run ids", () => {
  assert.deepEqual(readInputs(inputs), { pr: 7, head: HEAD, captureRun: 111, runId: 500 });
  for (const bad of [{ pr: "7; rm" }, { pr: "0" }, { head: "abc" }, { head: HEAD.toUpperCase() }, { captureRun: "x" }, { runId: "" }]) {
    assert.throws(() => readInputs({ ...inputs, ...bad }), InputError, JSON.stringify(bad));
  }
  assert.equal(runName(7, HEAD), `screen judge #7 ${HEAD}`);
  assert.equal(artifactName(7, HEAD), `screen-judge-7-${HEAD}`);
});

test("the workflow names each run the way complete and later judgments look for it", () => {
  const line = readFileSync(new URL("../../workflows/screen-judge.yml", import.meta.url), "utf8").split("\n").find(entry => entry.startsWith("run-name:"));
  const value = line.slice("run-name:".length).trim();
  const template = value.startsWith('"') ? JSON.parse(value) : value.split(" #")[0].trim();
  const formats = /^\$\{\{ inputs\.operation == 'rebaseline' && format\('([^']+)', inputs\.pr, inputs\.head\) \|\| inputs\.operation == 'controlled-rerun' && format\('([^']+)', inputs\.pr, inputs\.head\) \|\| format\('([^']+)', inputs\.pr, inputs\.head\) \}\}$/.exec(template);
  assert.ok(formats, "the workflow must distinguish control runs from judgment runs");
  const title = format => format.replace("{0}", "7").replace("{1}", HEAD);
  assert.equal(title(formats[1]), "screen rebaseline #7 " + HEAD);
  assert.equal(title(formats[3]), runName(7, HEAD));
  assert.equal(title(formats[2]), "screen capture rerun #7 " + HEAD);
});

test("the real judge writes separate held evidence, with the same STOP in its normal output and no passing receipt", async t => {
  const { port, out } = setup(t, { previous: { heldBasis: "f".repeat(64) },
    captureRun: { run_attempt: 2 }, artifactAttempt: 2 });
  const { run } = model(() => held(1, 2, 3));
  const result = await judge({ repo: REPO, inputs, runUrl: "https://judge", out, port, run, judgeAttempt: 1 });
  const read = file => JSON.parse(readFileSync(join(out,file),"utf8"));
  assert.equal(result.exitCode,1);
  const audit = read("held-evidence.json");
  assert.equal(audit.coverage,"not-proven");
  assert.deepEqual(audit.judgment,read("judge.json"));
  assert.deepEqual(audit.receipt,read("receipt.json"));
  assert.equal(audit.receipt.verdict,"indeterminate");
  assert.deepEqual(audit.judgment.decision,{stop:true,reasons:["basis-changed"]});
});

test("the text of the basis that stopped is carried through later judgments and compared with the current one in the comment", async t => {
  const sources = [{ id: "summary", path: null, text: "- The billing page shows a dialog." }];
  const digest = basisDigest(sources);
  let previous = { heldBasis: digest, basis: { digest, sources } };
  for (const attempt of ["first", "second"]) {
    const { port, comments, out } = setup(t, { previous });
    const { run } = model(() => held(1, 2, 3));
    await judge({ repo: REPO, inputs, runUrl: "https://judge", out, port, run });
    previous = JSON.parse(readFileSync(join(out, "judge.json"), "utf8"));
    assert.deepEqual(previous.decision.reasons, ["basis-changed"], attempt);
    assert.equal(previous.heldBasis, digest, attempt);
    assert.deepEqual(previous.heldBasisText.sources, sources, attempt);
    assert.match(comments[0].text, /Removed: "- The billing page shows a dialog\."/, attempt);
    assert.match(comments[0].text, /Added: "- The billing page shows the plan table\."/, attempt);
  }
});
