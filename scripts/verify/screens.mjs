import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readScreenChecks, screenCheckTargets, ScreenScopeError } from "../../.github/actions/screen-judge/scope.mjs";
import { screenFiles } from "../checks/verify-pr-screens.mjs";
import { DEMO } from "./demo.mjs";
import { pointerFile, readJson, runFiles } from "./run-files.mjs";
import { captureScene, describeScene, readScenes, sceneDatabase, sceneRoute, sceneShotName } from "./scenes.mjs";

export const WIDTHS = Object.freeze([375, 1280]);
export const SAMPLES = Object.freeze({ slug: DEMO.slug, key: DEMO.itemKey, runId: DEMO.announcementRunId });
export const MARKER = "<!-- screen-capture -->";
const USAGE = [
  "usage: node scripts/verify/screens.mjs targets --files <file with one changed path per line>",
  "       node scripts/verify/screens.mjs skip --out <dir> --head-sha <sha>",
  "       node scripts/verify/screens.mjs capture --repository <checkout with a launched app> --out <dir> [--repeat <n>]",
  "       node scripts/verify/screens.mjs compare --base <dir> --head <dir> --out <dir> --base-sha <sha> --head-sha <sha> --run-id <id> --run-url <url> --artifact <name>",
].join("\n");
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const PAGE_FILE = /^page\.(?:tsx|ts|jsx|js)$/;
const GROUP = /^\(.*\)$/;
const DYNAMIC = /^\[{1,2}(?:\.\.\.)?([^\]]+)\]{1,2}$/;

export function routeOf(file, samples = SAMPLES) {
  const folders = file.split(/[\\/]/).slice(0, -1);
  if (folders.some(folder => folder.startsWith("_"))) return null;
  const segments = folders.filter(folder => !GROUP.test(folder) && !folder.startsWith("@"));
  if (segments[0] === "api") return null;
  const names = segments.map(segment => DYNAMIC.exec(segment)?.[1]);
  const missing = names.filter(name => name !== undefined && !samples[name]);
  if (missing.length) return { missing };
  const route = `/${segments.map((segment, index) => (names[index] === undefined ? segment : samples[names[index]])).join("/")}`;
  return { route, signedIn: folders.includes("(app)") };
}

const pageFiles = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return pageFiles(path);
  return PAGE_FILE.test(entry.name) ? [path] : [];
});

const byKey = key => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

export function pageRoutes(appDir, samples = SAMPLES) {
  const routes = [];
  const skipped = [];
  for (const file of pageFiles(appDir)) {
    const path = relative(appDir, file).split(/[\\/]/).join("/");
    const found = routeOf(path, samples);
    if (!found) continue;
    if (found.missing) skipped.push({ file: `src/app/${path}`, missing: found.missing });
    else routes.push(found);
  }
  return { routes: routes.sort(byKey("route")), skipped: skipped.sort(byKey("file")) };
}

export const shotName = (route, width) => `${route === "/" ? "home" : route.slice(1).replace(/[^\w.-]+/g, "_")}.${width}`;

export function isLocalUrl(value) {
  const url = new URL(value);
  return url.protocol === "data:" || url.protocol === "blob:" || LOCAL_HOSTS.has(url.hostname);
}

const digestOf = buffer => createHash("sha256").update(buffer).digest("hex");

function runningApp(repository) {
  const pointer = readJson(pointerFile(realpathSync(repository)));
  const state = pointer?.runId ? readJson(runFiles(pointer.runId).state) : null;
  if (state?.phase !== "ready" || !state.app?.url) throw new Error(`No launched app for ${repository}; run npm run app:verify -- launch there first`);
  return { url: state.app.url, storageState: state.files.storageState, databaseUrl: state.database?.url };
}

const firstLine = problem => String(problem?.message ?? problem).split("\n")[0];

