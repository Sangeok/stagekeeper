import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { chromium } from "playwright-core";

const [appDir, launchFile, outDir] = process.argv.slice(2);
const SAMPLES = { slug: "demo", key: "K-4" };
const CHROME = "/usr/bin/google-chrome";
const mode = process.env.SCREENS_CLOCK_MODE;
const fixed = Date.parse(process.env.SCREENS_CLOCK_AT ?? "");
const origin = Number(process.env.SCREENS_CLOCK_ORIGIN);

const launch = readFileSync(launchFile, "utf8");
const url = launch.match(/Stagekeeper is running at (\S+) \(run/)[1];
const storageState = JSON.parse(readFileSync(launch.match(/Playwright storage state: (\S+)/)[1], "utf8"));
for (const cookie of storageState.cookies) cookie.expires = -1;

const pageFiles = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return pageFiles(path);
  return entry.name === "page.tsx" ? [path] : [];
});

const root = join(appDir, "src/app");
const routes = [];
const skipped = [];
for (const file of pageFiles(root).sort()) {
  const segments = relative(root, file).split(sep).slice(0, -1).filter(segment => !/^\(.*\)$/.test(segment) && !segment.startsWith("@"));
  if (segments[0] === "api") continue;
  const dynamic = segments.filter(segment => /^\[.*\]$/.test(segment));
  const missing = dynamic.filter(segment => !SAMPLES[segment.slice(1, -1)]);
  if (missing.length) {
    skipped.push({ file: relative(appDir, file), missing });
    continue;
  }
  routes.push(`/${segments.map(segment => (/^\[.*\]$/.test(segment) ? SAMPLES[segment.slice(1, -1)] : segment)).join("/")}`);
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch(existsSync(CHROME) ? { executablePath: CHROME } : {});
const context = await browser.newContext({ storageState, viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce", locale: "en-US", timezoneId: "UTC" });
if (mode === "frozen") await context.clock.setFixedTime(fixed);
if (mode === "shifted") await context.clock.setFixedTime(fixed + (Date.now() - origin));
const page = await context.newPage();
const shots = [];
for (const route of routes) {
  const name = route === "/" ? "home" : route.slice(1).replaceAll("/", "_");
  const started = Date.now();
  let status = null;
  let error = null;
  try {
    const response = await page.goto(url + route, { waitUntil: "networkidle", timeout: 60_000 });
    status = response?.status() ?? null;
    await page.evaluate(() => document.fonts.ready);
  } catch (problem) {
    error = String(problem).split("\n")[0];
  }
  await page.screenshot({ path: join(outDir, `${name}.png`), fullPage: true, animations: "disabled" });
  shots.push({ route, name, status, final: new URL(page.url()).pathname, ms: Date.now() - started, error });
  console.log(`${route} status=${status} final=${new URL(page.url()).pathname} ${Date.now() - started}ms${error ? ` error=${error}` : ""}`);
}
await browser.close();
writeFileSync(join(outDir, "manifest.json"), JSON.stringify({ url, mode, routes: shots, skipped }, null, 2));
if (skipped.length) console.log(`skipped: ${JSON.stringify(skipped)}`);
