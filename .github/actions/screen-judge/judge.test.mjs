import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import pngjs from "pngjs";
import { InputError, artifactName, judge, readInputs, runName } from "./judge.mjs";
import { readScreenChecks } from "./scope.mjs";
import { basisDigest, checksDigest } from "./verdict.mjs";

const { PNG } = pngjs;
const REPO = "Sangeok/stagekeeper";
const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const OTHER = "c".repeat(40);
const BUG = "docs/bugs/active/remove-confirm.md";
const PLAN = "docs/proposals/active/remove-confirm.md";
const BODY = `## Summary

- The Remove button opens a confirm panel under the row.
- The billing page shows the plan table.

## Related

- [${BUG}](${BUG})
- ${PLAN}

## Screen checks

### scene:remove
- [375] [look] A confirm panel is open under the row.
- [375] The panel contains "K-7".

### /billing
- [375] [look] The billing page shows the plan table.
`;
const DEFINITION = { route: "/billing", steps: [{ click: { role: "button", name: "Remove" } }] };
const without = line => BODY.replace(`${line}\n`, "");

function png(dir, name, height = 40) {
  mkdirSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "images", name), PNG.sync.write(new PNG({ width: 10, height })));
  return `images/${name}`;
}

function captureFixture(root, { headSha = HEAD, results } = {}) {
  const dir = join(root, "capture-artifact");
  const report = {
    baseSha: BASE, headSha, errors: [], skipped: [],
    results: results ?? [
      { name: "billing.375", route: "/billing", width: 375, result: "changed", pictures: { base: png(dir, "billing.375.base.png"), head: png(dir, "billing.375.head.png"), diff: png(dir, "billing.375.diff.png") } },
      { name: "scene-remove.375", route: "scene:remove", width: 375, result: "added", scene: { head: { route: "/billing", steps: ['click button "Remove"'] } }, pictures: { head: png(dir, "scene-remove.375.head.png") } },
      { name: "privacy.375", route: "/privacy", width: 375, result: "unstable", side: "head", pictures: {} },
      { name: "home.375", route: "/", width: 375, result: "same" },
    ],
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "report.json"), JSON.stringify(report));
  return dir;
}

