import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { compareCaptures, isLocalUrl, MARKER, pageRoutes, routeOf, sameImage, shotName, skipComment, writeReport } from "./screens.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const samples = { slug: "demo", key: "K-4" };

const picture = (width, height, rgba) => {
  const image = new PNG({ width, height });
  for (let pixel = 0; pixel < width * height; pixel += 1) image.data.set(rgba, pixel * 4);
  return PNG.sync.write(image);
};

const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];

function side(dir, shots, scenes = []) {
  mkdirSync(join(dir, "1"), { recursive: true });
  mkdirSync(join(dir, "2"), { recursive: true });
  const manifest = [];
  for (const { name, route, width = 375, pictures = [], errors = [] } of shots) {
    const files = pictures.map((content, index) => {
      const file = `${index + 1}/${name}.png`;
      writeFileSync(join(dir, file), content);
      return file;
    });
    manifest.push({ name, route, width, files, errors, stable: errors.length === 0 && files.length === 2 && pictures[0].equals(pictures[1]) });
  }
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ routes: [], scenes, skipped: [], repeat: 2, shots: manifest }));
}

test("page files map to routes with the demo samples, and only (app) pages are signed in", () => {
  assert.deepEqual(routeOf("(app)/p/[slug]/items/[key]/page.tsx", samples), { route: "/p/demo/items/K-4", signedIn: true });
  assert.deepEqual(routeOf("(app)/projects/page.tsx", samples), { route: "/projects", signedIn: true });
  assert.deepEqual(routeOf("docs/security/page.tsx", samples), { route: "/docs/security", signedIn: false });
  assert.deepEqual(routeOf("page.tsx", samples), { route: "/", signedIn: false });
  assert.deepEqual(routeOf("@modal/login/page.tsx", samples), { route: "/login", signedIn: false });
  assert.deepEqual(routeOf("shop/[...slug]/page.tsx", samples), { route: "/shop/demo", signedIn: false });
});

test("API routes and private folders are not screens, and a dynamic segment without a sample is named", () => {
  assert.equal(routeOf("api/github/page.tsx", samples), null);
  assert.equal(routeOf("(app)/_fonts/page.tsx", samples), null);
  assert.deepEqual(routeOf("(app)/p/[slug]/runs/[runId]/page.tsx", samples), { missing: ["runId"] });
});

test("the default run sample resolves a signed-in workflow detail page when the page exists", t => {
  const app = mkdtempSync(join(tmpdir(), "screens-route-sample-"));
  t.after(() => rmSync(app, { recursive: true, force: true }));
  const detail = join(app, "(app)", "workflows", "announcements", "[runId]");
  mkdirSync(detail, { recursive: true });
  writeFileSync(join(detail, "page.tsx"), "");
  const { routes, skipped } = pageRoutes(app);
  assert.deepEqual(skipped, []);
  assert.deepEqual(routes, [{ route: "/workflows/announcements/demo-release-announcement", signedIn: true }]);
});

test("every page under src/app has a route with the demo samples", () => {
  const { routes, skipped } = pageRoutes(join(repository, "src", "app"));
  assert.deepEqual(skipped, []);
  const byRoute = new Map(routes.map(entry => [entry.route, entry.signedIn]));
  assert.equal(byRoute.get("/p/demo/items/K-4"), true);
  assert.equal(byRoute.get("/p/demo/backlog"), true);
  assert.equal(byRoute.get("/login"), false);
  assert.equal(byRoute.get("/"), false);
  assert.ok(routes.every(entry => !entry.route.startsWith("/api")));
  assert.equal(shotName("/", 375), "home.375");
  assert.equal(shotName("/p/demo/items/K-4", 1280), "p_demo_items_K-4.1280");
});

