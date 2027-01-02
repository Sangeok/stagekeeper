import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { DEMO } from "./demo.mjs";
import { sceneRoute } from "./scenes.mjs";

export const SAMPLES = Object.freeze({ slug: DEMO.slug, key: DEMO.itemKey, runId: DEMO.announcementRunId, projectId: DEMO.projectId, projectAnnouncementId: DEMO.projectAnnouncementId });
const APP = "src/app/";
const SCENE_FILE = /^tests\/screens\/([^/]+)\.json$/;
const PAGE_FILE = /^page\.(?:tsx|ts|jsx|js)$/;
const GROUP = /^\(.*\)$/;
const DYNAMIC = /^\[{1,2}(?:\.\.\.)?([^\]]+)\]{1,2}$/;

export function routeOf(file, samples = SAMPLES) {
  const folders = file.split(/[\\/]/).slice(0, -1);
  if (folders.some(folder => folder.startsWith("_"))) return null;
  const segments = folders.filter(folder => !GROUP.test(folder) && !folder.startsWith("@"));
  if (segments[0] === "api") return null;
  const names = segments.map((segment, index) =>
    segment === "[runId]" && segments.slice(0, index).join("/") === "projects/[projectId]/announcements"
      ? "projectAnnouncementId" : DYNAMIC.exec(segment)?.[1]);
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

export const byKey = key => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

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

export function screenNames(paths) {
  const names = paths.map(path => {
    const scene = SCENE_FILE.exec(path)?.[1];
    if (scene) return sceneRoute(scene);
    return path.startsWith(APP) && PAGE_FILE.test(path.slice(path.lastIndexOf("/") + 1)) ? routeOf(path.slice(APP.length))?.route : null;
  });
  return new Set(names.filter(Boolean));
}