function setup(t, { body = BODY, files = [{ filename: "src/fsd/features/edit-backlog/ui/remove-backlog-button.tsx", status: "modified" }], previous = null, captureRun = {}, results, moveHeadAfter = Infinity, bugAtHead = null, nextBody = body, definition = DEFINITION, amend = () => {}, extraPicture = null, older = null, texts = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "screen-judge-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const captureDir = captureFixture(root, { results });
  const reportFile = join(captureDir, "report.json");
  const report = JSON.parse(readFileSync(reportFile, "utf8"));
  if (extraPicture) png(captureDir, extraPicture);
  for (const [name, content] of Object.entries(texts)) writeFileSync(join(captureDir, "images", `${name}.json`), JSON.stringify(content));
  amend(report);
  writeFileSync(reportFile, JSON.stringify(report));
  const artifacts = { 5: captureDir };
  const runs = [];
  if (previous) {
    const dir = join(root, "previous");
    mkdirSync(dir);
    writeFileSync(join(dir, "judge.json"), typeof previous === "string" ? previous : JSON.stringify({ schemaVersion: 2, ...previous }));
    artifacts[6] = dir;
    runs.push({ id: 400, status: "completed", head_branch: "dev", display_title: runName(7, OTHER) });
  }
  if (older) {
    const dir = join(root, "older");
    mkdirSync(dir);
    writeFileSync(join(dir, "judge.json"), JSON.stringify(older));
    artifacts[4] = dir;
    runs.push({ id: 350, status: "completed", head_branch: "dev", display_title: runName(7, OTHER) });
  }
  runs.push({ id: 300, status: "completed", head_branch: "dev", display_title: runName(8, HEAD) }, { id: 900, status: "completed", head_branch: "dev", display_title: runName(7, OTHER) });
  let pullReads = 0;
  const comments = [];
  const requests = [];
  const pull = () => ({ number: 7, state: "open", body: pullReads > 1 ? nextBody : body, base: { ref: "dev", sha: BASE }, head: { sha: pullReads > moveHeadAfter ? OTHER : HEAD, repo: { full_name: REPO } } });
  const routes = {
    "/pulls/7": () => { pullReads += 1; return pull(); },
    "/actions/runs/111": () => ({ path: ".github/workflows/screen-capture.yml", event: "pull_request", head_sha: HEAD, ...captureRun }),
    "/actions/runs/111/artifacts?per_page=100": () => ({ artifacts: [{ id: 5, name: `screen-capture-${HEAD}`, expired: false }] }),
    "/pulls/7/files?per_page=100&page=1": () => files,
    "/actions/workflows/screen-judge.yml/runs?event=workflow_dispatch&branch=dev&per_page=100&page=1": () => ({ workflow_runs: runs }),
    "/actions/runs/400/artifacts?per_page=100": () => ({ artifacts: [{ id: 6, name: artifactName(7, OTHER), expired: false }] }),
    "/actions/runs/350/artifacts?per_page=100": () => ({ artifacts: [{ id: 4, name: artifactName(7, OTHER), expired: false }] }),
    "/actions/runs/900/artifacts?per_page=100": () => ({ artifacts: [] }),
  };
  const docs = { [`tests/screens/remove.json?ref=${HEAD}`]: JSON.stringify(definition), [`${BUG}?ref=${BASE}`]: "- Actual: it removes at once.\n- Expected: The panel names the item before it is removed.\n", ...(bugAtHead ? { [`${BUG}?ref=${HEAD}`]: bugAtHead } : {}) };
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

function model(answers, warnings = { items: [], unlisted: [] }) {
  const calls = [];
  const run = async ({ args, input, cwd }) => {
    const schema = JSON.parse(args[args.indexOf("--json-schema") + 1]);
    calls.push({ input, cwd, pictures: cwd && existsSync(cwd) ? ["base.png", "head.png", "diff.png"].filter(name => existsSync(join(cwd, name))) : [] });
    if (schema.required[0] === "items" && warnings === null) return { status: 1, stdout: "" };
    const answer = schema.required[0] === "items" ? warnings : { answers: answers(input.split("\n")[0].slice("Screen: ".length)) };
    return { status: 0, stdout: JSON.stringify({ is_error: false, structured_output: answer, total_cost_usd: 0.01 }) };
  };
  return { run, calls, screenCalls: () => calls.filter(call => call.input.startsWith("Screen: ")) };
}

const inputs = { pr: "7", head: HEAD, captureRun: "111", runId: "500" };
const held = (...numbers) => numbers.map(number => ({ number, verdict: "held", seen: `shows ${number}` }));

const allHeld = () => held(1, 2, 3);
const perform = async (t, options, run = model(allHeld).run) => {
  const context = setup(t, options);
  const result = await judge({ repo: REPO, inputs, runUrl: "https://judge", out: context.out, port: context.port, run });
  return { ...context, ...result, comment: context.comments[0]?.text };
};

test("the judge asks about each changed and new screen only the items that name it, with its pictures, and passes", async t => {
  const { run, calls, screenCalls } = model(allHeld);
  const { exitCode, outcome, judgment, comments, out } = await perform(t, {}, run);
  assert.deepEqual([outcome, exitCode], ["pass", 0]);
  assert.deepEqual(judgment, JSON.parse(readFileSync(join(out, "judge.json"), "utf8")));
  assert.deepEqual(judgment.screens.map(screen => [screen.route, screen.verdict, screen.answers.map(answer => answer.number)]),
    [["/billing", "match", [3]], ["scene:remove", "match", [1, 2]], ["/privacy", "not-checked", []]]);
  assert.equal(judgment.basis.digest, basisDigest(judgment.basis));
  assert.deepEqual(judgment.decision, { stop: false, reasons: [] });
  assert.equal(judgment.heldBasis, null);
  assert.equal(judgment.calls, 5);
  assert.equal(calls.length, 5);
  assert.deepEqual(screenCalls().map(call => call.pictures).sort(), [["base.png", "head.png", "diff.png"], ["base.png", "head.png", "diff.png"], ["head.png"], ["head.png"]]);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].text, readFileSync(join(out, "comment.md"), "utf8"));
  assert.match(comments[0].text, /\*\*🟣 Pass\*\*: 1 screen was not checked\./);
});