test("the browser may reach only loopback, data and blob addresses", () => {
  for (const url of ["http://127.0.0.1:3000/p/demo", "http://localhost:4000/_next/x.js", "http://[::1]:5000/", "data:image/png;base64,AAAA", "blob:http://127.0.0.1:3000/abc"]) {
    assert.equal(isLocalUrl(url), true, url);
  }
  for (const url of ["https://github.com/demo-owner.png?size=160", "https://fonts.googleapis.com/css", "http://127.0.0.2/", "http://localhost.example.com/"]) {
    assert.equal(isLocalUrl(url), false, url);
  }
});

test("captures are sorted into same, changed, resized, new, removed, unstable and failed", async t => {
  const root = mkdtempSync(join(tmpdir(), "screens-compare-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const white = picture(4, 4, WHITE);
  const dotted = PNG.sync.read(white);
  dotted.data.set(BLACK, 0);
  const changed = PNG.sync.write(dotted);
  side(join(root, "base"), [
    { name: "same.375", route: "/same", pictures: [white, white] },
    { name: "changed.375", route: "/changed", pictures: [white, white] },
    { name: "taller.375", route: "/taller", pictures: [white, white] },
    { name: "gone.375", route: "/gone", pictures: [white, white] },
    { name: "flaky.375", route: "/flaky", pictures: [white, changed] },
    { name: "broken.375", route: "/broken", pictures: [white, white] },
  ]);
  side(join(root, "head"), [
    { name: "same.375", route: "/same", pictures: [white, white] },
    { name: "changed.375", route: "/changed", pictures: [changed, changed] },
    { name: "taller.375", route: "/taller", pictures: [picture(4, 6, WHITE), picture(4, 6, WHITE)] },
    { name: "new.375", route: "/new", pictures: [white, white] },
    { name: "flaky.375", route: "/flaky", pictures: [white, white] },
    { name: "broken.375", route: "/broken", errors: ["page.goto: Timeout 60000ms exceeded."] },
  ]);

  const { results, errors } = await compareCaptures(join(root, "base"), join(root, "head"));

  assert.deepEqual(errors, []);
  const byName = Object.fromEntries(results.map(entry => [entry.name, entry]));
  assert.equal(byName["same.375"].result, "same");
  assert.equal(byName["changed.375"].result, "changed");
  assert.equal(byName["changed.375"].pixels, 1);
  assert.equal(byName["taller.375"].result, "changed");
  assert.deepEqual(byName["taller.375"].sizes, ["4x4", "4x6"]);
  assert.equal(byName["taller.375"].pixels, 8);
  assert.equal(byName["new.375"].result, "added");
  assert.equal(byName["gone.375"].result, "removed");
  assert.deepEqual([byName["flaky.375"].result, byName["flaky.375"].side], ["unstable", "base"]);
  assert.deepEqual([byName["broken.375"].result, byName["broken.375"].side, byName["broken.375"].reason], ["failed", "head", "page.goto: Timeout 60000ms exceeded."]);
});

for (const present of ["base", "head"]) {
  test(`screens only in the ${present} must have reliable captures before counting as added or removed`, async t => {
    const root = mkdtempSync(join(tmpdir(), "screens-one-side-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const baseDir = join(root, "base");
    const headDir = join(root, "head");
    const out = join(root, "out");
    const first = picture(2, 2, WHITE);
    const second = picture(2, 2, BLACK);
    const shots = [
      { name: "empty.375", route: "/empty" },
      { name: "partial.375", route: "/partial", pictures: [first], errors: ["wait timed out"] },
      { name: "flaky.375", route: "/flaky", pictures: [first, second] },
    ];
    side(baseDir, present === "base" ? shots : []);
    side(headDir, present === "head" ? shots : []);

    const comparison = await compareCaptures(baseDir, headDir);
    writeReport({ out, baseDir, headDir, comparison, meta: { runId: "42", artifact: "screens" } });
    const { results } = JSON.parse(readFileSync(join(out, "report.json"), "utf8"));
    assert.deepEqual(results.map(({ route, result, side: source, reason }) => [route, result, source, reason]), [
      ["/empty", "failed", present, "no picture was taken"],
      ["/flaky", "unstable", present, undefined],
      ["/partial", "failed", present, "wait timed out"],
    ]);
    const { pictures } = results.find(entry => entry.route === "/flaky");
    assert.deepEqual(readFileSync(join(out, pictures[present])), first);
    assert.deepEqual(readFileSync(join(out, pictures.repeat)), second);
    assert.equal(pictures[present === "base" ? "head" : "base"], undefined);
    assert.ok(readFileSync(join(out, "comment.md"), "utf8").includes(`unstable: two captures of the ${present} differ`));
  });
}

test("a scene's result carries the address and steps of each side that has the scene, and a page's result carries none", async t => {
  const root = mkdtempSync(join(tmpdir(), "screens-scenes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const white = picture(4, 4, WHITE);
  const black = picture(4, 4, BLACK);
  const open = 'click button "Remove K-7"';
  side(join(root, "base"), [
    { name: "page.375", route: "/page", pictures: [white, white] },
    { name: "scene-remove.375", route: "scene:remove", pictures: [white, white] },
    { name: "scene-gone.375", route: "scene:gone", pictures: [white, white] },
  ], [
    { name: "remove", signedIn: true, route: "/p/demo/backlog", steps: [open] },
    { name: "gone", signedIn: true, route: "/settings", steps: [] },
  ]);
  side(join(root, "head"), [
    { name: "page.375", route: "/page", pictures: [black, black] },
    { name: "scene-remove.375", route: "scene:remove", pictures: [black, black] },
    { name: "scene-fresh.375", route: "scene:fresh", pictures: [white, white] },
  ], [
    { name: "remove", signedIn: true, route: "/p/demo/backlog", steps: [open, 'click button "Cancel"'] },
    { name: "fresh", signedIn: false, route: "/pricing", steps: [] },
  ]);

  const { results } = await compareCaptures(join(root, "base"), join(root, "head"));
  const byName = Object.fromEntries(results.map(entry => [entry.name, entry]));

  assert.deepEqual(byName["scene-remove.375"].scene, {
    base: { route: "/p/demo/backlog", steps: [open] },
    head: { route: "/p/demo/backlog", steps: [open, 'click button "Cancel"'] },
  });
  assert.deepEqual(byName["scene-gone.375"].scene, { base: { route: "/settings", steps: [] } });
  assert.deepEqual(byName["scene-fresh.375"].scene, { head: { route: "/pricing", steps: [] } });
  assert.equal("scene" in byName["page.375"], false);
});

test("two captures are the same picture when no pixel differs beyond the threshold, even if their bytes differ", async () => {
  const white = picture(2, 2, WHITE);
  const nearlyWhite = PNG.sync.read(white);
  nearlyWhite.data.set([254, 255, 255, 255], 0);

  assert.equal(await sameImage(white, PNG.sync.write(nearlyWhite)), true);
  assert.equal(await sameImage(white, picture(2, 2, BLACK)), false);
  assert.equal(await sameImage(white, picture(2, 3, WHITE)), false);
});

test("a picture whose color changes from one design color to another is never the same picture", async () => {
  const css = readFileSync(join(repository, "src/app/globals.css"), "utf8");
  const colors = [...new Set([...css.matchAll(/#([0-9a-f]{6})\b/gi)].map(match => match[1].toLowerCase()))];
  const rgba = hex => [0, 2, 4].map(start => Number.parseInt(hex.slice(start, start + 2), 16)).concat(255);
  assert.ok(colors.length > 10);
  const missed = [];
  for (const [index, first] of colors.entries()) {
    for (const second of colors.slice(index + 1)) {
      if (await sameImage(picture(4, 4, rgba(first)), picture(4, 4, rgba(second)))) missed.push(`#${first} and #${second}`);
    }
  }
  assert.deepEqual(missed, []);
});

test("a one-step rounding difference in every channel, as one screen showed between two runs, is the same picture", async () => {
  assert.equal(await sameImage(picture(4, 4, [237, 235, 233, 255]), picture(4, 4, [238, 236, 234, 255])), true);
  assert.equal(await sameImage(picture(4, 4, [233, 231, 228, 255]), picture(4, 4, [232, 230, 227, 255])), true);
});

test("a side without captures is reported instead of compared", async t => {
  const root = mkdtempSync(join(tmpdir(), "screens-missing-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  side(join(root, "head"), [{ name: "same.375", route: "/same", pictures: [picture(2, 2, WHITE), picture(2, 2, WHITE)] }]);
  mkdirSync(join(root, "base"));
  writeFileSync(join(root, "base", "manifest.json"), JSON.stringify({ error: "No launched app" }));

  const comparison = await compareCaptures(join(root, "base"), join(root, "head"));

  assert.deepEqual(comparison.results, []);
  assert.deepEqual(comparison.errors, [{ side: "base", reason: "No launched app" }]);
});

function notCapturedSide(dir, files) {
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
}

test("a side that was not captured gets the reason its install and launch records give", async t => {
  const root = mkdtempSync(join(tmpdir(), "screens-not-captured-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const header = "\n> stagekeeper@0.1.0 app:verify\n> node --import tsx scripts/verify/stagekeeper.ts launch\n\n";
  const failed = `${header}Launch failed at demo data: Invalid \`tx.backlogItem.create()\` invocation in\n/repo/scripts/verify/seed.ts:15:45\n\nUnknown argument \`bogus\`.\n`;
  const missingPackage = `${header}Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'tsx'\n\nNode.js v22.21.1\n`;
  const cases = [
    {
      files: { "install-outcome": "failure\n", "launch-exit": "1\n", "launch.log": missingPackage },
      expected: { side: "base", reason: "installing the base failed", output: missingPackage.trim() },
    },
    {
      files: { "install-outcome": "success\n", "launch-exit": "1\n", "launch.log": failed },
      expected: { side: "base", reason: "Launch failed at demo data: Invalid `tx.backlogItem.create()` invocation in", output: failed.trim() },
    },
    {
      files: { "install-outcome": "success\n", "launch-exit": "124\n", "launch.log": header },
      expected: { side: "base", reason: "the app did not start within the time limit", output: header.trim() },
    },
    {
      files: { "install-outcome": "success\n", "launch-exit": "0\n", "launch.log": `${header}Stagekeeper is running at http://127.0.0.1:41397 (run abc).\n` },
      expected: { side: "base", reason: "the app started, but capturing stopped before it finished" },
    },
    {
      files: { "install-outcome": "success\n", "launch.log": header },
      expected: { side: "base", reason: "the capture step stopped while the app was starting", output: header.trim() },
    },
    {
      files: {},
      expected: { side: "base", reason: "the app did not start or was not captured" },
    },
  ];
  side(join(root, "head"), [{ name: "same.375", route: "/same", pictures: [picture(2, 2, WHITE), picture(2, 2, WHITE)] }]);

  for (const [index, { files, expected }] of cases.entries()) {
    const base = join(root, `base-${index}`);
    notCapturedSide(base, files);

    const comparison = await compareCaptures(base, join(root, "head"));

    assert.deepEqual(comparison.errors, [expected], JSON.stringify(files));
  }
});

test("only the last 6000 characters of a long launch output are kept", async t => {
  const root = mkdtempSync(join(tmpdir(), "screens-long-launch-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cause = "Launch failed at build: Command failed: node scripts/build.mjs\n--- last log lines ---\nType error: Property 'title' does not exist";
  notCapturedSide(join(root, "base"), { "install-outcome": "success\n", "launch-exit": "1\n", "launch.log": `${"x".repeat(8000)}\n${cause}\n` });
  side(join(root, "head"), [{ name: "same.375", route: "/same", pictures: [picture(2, 2, WHITE), picture(2, 2, WHITE)] }]);

  const [error] = (await compareCaptures(join(root, "base"), join(root, "head"))).errors;

  assert.equal(error.output?.length, 6000);
  assert.ok(error.output?.endsWith(cause));
});

test("the comment shows the launch output of a side that did not start in a block whose fence outlasts the output", t => {
  const root = mkdtempSync(join(tmpdir(), "screens-launch-comment-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = "Launch failed at app: The app exited before it was ready\n--- last log lines ---\n~~~~ | ``` <b>not html</b>";
  const comparison = { results: [], errors: [{ side: "head", reason: "Launch failed at app: The app exited before it was ready", output }], skipped: [] };

  writeReport({ out: root, baseDir: root, headDir: root, comparison, meta: { baseSha: "a".repeat(40), headSha: "b".repeat(40), runId: "1", runUrl: "https://example.com/run", artifact: "screen-capture-b" } });

  const comment = readFileSync(join(root, "comment.md"), "utf8");
  assert.ok(comment.includes([
    "- The head could not be captured: Launch failed at app: The app exited before it was ready",
    "",
    "<details><summary>Launch output of the head</summary>",
    "",
    "~~~~~text",
    output,
    "~~~~~",
    "",
    "</details>",
    "",
  ].join("\n")), comment);
});

test("the report keeps pictures of the listed screens only, and the comment lists them", async t => {
  const root = mkdtempSync(join(tmpdir(), "screens-report-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const white = picture(3, 3, WHITE);
  side(join(root, "base"), [
    { name: "same.1280", route: "/same", width: 1280, pictures: [white, white] },
    { name: "p_demo_backlog.375", route: "/p/demo/backlog", pictures: [white, white] },
    { name: "broken.375", route: "/broken", pictures: [white, white] },
  ]);
  side(join(root, "head"), [
    { name: "same.1280", route: "/same", width: 1280, pictures: [white, white] },
    { name: "p_demo_backlog.375", route: "/p/demo/backlog", pictures: [picture(3, 3, BLACK), picture(3, 3, BLACK)] },
    { name: "broken.375", route: "/broken", errors: ["net::ERR | failed\nsecond line"] },
  ]);
  const out = join(root, "out");
  const meta = { baseSha: "1111111aaaa", headSha: "2222222bbbb", runId: "42", runUrl: "https://example.test/run/42", artifact: "screen-capture-2222222bbbb" };

  writeReport({ out, baseDir: join(root, "base"), headDir: join(root, "head"), comparison: await compareCaptures(join(root, "base"), join(root, "head")), meta });

  for (const file of ["p_demo_backlog.375.base.png", "p_demo_backlog.375.head.png", "p_demo_backlog.375.diff.png", "broken.375.base.png"]) {
    assert.ok(existsSync(join(out, "images", file)), file);
  }
  assert.equal(existsSync(join(out, "images", "same.1280.base.png")), false);
  const comment = readFileSync(join(out, "comment.md"), "utf8");
  assert.equal(comment.split("\n")[0], MARKER);
  assert.match(comment, /^Base `1111111` · head `2222222` · widths 375 and 1280 px · \[run\]\(https:\/\/example\.test\/run\/42\)$/m);
  assert.match(comment, /^\| `\/p\/demo\/backlog` \| 375 \| changed, 9 px \|$/m);
  assert.match(comment, /^\| `\/broken` \| 375 \| not captured in the head: net::ERR \\\| failed second line \|$/m);
  assert.match(comment, /^1 other captures are the same in both\.$/m);
  assert.match(comment, /^Download the pictures: `gh run download 42 --name screen-capture-2222222bbbb --dir <folder>`$/m);
  const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8"));
  assert.deepEqual(report.results.map(entry => [entry.name, entry.result]), [["broken.375", "failed"], ["p_demo_backlog.375", "changed"], ["same.1280", "same"]]);
});

test("the report keeps the text saved beside each picture it keeps", async t => {
  const root = mkdtempSync(join(tmpdir(), "screens-text-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [white, black] = [picture(3, 3, WHITE), picture(3, 3, BLACK)];
  const [base, head, out] = ["base", "head", "out"].map(name => join(root, name));
  side(base, [{ name: "terms.375", route: "/terms", pictures: [white, white] }, { name: "same.375", route: "/same", pictures: [white, white] }]);
  side(head, [{ name: "terms.375", route: "/terms", pictures: [black, black] }, { name: "same.375", route: "/same", pictures: [white, white] }]);
  for (const [dir, text] of [[base, "Before"], [head, "After"]]) for (const name of ["terms", "same"]) writeFileSync(join(dir, "1", `${name}.375.json`), JSON.stringify({ text }));

  writeReport({ out, baseDir: base, headDir: head, comparison: await compareCaptures(base, head), meta: {} });

  assert.deepEqual(["base", "head"].map(name => JSON.parse(readFileSync(join(out, "images", `terms.375.${name}.json`), "utf8")).text), ["Before", "After"]);
  assert.equal(existsSync(join(out, "images", "same.375.head.json")), false);
});

test("a commit without screen files gets a note that keeps the comment marker", () => {
  assert.equal(skipComment("abcdef1234"), `${MARKER}\n### Screen capture\n\nHead \`abcdef1\` changes no screen files, so no screens were captured.\n`);
});

test("the clock preload freezes Date and refuses fetches outside loopback", () => {
  const script = [
    "const http = require('node:http');",
    "const server = http.createServer((request, response) => response.end('local')).listen(0, '127.0.0.1', async () => {",
    "  const local = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();",
    "  const outside = await fetch('https://example.com/').then(() => 'reached', error => String(error.cause?.message));",
    "  console.log(JSON.stringify({ now: Date.now(), made: new Date().toISOString(), given: new Date(0).getTime(), text: Date(), date: new Date() instanceof Date, local, outside }));",
    "  server.close();",
    "});",
  ].join("\n");
  const result = spawnSync(process.execPath, ["--require", fileURLToPath(new URL("./fixed-clock.cjs", import.meta.url)), "-e", script], {
    env: { ...process.env, NODE_OPTIONS: "", SCREENS_CLOCK_AT: "2030-01-15T09:00:00.000Z", SCREENS_OFFLINE: "1" },
    encoding: "utf8",
    timeout: 30_000,
  });

  assert.equal(result.status, 0, result.stderr);
  const seen = JSON.parse(result.stdout);
  assert.deepEqual({ ...seen, text: seen.text.slice(0, 15) }, {
    now: Date.parse("2030-01-15T09:00:00.000Z"),
    made: "2030-01-15T09:00:00.000Z",
    given: 0,
    text: "Tue Jan 15 2030",
    date: true,
    local: "local",
    outside: "offline: example.com",
  });
});

test("targets and skip run before the image and browser packages are installed", () => {
  const dir = mkdtempSync(join(tmpdir(), "screens-uninstalled-"));
  try {
    const block = join(dir, "block.mjs");
    writeFileSync(block, [
      "import { registerHooks } from 'node:module';",
      "const missing = new Set(['pixelmatch', 'pngjs', 'playwright-core', 'pg']);",
      "registerHooks({ resolve(specifier, context, next) { if (missing.has(specifier)) throw new Error(`Cannot find package '${specifier}'`); return next(specifier, context); } });",
    ].join("\n"));
    const files = join(dir, "files.txt");
    writeFileSync(files, "src/fsd/pages/home/ui/home-page.tsx\nscripts/build.mjs\n");
    const run = args => spawnSync(process.execPath, ["--import", pathToFileURL(block).href, fileURLToPath(new URL("./screens.mjs", import.meta.url)), ...args], { encoding: "utf8", timeout: 30_000 });

    const targets = run(["targets", "--files", files]);
    const skip = run(["skip", "--out", join(dir, "out"), "--head-sha", "abcdef1234"]);

    assert.equal(targets.status, 0, targets.stderr);
    assert.equal(targets.stdout, "1\n");
    assert.equal(skip.status, 0, skip.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "out", "report.json"), "utf8")), { skipped: true, headSha: "abcdef1234" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
