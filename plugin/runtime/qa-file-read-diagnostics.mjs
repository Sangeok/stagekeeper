import path from "node:path";
import { isExactFilePath } from "./role-files.mjs";

const inputNames = new Map([
  ["configuration", "configuration"], ["runbook", "runbook"], ["scenarios", "scenarios"],
  ["plan", "plan"], ["implementationReport", "implementation-report"],
]);
const inputs = new Set(inputNames.values());
const matchingLookups = new Set(["required-input", "repeated-root", "repeated-docs"]);
const otherLookups = new Set(["conventional-document", "unknown"]);
const conventionalDocuments = new Set(["AGENTS.md", "CONTRIBUTING.md", "PROJECT.md", "docs/README.md"]);

function knownInputs(root, paths) {
  const known = [];
  for (const [key, input] of inputNames) {
    const supplied = Object.hasOwn(paths, key) ? paths[key] : undefined;
    if (typeof supplied !== "string" || !path.isAbsolute(supplied)) continue;
    const file = path.resolve(supplied), relative = path.relative(root, file);
    if (isExactFilePath(supplied, file) && relative && !path.isAbsolute(relative)
      && relative !== ".." && !relative.startsWith(".." + path.sep)) known.push({ file, relative, input });
  }
  return known;
}

export function qaFileReadLookup({ agent, qaInputPaths, root }, target, relative, missing) {
  if (agent !== "qa-verifier" || !target || !qaInputPaths || typeof qaInputPaths !== "object") return {};
  const known = knownInputs(root, qaInputPaths);
  const required = known.find(({ file }) => file === target);
  if (required) return { qaLookup: "required-input", qaInput: required.input };
  if (!missing) return {};
  let match;
  for (const { file, relative: inputRelative, input } of known) {
    const rooted = path.relative(path.parse(root).root, file);
    const repeatedRoot = target === path.join(root, rooted) || target === path.join(root, path.basename(root), inputRelative);
    const repeatedDocs = inputRelative.startsWith("docs" + path.sep) && target === path.join(root, "docs", inputRelative);
    if (!repeatedRoot && !repeatedDocs) continue;
    if (match || (repeatedRoot && repeatedDocs)) return { qaLookup: "unknown" };
    match = { qaLookup: repeatedRoot ? "repeated-root" : "repeated-docs", qaInput: input };
  }
  return match ?? { qaLookup: conventionalDocuments.has(relative) ? "conventional-document" : "unknown" };
}

export function qaFileReadFields({ role, pathForm, rpcCode, outcome, qaLookup, qaInput, hasMorePages }) {
  const firstPage = outcome === "first-page-read";
  if (!firstPage && qaLookup === undefined && qaInput === undefined && hasMorePages === undefined) return {};
  if (role !== "qa-verifier" || pathForm !== "absolute") return null;
  if (firstPage) {
    return rpcCode === null && qaLookup === "required-input" && inputs.has(qaInput) && typeof hasMorePages === "boolean"
      ? { qaLookup, qaInput, hasMorePages } : null;
  }
  if (outcome !== "failed" || rpcCode !== -32004 || hasMorePages !== undefined) return null;
  if (matchingLookups.has(qaLookup) && inputs.has(qaInput)) return { qaLookup, qaInput };
  return otherLookups.has(qaLookup) && qaInput === undefined ? { qaLookup } : null;
}