export async function capture({ repository, out, repeat = 2 }) {
  const app = runningApp(repository);
  const storage = readJson(app.storageState) ?? { cookies: [], origins: [] };
  const signedInState = { ...storage, cookies: (storage.cookies ?? []).map(cookie => ({ ...cookie, expires: -1 })) };
  const { routes, skipped } = pageRoutes(join(repository, "src", "app"));
  const { scenes, invalid } = readScenes(repository);
  const fixedAt = Date.parse(process.env.SCREENS_CLOCK_AT ?? "");
  const shots = new Map();
  const shotFor = (name, route, width) => {
    const shot = shots.get(name) ?? { name, route, width, files: [], errors: [] };
    shots.set(name, shot);
    return shot;
  };
  for (const { name, reason } of invalid) {
    for (const width of WIDTHS) shotFor(sceneShotName(name, width), sceneRoute(name), width).errors.push(reason);
  }
  if (scenes.length && !app.databaseUrl) throw new Error(`The launched app for ${repository} records no database address, so its scenes cannot run`);
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch();
  let database = null;
  const newContext = async (signedIn, width) => {
    const context = await browser.newContext({ storageState: signedIn ? signedInState : undefined, viewport: { width, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce", locale: "en-US", timezoneId: "UTC" });
    await context.route("**/*", route => (isLocalUrl(route.request().url()) ? route.continue() : route.abort("blockedbyclient")));
    if (!Number.isNaN(fixedAt)) await context.clock.setFixedTime(fixedAt);
    return context;
  };
  try {
    if (scenes.length) database = await sceneDatabase(app.databaseUrl);
    for (let round = 1; round <= repeat; round += 1) {
      mkdirSync(join(out, String(round)), { recursive: true });
      for (const width of WIDTHS) {
        for (const signedIn of [true, false]) {
          const list = routes.filter(entry => entry.signedIn === signedIn);
          if (list.length) {
            const context = await newContext(signedIn, width);
            const page = await context.newPage();
            for (const { route } of list) {
              const shot = shotFor(shotName(route, width), route, width);
              const file = `${round}/${shot.name}.png`;
              try {
                const response = await page.goto(new URL(route, app.url).href, { waitUntil: "networkidle", timeout: 60_000 });
                shot.status = response?.status() ?? null;
                shot.final = new URL(page.url()).pathname;
                await page.evaluate(async () => { await document.fonts.ready; });
                await page.screenshot({ path: join(out, file), fullPage: true, animations: "disabled" });
                shot.files.push(file);
              } catch (problem) {
                shot.errors.push(firstLine(problem));
              }
            }
            await context.close();
          }
          for (const scene of scenes.filter(entry => entry.signedIn === signedIn)) {
            const shot = shotFor(sceneShotName(scene.name, width), sceneRoute(scene.name), width);
            const file = `${round}/${shot.name}.png`;
            const problem = await captureScene({ newContext: () => newContext(signedIn, width), baseUrl: app.url, scene, path: join(out, file), database });
            if (problem) shot.errors.push(problem);
            else shot.files.push(file);
          }
        }
      }
    }
  } finally {
    await browser.close();
    await database?.close().catch(() => {});
  }
  const list = await Promise.all([...shots.values()].map(async shot => {
    const first = shot.files[0] && readFileSync(join(out, shot.files[0]));
    const stable = shot.errors.length === 0 && shot.files.length === repeat
      && await allSame(first, shot.files.slice(1).map(file => readFileSync(join(out, file))));
    return { ...shot, stable };
  }));
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify({ routes, scenes: scenes.map(describeScene), invalidScenes: invalid, skipped, repeat, shots: list }, null, 2)}\n`);
  return { shots: list.length, unstable: list.filter(shot => !shot.stable).length };
}

function padded(png, width, height) {
  if (png.width === width && png.height === height) return png.data;
  const data = Buffer.alloc(width * height * 4);
  for (let index = 3; index < data.length; index += 4) data[index] = 255;
  for (let row = 0; row < png.height; row += 1) png.data.copy(data, row * width * 4, row * png.width * 4, (row + 1) * png.width * 4);
  return data;
}

let imageTools;
const loadImageTools = () => (imageTools ??= Promise.all([import("pixelmatch"), import("pngjs")])
  .then(([match, png]) => ({ pixelmatch: match.default, PNG: png.PNG })));

const PIXEL_THRESHOLD = 0.01;

export async function diffImages(before, after) {
  const { pixelmatch, PNG } = await loadImageTools();
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const diff = new PNG({ width, height });
  const pixels = pixelmatch(padded(a, width, height), padded(b, width, height), diff.data, width, height, { threshold: PIXEL_THRESHOLD });
  const sizes = a.width === b.width && a.height === b.height ? null : [`${a.width}x${a.height}`, `${b.width}x${b.height}`];
  return { pixels, sizes, diff: PNG.sync.write(diff) };
}

export async function sameImage(a, b) {
  if (digestOf(a) === digestOf(b)) return true;
  const { pixels, sizes } = await diffImages(a, b);
  return pixels === 0 && !sizes;
}

async function allSame(first, others) {
  for (const other of others) if (!(await sameImage(first, other))) return false;
  return true;
}

function failure(shot, side) {
  if (shot.errors?.length) return { side, reason: shot.errors[0] };
  if (!shot.files?.length) return { side, reason: "no picture was taken" };
  return null;
}

const LAUNCH_OUTPUT_LIMIT = 6000;

function readText(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function launchReason({ install, exit, log }, side) {
  if (install && install !== "success") return `installing the ${side} failed`;
  const failedLine = log.split(/\r?\n/).find(line => line.startsWith("Launch failed at "));
  if (failedLine) return failedLine;
  if (exit === "124") return "the app did not start within the time limit";
  if (exit === "0") return "the app started, but capturing stopped before it finished";
  if (exit) return `the app did not start (exit code ${exit})`;
  return log ? "the capture step stopped while the app was starting" : "the app did not start or was not captured";
}

function notCaptured(dir, side) {
  const record = {
    install: readText(join(dir, "install-outcome"))?.trim(),
    exit: readText(join(dir, "launch-exit"))?.trim(),
    log: readText(join(dir, "launch.log"))?.trim() ?? "",
  };
  const reason = launchReason(record, side);
  return record.log && record.exit !== "0" ? { side, reason, output: record.log.slice(-LAUNCH_OUTPUT_LIMIT) } : { side, reason };
}

function sceneSides(base, head, route) {
  const side = manifest => {
    const scene = (manifest?.scenes ?? []).find(entry => sceneRoute(entry.name) === route);
    return scene ? { route: scene.route, steps: scene.steps ?? [] } : null;
  };
  const sides = Object.entries({ base: side(base), head: side(head) }).filter(([, scene]) => scene);
  return sides.length ? { scene: Object.fromEntries(sides) } : {};
}

function oneSidedResult(entry, shot, side) {
  const problem = failure(shot, side);
  if (problem) return { ...entry, result: "failed", ...problem, [side]: shot.files?.[0] };
  if (!shot.stable) return { ...entry, result: "unstable", side, [side]: shot.files[0], repeats: shot.files };
  return { ...entry, result: side === "head" ? "added" : "removed", [side]: shot.files[0] };
}

function captureTargets(eventFile, headSha) {
  const pull = eventFile && readJson(eventFile)?.pull_request;
  if (pull?.head?.sha !== headSha) return [];
  try {
    return screenCheckTargets(readScreenChecks(pull.body));
  } catch (error) {
    if (!(error instanceof ScreenScopeError)) throw error;
    console.warn("Invalid screen checks: keeping the ordinary comparison for the judge.");
    return [];
  }
}

export async function compareCaptures(baseDir, headDir, retainedHeadTargets = []) {
  const base = readJson(join(baseDir, "manifest.json"));
  const head = readJson(join(headDir, "manifest.json"));
  const errors = [];
  if (!base?.shots) errors.push(base?.error ? { side: "base", reason: base.error } : notCaptured(baseDir, "base"));
  if (!head?.shots) errors.push(head?.error ? { side: "head", reason: head.error } : notCaptured(headDir, "head"));
  const skipped = head?.skipped ?? [];
  if (errors.length) return { results: [], errors, skipped };
  const before = new Map(base.shots.map(shot => [shot.name, shot]));
  const results = [];
  for (const shot of head.shots) {
    const old = before.get(shot.name);
    before.delete(shot.name);
    const entry = { name: shot.name, route: shot.route, width: shot.width, ...sceneSides(base, head, shot.route) };
    if (!old) {
      results.push(oneSidedResult(entry, shot, "head"));
      continue;
    }
    const problem = failure(old, "base") ?? failure(shot, "head");
    if (problem) {
      results.push({ ...entry, result: "failed", ...problem, base: old.files?.[0], head: shot.files?.[0] });
      continue;
    }
    if (!old.stable || !shot.stable) {
      const side = old.stable ? "head" : "base";
      results.push({ ...entry, result: "unstable", side, base: old.files[0], head: shot.files[0], repeats: (side === "base" ? old : shot).files });
      continue;
    }
    const a = readFileSync(join(baseDir, old.files[0]));
    const b = readFileSync(join(headDir, shot.files[0]));
    const { pixels, sizes, diff } = digestOf(a) === digestOf(b) ? { pixels: 0 } : await diffImages(a, b);
    if (pixels === 0 && !sizes) results.push({ ...entry, result: "same", ...(retainedHeadTargets.includes(shot.route) ? { head: shot.files[0] } : {}) });
    else results.push({ ...entry, result: "changed", pixels, ...(sizes ? { sizes } : {}), base: old.files[0], head: shot.files[0], diff });
  }
  for (const old of before.values()) {
    const entry = { name: old.name, route: old.route, width: old.width, ...sceneSides(base, null, old.route) };
    results.push(oneSidedResult(entry, old, "base"));
  }
  return { results: results.sort(byKey("name")), errors, skipped };
}

const short = sha => String(sha ?? "").slice(0, 7);
const cell = text => String(text).replace(/\s+/g, " ").replaceAll("|", "\\|").replaceAll("`", "'").slice(0, 200);
const DESCRIBE = {
  changed: entry => `changed, ${entry.pixels} px${entry.sizes ? ` (${entry.sizes[0]} to ${entry.sizes[1]})` : ""}`,
  added: () => "new screen",
  removed: () => "removed screen",
  unstable: entry => `unstable: two captures of the ${entry.side} differ`,
  failed: entry => `not captured in the ${entry.side}: ${cell(entry.reason)}`,
};

export function renderComment({ baseSha, headSha, runId, runUrl, artifact, results, errors, skipped }) {
  const lines = [MARKER, "### Screen capture", "", `Base \`${short(baseSha)}\` · head \`${short(headSha)}\` · widths ${WIDTHS.join(" and ")} px · [run](${runUrl})`, ""];
  for (const error of errors) lines.push(`- The ${error.side} could not be captured: ${cell(error.reason)}`);
  for (const { side, output } of errors.filter(error => error.output)) {
    const fence = "~".repeat(Math.max(4, ...[...output.matchAll(/~+/g)].map(([run]) => run.length + 1)));
    lines.push("", `<details><summary>Launch output of the ${side}</summary>`, "", `${fence}text`, output, fence, "", "</details>", "");
  }
  const listed = results.filter(entry => entry.result !== "same");
  const same = results.length - listed.length;
  if (listed.length) {
    lines.push("| Screen | Width | Result |", "| --- | --- | --- |");
    for (const entry of listed) lines.push(`| \`${entry.route}\` | ${entry.width} | ${DESCRIBE[entry.result](entry)} |`);
    lines.push("", `${same} other captures are the same in both.`);
  } else if (!errors.length) {
    lines.push(`All ${same} captures are the same in both.`);
  }
  for (const entry of skipped) lines.push(`Not captured: \`${entry.file}\` has no sample value for ${entry.missing.map(name => `\`${name}\``).join(", ")}.`);
  if (listed.length || results.some(entry => entry.pictures?.head)) lines.push("", `Download the pictures: \`gh run download ${runId} --name ${artifact} --dir <folder>\``);
  return `${lines.join("\n")}\n`;
}

export const skipComment = headSha => `${MARKER}\n### Screen capture\n\nHead \`${short(headSha)}\` changes no screen files, so no screens were captured.\n`;

export function writeReport({ out, baseDir, headDir, comparison, meta }) {
  const images = join(out, "images");
  mkdirSync(images, { recursive: true });
  const copy = (dir, file, target) => {
    if (!file || !existsSync(join(dir, file))) return undefined;
    copyFileSync(join(dir, file), join(images, target));
    return `images/${target}`;
  };
  const results = comparison.results.map(({ diff, base, head, repeats, ...entry }) => {
    if (entry.result === "same" && !head) return entry;
    const pictures = { base: copy(baseDir, base, `${entry.name}.base.png`), head: copy(headDir, head, `${entry.name}.head.png`) };
    if (diff) {
      writeFileSync(join(images, `${entry.name}.diff.png`), diff);
      pictures.diff = `images/${entry.name}.diff.png`;
    }
    if (repeats?.[1]) pictures.repeat = copy(entry.side === "base" ? baseDir : headDir, repeats[1], `${entry.name}.${entry.side}-2.png`);
    return { ...entry, pictures };
  });
  const report = { ...meta, results, errors: comparison.errors, skipped: comparison.skipped };
  writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(out, "comment.md"), renderComment(report));
  return report;
}