test("sentences outside Screen checks never stop a pull request: they are shown as warnings, as are items a picture cannot settle", async t => {
  const warnings = { items: [{ number: 2, problem: "vague" }], unlisted: [{ source: "bug-2", text: "The panel names the item before it is removed." }, { source: "summary", text: "Made up." }] };
  const { run, calls } = model(allHeld, warnings);
  const { outcome, comment } = await perform(t, {}, run);
  assert.equal(outcome, "pass");
  assert.match(comment, /- Item 2\. "The panel contains "K-7"\." is vague/);
  assert.match(comment, /- Not graded, only in docs\/bugs\/active\/remove-confirm\.md: "The panel names the item before it is removed\."/);
  assert.doesNotMatch(comment, /Made up/);
  assert.match(comment, /Linked proposals are not graded: `docs\/proposals\/active\/remove-confirm\.md`/);
  assert.ok(calls.some(call => call.input.includes("The billing page shows the plan table.") && call.input.includes('name="Summary"')));
});

test("a failed review of the wording leaves the verdict as it is and says so", async t => {
  const { outcome, judgment, comment } = await perform(t, {}, model(allHeld, null).run);
  assert.equal(outcome, "pass");
  assert.equal(judgment.warnings, null);
  assert.match(comment, /The wording of the description could not be reviewed/);
});

test("a wrong item and an item its picture does not answer both stop the merge and hold the items", async t => {
  for (const second of [[{ number: 2, verdict: "absent", seen: "no panel" }], []]) {
    const { run } = model(route => (route === "/billing" ? [{ number: 3, verdict: "not_held", seen: "the table is gone" }] : [...held(1), ...second]));
    const { exitCode, judgment, comment } = await perform(t, {}, run);
    assert.equal(exitCode, 1);
    assert.deepEqual(judgment.decision, { stop: true, reasons: ["mismatch", "no-scene"] });
    assert.deepEqual(judgment.noScene, [{ number: 2, target: "scene:remove", width: 375, text: 'The panel contains "K-7".' }]);
    assert.equal(judgment.heldBasis, judgment.basis.digest);
    assert.match(comment, /🔴 Mismatch \| `\/billing` \| 375 \| 3\. "\\\[look\\\] The billing page shows the plan table\." \| 3: the table is gone/);
    assert.match(comment, /- 🟠 Not shown: 2\. "The panel contains "K-7"\." on `scene:remove` at 375/);
  }
});

test("the saved text of a picture settles a wrong item without the model and shows text changes no item mentions", async t => {
  const { run, screenCalls } = model(() => held(1, 3));
  const { exitCode, judgment, comment } = await perform(t, { texts: {
    "billing.375.base": { text: "Billing\nOld note", outline: "", cut: [] },
    "billing.375.head": { text: "Billing\nNew note", outline: "", cut: ["Max"] },
    "scene-remove.375.head": { text: "Remove item\nK-9", outline: "", cut: [] },
  } }, run);
  assert.equal(exitCode, 1);
  assert.deepEqual(judgment.decision.reasons, ["mismatch"]);
  assert.deepEqual(judgment.screens.find(entry => entry.route === "scene:remove").answers.map(answer => [answer.number, answer.verdict]).at(-1), [2, "not_held"]);
  assert.ok(screenCalls().filter(call => call.input.startsWith("Screen: /billing")).every(call => call.input.includes("<screen-text of=\"head.png\">\nBilling\nNew note\n</screen-text>")));
  assert.deepEqual(judgment.textNotes.map(note => [note.kind, note.text]), [["added", "New note"], ["removed", "Old note"], ["cut", "Max"]]);
  assert.match(comment, /- `\/billing` at 375 has new text that no item mentions: "New note"/);
});

test("a changed screen that no item names stops the pull request, even with a reason line", async t => {
  const body = BODY.replace("### /billing\n- [375] [look] The billing page shows the plan table.\n", "") + "\nNot captured: the billing page needs a real card.\n";
  const { run, screenCalls } = model(allHeld);
  const { outcome, judgment, comment } = await perform(t, { body }, run);
  assert.equal(outcome, "stop");
  assert.deepEqual(judgment.decision.reasons, ["uncovered"]);
  assert.ok(screenCalls().every(call => call.input.startsWith("Screen: scene:remove\n")));
  assert.match(comment, /🟠 Not listed \| `\/billing`/);
});

test("an item limited to the other width does not cover a changed screen", async t => {
  const { judgment } = await perform(t, {
    body: BODY.replace("- [375] [look] The billing", "- [1280] [look] The billing"),
    amend: report => {
      const { diff } = report.results[0].pictures;
      report.results.push({ ...report.results[0], name: "billing.1280", width: 1280, pictures: { diff, head: "images/billing.1280.head.png" } });
    },
    extraPicture: "billing.1280.head.png",
  });
  assert.deepEqual(judgment.decision.reasons, ["uncovered"]);
  assert.deepEqual(judgment.screens.filter(screen => screen.route === "/billing").map(screen => [screen.width, screen.verdict]), [[375, "not-listed"], [1280, "match"]]);
});

