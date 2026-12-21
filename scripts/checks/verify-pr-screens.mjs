import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const TEST_ONLY = /\.(?:test|fixture)\.[^/]+$|^src\/fsd\/shared\/lib\/testing\//;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const ATTACHMENT = /https:\/\/github\.com\/user-attachments\/assets\/[\w-]+|https?:\/\/[^\s"'<>()]+\.(?:png|jpe?g|gif|webp|avif|mp4|webm|mov)(?=[\s"'<>()?#]|$)/i;
const REASON = /^[ \t>*-]*(?:No screen change|Not captured):[ \t]*\S/im;

export const MISSING = "Screen files changed: attach screenshots, or write \"No screen change: <reason>\" or \"Not captured: <reason>\"";

const SCENE = /^tests\/screens\/[^/]+\.json$/;

export function screenFiles(files) {
  return files.filter(file => SCENE.test(file) || ((file.startsWith("src/fsd/") || (file.startsWith("src/app/") && !file.startsWith("src/app/api/"))) && !TEST_ONLY.test(file)));
}

export function judgeScreens({ body, files }) {
  const screens = screenFiles(files);
  if (screens.length === 0) return { state: "success", description: "No screen files changed", screens };
  const text = String(body ?? "").replace(COMMENT, "");
  if (ATTACHMENT.test(text)) return { state: "success", description: "Screens attached", screens };
  if (REASON.test(text)) return { state: "success", description: "Reason given instead of screens", screens };
  return { state: "failure", description: MISSING, screens };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { body: { type: "string" }, files: { type: "string" } }, strict: true });
    if (!values.body || !values.files) throw new Error("usage: node scripts/checks/verify-pr-screens.mjs --body <body file> --files <file with one changed path per line>");
    const files = readFileSync(values.files, "utf8").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const result = judgeScreens({ body: readFileSync(values.body, "utf8"), files });
    console.log(JSON.stringify(result));
    if (result.state !== "success") process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Screens check failed");
    process.exitCode = 2;
  }
}