const COMMANDS = {
  targets: { options: { files: { type: "string" } }, required: ["files"], run: ({ files }) => {
    console.log(screenFiles(readFileSync(files, "utf8").split(/\r?\n/).filter(Boolean)).length);
  } },
  skip: { options: { out: { type: "string" }, "head-sha": { type: "string" } }, required: ["out", "head-sha"], run: values => {
    mkdirSync(values.out, { recursive: true });
    writeFileSync(join(values.out, "report.json"), `${JSON.stringify({ skipped: true, headSha: values["head-sha"] })}\n`);
    writeFileSync(join(values.out, "comment.md"), skipComment(values["head-sha"]));
  } },
  capture: { options: { repository: { type: "string" }, out: { type: "string" }, repeat: { type: "string" } }, required: ["repository", "out"], run: async values => {
    mkdirSync(values.out, { recursive: true });
    try {
      console.log(JSON.stringify(await capture({ repository: resolve(values.repository), out: values.out, repeat: Number(values.repeat ?? 2) })));
    } catch (error) {
      writeFileSync(join(values.out, "manifest.json"), `${JSON.stringify({ error: String(error?.message ?? error).split("\n")[0] })}\n`);
      throw error;
    }
  } },
  compare: {
    options: Object.fromEntries(["base", "head", "out", "base-sha", "head-sha", "run-id", "run-url", "artifact"].map(name => [name, { type: "string" }])),
    required: ["base", "head", "out", "base-sha", "head-sha", "run-id", "run-url", "artifact"],
    run: async values => {
      const retainedHeadTargets = captureTargets(process.env.GITHUB_EVENT_PATH, values["head-sha"]);
      const comparison = await compareCaptures(values.base, values.head, retainedHeadTargets);
      const meta = { baseSha: values["base-sha"], headSha: values["head-sha"], runId: values["run-id"], runUrl: values["run-url"], artifact: values.artifact };
      if (retainedHeadTargets.length) meta.retainedHeadTargets = retainedHeadTargets;
      const report = writeReport({ out: values.out, baseDir: values.base, headDir: values.head, comparison, meta });
      console.log(JSON.stringify({ errors: report.errors.length, listed: report.results.filter(entry => entry.result !== "same").length, same: report.results.filter(entry => entry.result === "same").length }));
    },
  },
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [name, ...args] = process.argv.slice(2);
  const command = COMMANDS[name];
  let values;
  try {
    if (!command) throw new Error(`unknown command: ${name ?? "(none)"}`);
    values = parseArgs({ args, options: command.options, strict: true }).values;
    const missing = command.required.filter(option => !values[option]);
    if (missing.length) throw new Error(`missing ${missing.map(option => `--${option}`).join(", ")}`);
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exit(2);
  }
  try {
    await command.run(values);
  } catch (error) {
    console.error(error?.message ?? error);
    process.exit(1);
  }
}