test("screen files without items or a reason stop, and a reason is enough when no screen differs", async t => {
  const results = [{ name: "home.375", route: "/", width: 375, result: "same" }];
  const files = [{ filename: "src/fsd/features/edit-backlog/ui/remove-backlog-button.tsx", status: "modified" }];
  const plain = "## Summary\n\nRenames a helper.\n";
  for (const [body, changed, reasons] of [[plain, files, ["undeclared"]], [`${plain}\nNo screen change: only a helper name.\n`, files, []], [plain, [{ filename: "docs/a.md", status: "modified" }], []]]) {
    const { run, screenCalls } = model(() => assert.fail("no screen call"));
    const { judgment, out } = await perform(t, { body, files: changed, results }, run);
    assert.deepEqual(judgment.decision, { stop: reasons.length > 0, reasons }, body);
    assert.equal(screenCalls().length, 0);
    assert.equal(existsSync(join(out, "basis-changed.json")), false);
    assert.equal(existsSync(join(out, "graded.txt")), reasons.length === 0);
    if (!reasons.length) assert.equal(readFileSync(join(out, "graded.txt"), "utf8"), `${checksDigest(readScreenChecks(body))}-${BASE}\n`);
  }
});

const stopped = async t => (await perform(t, {}, model(() => [...held(1, 2), { number: 3, verdict: "not_held", seen: "gone" }]).run)).judgment;

test("after a stop an added item needs no approval and is marked, while a removed or reworded item stops until the owner confirms it", async t => {
  const first = await stopped(t);
  const added = await perform(t, { previous: first, body: `${BODY}- [375] [look] The billing page shows the price.\n` }, model(() => held(1, 2, 3, 4)).run);
  assert.equal(added.outcome, "pass");
  assert.equal(added.judgment.previousRun, 400);
  assert.match(added.comment, /- 4\. "\\\[look\\\] The billing page shows the price\." · `\/billing` · 375 · \*\*added after the first judgment\*\*/);
  assert.equal(added.comment.match(/added after the first judgment/g).length, 1);

  let previous = first;
  for (const attempt of ["first", "second"]) {
    const reworded = await perform(t, { previous, body: BODY.replace("- [375] [look] The billing page shows the plan table.", "- [375] [look] The billing page shows a dialog.") });
    previous = reworded.judgment;
    assert.deepEqual(previous.decision.reasons, ["basis-changed"], attempt);
    assert.equal(previous.heldBasis, first.heldBasis, attempt);
    assert.match(reworded.comment, /Removed: "\/billing at 375px: \\\[look\\\] The billing page shows the plan table\."/, attempt);
    assert.match(reworded.comment, /Added: "\/billing at 375px: \\\[look\\\] The billing page shows a dialog\."/, attempt);
    assert.deepEqual(JSON.parse(readFileSync(join(reworded.out, "basis-changed.json"), "utf8")),
      { pr: 7, head: HEAD, runId: 500, heldBasis: first.heldBasis, basis: previous.basis.digest });
  }
  assert.equal((await perform(t, { previous })).outcome, "pass");
  const limited = await perform(t, { previous: first, body: without('- [375] The panel contains "K-7".') }, model(() => held(1, 2)).run);
  assert.deepEqual(limited.judgment.decision.reasons, ["basis-changed"]);
});

test("a scene that takes other steps after a stop needs confirmation even when the items stay", async t => {
  const steps = [{ click: { role: "button", name: "Cancel" } }];
  const { judgment, comment } = await perform(t, {
    previous: await stopped(t), definition: { ...DEFINITION, steps },
    amend: report => { report.results[1].scene.head.steps = ['click button "Cancel"']; },
  });
  assert.deepEqual(judgment.decision.reasons, ["basis-changed"]);
  assert.match(comment, /The steps or settings of `scene:remove` changed/);
});

