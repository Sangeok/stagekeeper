import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { preflight } from "./preflight.mjs";

const CHECKER = ".github/actions/test-weakening";
const SOURCE = fileURLToPath(new URL(`../../${CHECKER}/`, import.meta.url));
const MODULES = path.dirname(path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")));
const REPO = "Sangeok/stagekeeper";
const BRANCH = "harness/preflight";
const SCREEN = "tests/screens/devices-free.json";
const TEST = "scripts/verify/screens.test.mjs";
const TITLE = "Tighten screenshot preflight";
const PR_URL = "https://github.com/Sangeok/stagekeeper/pull/728";
const ORIGINAL_TEST = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\ntest('keeps both sources', () => { assert.equal(a(), 1); assert.equal(b(), 2); });\n";
const FIXED = `## Summary\nImprove screenshot test reporting.\n\n## Screens\nNo screen change: This renames the capture scene without changing the app.\n\n## Test changes\n- \`${TEST}\`: The deleted duplicate now runs in the capture fixture.\n`;

function fixture(t, { changeTest = text => text.replace(" assert.equal(b(), 2);", ""), sameScreenChange = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "pr-preflight-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, "repo");
  const body = path.join(root, "body.md");
  mkdirSync(repo);
  const local = (file, args) => execFileSync(file, args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const git = (...args) => local("git", args).trim();
  const commit = message => {
    git("add", ".");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  const write = (file, value) => {
    const target = path.join(repo, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, value);
  };
  git("init", "-q", "--initial-branch=dev");
  git("config", "user.name", "Preflight fixture");
  git("config", "user.email", "preflight@example.test");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", path.join(root, "no-hooks"));
  write("package.json", "{}");
  write(".gitignore", "node_modules/\n");
  symlinkSync(MODULES, path.join(repo, "node_modules"), "junction");
  write(TEST, ORIGINAL_TEST);
  write(SCREEN, '{"route":"/devices"}\n');
  write("docs/proposals/active/devices.md", "## Background\n\nBackground text.\n\n## Goal\n\nThe free plan shows one device.\n\n## Verification Plan\n\nOpen the page.\n");
  for (const file of readdirSync(SOURCE).filter(file => /\.mjs$/.test(file) && !file.endsWith(".test.mjs"))) {
    mkdirSync(path.join(repo, CHECKER), { recursive: true });
    copyFileSync(path.join(SOURCE, file), path.join(repo, CHECKER, file));
  }
  const oldBase = commit("test and scene");
  git("switch", "-qc", BRANCH);
  renameSync(path.join(repo, SCREEN), path.join(repo, "devices-doc.json"));
  write(TEST, changeTest(ORIGINAL_TEST));
  write(`${CHECKER}/changes.mjs`, "throw new Error('Do not run the checker from the PR');\n");
  const head = commit("remove an assertion and rename scene");
  git("switch", "-q", "dev");
  write("dev-only.txt", "already on dev\n");
  if (sameScreenChange) renameSync(path.join(repo, SCREEN), path.join(repo, "devices-doc.json"));
  const base = commit("advance the base");
  git("switch", "-q", "--detach", oldBase);

  const repoInfo = { full_name: REPO };
  const state = {
    base, head, pull: { number: 728, state: "open", title: TITLE, body: "Older body", changed_files: 2,
      base: { sha: base, ref: "dev", repo: repoInfo }, head: { sha: head, ref: BRANCH, repo: repoInfo } },
    files: [{ filename: "devices-doc.json", previous_filename: SCREEN, status: "renamed" }, { filename: TEST, status: "modified" }],
  };
  const published = [], lines = [];
  function run(file, args, stdin) {
    if (file === "gh") {
      if (args[0] === "pr") {
        published.push({ args, stdin });
        state.pull = { ...state.pull, body: stdin };
        state.afterPublish?.();
        return PR_URL;
      }
      const endpoint = args.at(-1);
      if (endpoint === `repos/${REPO}/pulls/728`) return JSON.stringify(state.pull);
      if (endpoint.startsWith(`repos/${REPO}/pulls/728/files?`)) {
        const page = Number(new URLSearchParams(endpoint.split("?")[1]).get("page"));
        return JSON.stringify(state.files.slice((page - 1) * 100, page * 100));
      }
      const branch = endpoint.replace(`repos/${REPO}/git/ref/heads/`, "");
      assert.ok(branch === "dev" || branch === BRANCH, endpoint);
      return JSON.stringify({ ref: `refs/heads/${branch}`, object: { type: "commit", sha: branch === "dev" ? state.base : state.head } });
    }
    const output = local(file, args);
    if (file === process.execPath) state.afterCheck?.();
    return output;
  }
  const invoke = (text, args) => {
    writeFileSync(body, text);
    return preflight([...args, "--body-file", body], { cwd: repo, run, print: line => lines.push(line) });
  };
  const create = ["create", "--head", BRANCH, "--title", TITLE];
  const edit = ["edit", "--pr", "728"];
  return { base, body, create, edit, head, invoke, lines, published, state };
}

test("a renamed test still needs a reason; non-English prose and an unhosted renamed-scene image also prevent publication", t => {
  const f = fixture(t, { changeTest: text => text.replace("keeps both sources", "checks both sources") });
  const bad = "## Summary\n잘못된 본문\n\n## Screens\n![after](./after.png)\n\n## Test changes\nNone\n";
  assert.equal(f.invoke(bad, [...f.create, "--publish"]), 1);
  const output = f.lines.join("\n");
  assert.match(output, /language: failure.*body line 2/);
  assert.match(output, /screens: failure/);
  assert.ok(output.includes(SCREEN));
  assert.match(output, /test-changes \(static only\): failure/);
  assert.ok(output.includes(TEST));
  assert.match(output, /keeps both sources.*\*\*missing\*\*/);
  assert.deepEqual(f.published, []);
  assert.equal(f.invoke(FIXED, f.create), 0);
});

test("screen checks may name a screen of the merge result or a removed one, and an unknown name stops publication", t => {
  const f = fixture(t);
  const body = screen => FIXED.replace(/No screen change:.*\n/, "").replace("## Test changes", `## Screen checks\n### ${screen}\n- [look] The list is empty.\n\n## Test changes`);
  assert.equal(f.invoke(body("scene:devices-free"), f.create), 0);
  assert.equal(f.invoke(body("scene:devices-freed"), [...f.create, "--publish"]), 1);
  assert.match(f.lines.join("\n"), /screens: failure — Screen checks: there is no screen scene:devices-freed\./);
  assert.deepEqual(f.published, []);
});

test("a linked proposal's goal and verification plan are printed, a missing one is passed over, and neither stops", t => {
  const f = fixture(t);
  const related = "## Related\n- docs/proposals/active/devices.md\n- docs/proposals/active/gone.md\n\n## Test changes";
  assert.equal(f.invoke(FIXED.replace("## Test changes", related), f.create), 0);
  const output = f.lines.join("\n");
  assert.match(output, /Copy what the screens must show from docs\/proposals\/active\/devices\.md into Screen checks:\n## Goal\n\nThe free plan shows one device\.\n\n## Verification Plan\n\nOpen the page\./);
  assert.doesNotMatch(output, /Background text|gone\.md/);
});

test("create preflights pinned remote commits and sends only the body that passed, even if the source file changes", t => {
  const f = fixture(t);
  assert.equal(f.invoke(FIXED, f.create), 0);
  assert.deepEqual(f.published, []);
  f.state.afterCheck = () => writeFileSync(f.body, "Not the checked body.");
  assert.equal(f.invoke(FIXED, [...f.create, "--publish"]), 0);
  assert.deepEqual(f.published, [{ args: ["pr", "create", "--base", "dev", "--head", BRANCH, `--title=${TITLE}`, "--repo", `github.com/${REPO}`, "--body-file", "-"], stdin: FIXED }]);
  assert.ok(f.lines.some(line => line.includes(`Base ${f.base} · head ${f.head}`)));
});

test("edit uses the current PR title and refuses a stale head or a changed title, publishing only a verified body edit", t => {
  const f = fixture(t);
  const original = f.state.pull;
  const edit = [...f.edit, "--publish"];
  f.state.pull = { ...original, title: "한글 제목" };
  assert.equal(f.invoke(FIXED, edit), 1);
  assert.ok(f.lines.some(line => /language: failure.*title/.test(line)));
  f.state.pull = { ...original, base: { ...original.base, ref: "main" } };
  assert.throws(() => f.invoke(FIXED, edit), /open same-repository pull request into dev/);
  f.state.pull = original;
  f.state.head = f.base;
  assert.throws(() => f.invoke(FIXED, edit), /refs no longer match/);
  f.state.head = f.head;
  f.state.afterCheck = () => { f.state.pull = { ...original, title: "Changed after checking" }; };
  assert.throws(() => f.invoke(FIXED, edit), /changed during preflight/);
  assert.deepEqual(f.published, []);
  f.state.pull = original;
  f.state.afterCheck = undefined;
  assert.equal(f.invoke(FIXED, edit), 0);
  assert.deepEqual(f.published, [{ args: ["pr", "edit", "728", "--repo", `github.com/${REPO}`, "--body-file", "-"], stdin: FIXED }]);
});

test("create still checks a PR's screen changes when dev made the same change independently", t => {
  const f = fixture(t, { sameScreenChange: true });
  const body = FIXED.replace(/No screen change:[^\n]*/, "![after](./before.png)");
  assert.equal(f.invoke(body, [...f.create, "--publish"]), 1);
  assert.ok(f.lines.some(line => line.includes(SCREEN)));
  assert.deepEqual(f.published, []);
});

test("edit uses the full GitHub file list and will not publish with an incomplete list", t => {
  const f = fixture(t, { sameScreenChange: true });
  const body = FIXED.replace(/No screen change:[^\n]*/, "");
  const edit = [...f.edit, "--publish"];
  const rename = f.state.files[0];
  f.state.files = [...Array.from({ length: 100 }, (_, i) => ({ filename: `docs/file-${i}.md` })), rename];
  f.state.pull.changed_files = 101;
  assert.equal(f.invoke(body, edit), 1);
  assert.ok(f.lines.some(line => line.includes(SCREEN)));
  f.state.files.pop();
  assert.throws(() => f.invoke(FIXED, edit), /file list is incomplete/);
  assert.deepEqual(f.published, []);
});

test("an unexpected post-publication body is reported as unconfirmed and not retried", t => {
  const f = fixture(t);
  f.state.afterPublish = () => { f.state.pull.body = "Body changed during publication."; };
  assert.throws(() => f.invoke(FIXED, [...f.edit, "--publish"]), /Publication could not be confirmed/);
  assert.equal(f.published.length, 1);
  assert.ok(!f.lines.includes(PR_URL));
});

test("the wrapper rejects extra GitHub options and protected heads before running commands", () => {
  const run = () => assert.fail("no command should be run");
  assert.throws(() => preflight(["edit", "--pr", "728", "--body-file", "body", "--title", "New title"], { run }), /Unknown option/);
  assert.throws(() => preflight(["create", "--head", "dev", "--title", TITLE, "--body-file", "body"], { run }), /harness\/<topic>/);
});

test("the dev checker runs when the temp directory is reached through a link", t => {
  const f = fixture(t);
  const real = mkdtempSync(path.join(tmpdir(), "pr-preflight-tmp-"));
  const link = `${real}-link`;
  symlinkSync(real, link, "junction");
  const saved = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(link, { force: true });
    rmSync(real, { recursive: true, force: true });
  });
  Object.assign(process.env, { TMPDIR: link, TMP: link, TEMP: link });
  assert.equal(f.invoke(FIXED, f.create), 0);
  assert.match(f.lines.join("\n"), /test-changes \(static only\): success/);
});