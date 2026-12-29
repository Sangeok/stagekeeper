import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { readScreenChecks, REASON, ScreenScopeError } from "../../.github/actions/screen-judge/scope.mjs";
import { screenNames } from "../verify/routes.mjs";

const TEST_ONLY = /\.(?:test|fixture)\.[^/]+$|^src\/fsd\/shared\/lib\/testing\//;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

export const MISSING = 'Screen files changed: list the screens in "## Screen checks", or write "No screen change: <reason>" or "Not captured: <reason>"';
const MAX_DESCRIPTION = 140;

const SCENE = /^tests\/screens\/[^/]+\.json$/;

export function screenFiles(files) {
  return files.filter(file => SCENE.test(file) || ((file.startsWith("src/fsd/") || (file.startsWith("src/app/") && !file.startsWith("src/app/api/"))) && !TEST_ONLY.test(file)));
}

export const hasReason = body => REASON.test(String(body ?? "").replace(COMMENT, ""));

export function judgeScreens({ body, files, known = null }) {
  const screens = screenFiles(files);
  let checks;
  try {
    checks = readScreenChecks(body, known);
  } catch (error) {
    if (!(error instanceof ScreenScopeError)) throw error;
    return { state: "failure", description: error.message.slice(0, MAX_DESCRIPTION), screens };
  }
  if (screens.length === 0) return { state: "success", description: "No screen files changed", screens };
  if (checks.length) return { state: "success", description: "Screen checks listed", screens };
  if (hasReason(body)) return { state: "success", description: "Reason given instead of screen checks", screens };
  return { state: "failure", description: MISSING, screens };
}

const SCREEN_FOLDERS = ["src/app", "tests/screens"];

const treePaths = root => SCREEN_FOLDERS.filter(folder => existsSync(join(root, folder)))
  .flatMap(folder => readdirSync(join(root, folder), { recursive: true }).map(path => `${folder}/${path.replaceAll("\\", "/")}`));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { body: { type: "string" }, files: { type: "string" } }, strict: true });
    if (!values.body || !values.files) throw new Error("usage: node scripts/checks/verify-pr-screens.mjs --body <body file> --files <file with one changed path per line>");
    const files = readFileSync(values.files, "utf8").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const result = judgeScreens({ body: readFileSync(values.body, "utf8"), files, known: screenNames([...treePaths(process.cwd()), ...files]) });
    console.log(JSON.stringify(result));
    if (result.state !== "success") process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Screens check failed");
    process.exitCode = 2;
  }
}