test("an earlier stop that cannot be read is reported instead of forgotten, and an earlier pass under the old rules is no stop", async t => {
  for (const [previous, unread] of [["{", true], [{ schemaVersion: 1, heldBasis: "f".repeat(64) }, true], [{ held: { checks: [], scenes: {} }, heldBasis: "f".repeat(64) }, true], [{ schemaVersion: 1, heldBasis: null }, false]]) {
    const { outcome, comment } = await perform(t, { previous });
    assert.equal(outcome, "pass");
    assert.equal(/earlier judgment of this pull request could not be read/.test(comment), unread, JSON.stringify(previous));
  }
  const behind = await perform(t, { previous: { schemaVersion: 1, heldBasis: "f".repeat(64) }, older: { schemaVersion: 2, heldBasis: null } });
  assert.match(behind.comment, /earlier judgment of this pull request could not be read/);
});

test("Screen checks edited during the judgment cannot publish its result, while another part of the description can change", async t => {
  const edited = await perform(t, { nextBody: without('- [375] The panel contains "K-7".') });
  assert.equal(edited.outcome, "stop");
  assert.match(edited.judgment.failure, /changed during judgment/);
  assert.equal((await perform(t, { nextBody: BODY.replace("## Summary\n", "## Summary\n\nMore words.\n") })).outcome, "pass");
});

test("items without a usable picture of exactly their screen fail before any model call", async t => {
  const cases = [
    ["an unknown screen", { body: BODY.replace("### /billing", "### /billings") }, /no picture of \/billings at 375px/],
    ["a width that was not captured", { body: BODY.replace("- [375] [look] The billing", "- [look] The billing") }, /no picture of \/billing at 1280px/],
    ["a same screen the capture kept no picture of", { body: BODY.replace("### /billing", "### /") }, /kept no picture of \/ at 375px/],
    ["an unstable screen", { body: BODY.replace("### /billing", "### /privacy") }, /capture of \/privacy at 375px is not usable/],
    ["the picture of another screen", { amend: report => { report.results[0].pictures.head = "images/scene-remove.375.head.png"; } }, /kept no picture of \/billing/],
    ["a picture recorded under another name", { amend: report => { report.results[0].name = "billing.1280"; } }, /kept no picture of \/billing/],
    ["other steps than the scene has", { definition: { route: "/billing", steps: [] } }, /capture state of scene:remove/],
    ["a malformed section", { body: BODY.replace("### /billing", "### scene:remove-*") }, /exact address or scene/],
  ];
  for (const [name, options, expected] of cases) {
    const { outcome, judgment } = await perform(t, options, () => assert.fail("no model call"));
    assert.equal(outcome, "stop", name);
    assert.match(judgment.failure, expected, name);
  }
});

test("a named screen that did not change is judged on its after picture alone", async t => {
  const { run, screenCalls } = model(allHeld);
  const { outcome } = await perform(t, { amend: report => { report.results[0].result = "same"; delete report.results[0].pictures.base; delete report.results[0].pictures.diff; } }, run);
  assert.equal(outcome, "pass");
  assert.deepEqual(screenCalls().map(call => call.pictures), Array.from({ length: 4 }, () => ["head.png"]));
});

test("changed capture tools are flagged and a linked bug record written here is read at the head", async t => {
  const files = [{ filename: BUG, status: "added" }, { filename: "scripts/verify/scenes.mjs", status: "modified" }];
  const { comment, requests } = await perform(t, { files, bugAtHead: "- Expected: The panel names the item before it is removed.\n" });
  assert.ok(requests.includes(`/contents/${BUG}?ref=${HEAD}`));
  assert.ok(!requests.includes(`/contents/${BUG}?ref=${BASE}`));
  assert.match(comment, /changes the capture tools/);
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

test("a capture that compared no screens is a judge failure", async t => {
  const { exitCode, comment } = await perform(t, { amend: report => { report.results = []; report.errors = [{ side: "head", reason: "Launch failed at build" }]; } }, () => assert.fail("no model call"));
  assert.equal(exitCode, 1);
  assert.match(comment, /the capture compared no screens \(head: Launch failed at build\)/);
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
  const formats = /^\$\{\{ inputs\.operation == 'controlled-rerun' && format\('([^']+)', inputs\.pr, inputs\.head\) \|\| format\('([^']+)', inputs\.pr, inputs\.head\) \}\}$/.exec(template);
  assert.ok(formats, "the workflow must distinguish control runs from judgment runs");
  const title = format => format.replace("{0}", "7").replace("{1}", HEAD);
  assert.equal(title(formats[2]), runName(7, HEAD));
  assert.equal(title(formats[1]), "screen capture rerun #7 " + HEAD);
});
