import { createHash } from "node:crypto";

export const JUDGED = Object.freeze(["changed", "added", "removed"]);
export const UNJUDGED = Object.freeze(["unstable", "failed"]);

export function screenVerdict(answers) {
  if (answers.some(answer => answer.verdict === "not_held")) return "mismatch";
  if (answers.some(answer => answer.verdict === "missing")) return "incomplete";
  if (answers.some(answer => answer.verdict === "held")) return "match";
  return "not-checked";
}

export function missingScenes(statements, screens) {
  const answered = new Set(screens.flatMap(screen => (screen.answers ?? []).filter(answer => answer.verdict === "held" || answer.verdict === "not_held").map(answer => answer.number)));
  return statements.filter(statement => statement.summary && statement.changes && !answered.has(statement.number));
}

export function basisDigest(sources, scope) {
  const hash = createHash("sha256");
  hash.update(JSON.stringify(sources.map(source => [source.id === "summary" ? "summary" : source.path, source.text])));
  if (scope) hash.update("\n" + JSON.stringify(scope));
  return hash.digest("hex");
}

export function decide({ screens, noScene, failure, digest, previous }) {
  const carried = previous?.heldBasis ?? null;
  if (failure) return { stop: true, reasons: ["failure"], heldBasis: carried };
  const reasons = [];
  if (screens.some(screen => screen.verdict === "mismatch")) reasons.push("mismatch");
  if (noScene.length) reasons.push("no-scene");
  if (reasons.length) return { stop: true, reasons, heldBasis: carried ?? digest };
  if (carried && carried !== digest) return { stop: true, reasons: ["basis-changed"], heldBasis: carried };
  return { stop: false, reasons: [], heldBasis: null };
}

const sourceKey = source => source.id === "summary" ? "summary" : source.path;
const textLines = text => String(text ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const checkLine = check => `${check.target}: ${check.statement}`;

function missingFrom(lines, others) {
  const left = new Map();
  for (const line of others) left.set(line, (left.get(line) ?? 0) + 1);
  return lines.filter(line => {
    const count = left.get(line) ?? 0;
    if (count) left.set(line, count - 1);
    return !count;
  });
}

export function readHeldText(judgment) {
  const candidate = judgment.heldBasisText ?? judgment.basis;
  try {
    return basisDigest(candidate.sources, candidate.screenChecks) === judgment.heldBasis ? candidate : null;
  } catch {
    return null;
  }
}

export function basisChanges(held, current) {
  if (!held) return null;
  const compare = (name, before, after) => ({ name, removed: missingFrom(before, after), added: missingFrom(after, before) });
  const heldTexts = new Map(held.sources.map(source => [sourceKey(source), textLines(source.text)]));
  const currentTexts = new Map(current.sources.map(source => [sourceKey(source), textLines(source.text)]));
  const checks = scope => (scope?.checks ?? []).map(checkLine);
  const sections = [...new Set([...heldTexts.keys(), ...currentTexts.keys()])]
    .map(key => compare(key === "summary" ? "Summary" : key, heldTexts.get(key) ?? [], currentTexts.get(key) ?? []));
  sections.push(compare("Screen checks", checks(held.screenChecks), checks(current.screenChecks)));
  const heldScenes = new Map((held.screenChecks?.subjects ?? []).map(subject => [subject.target, subject.sceneDigest]));
  return {
    sections: sections.filter(section => section.removed.length || section.added.length),
    scenes: (current.screenChecks?.subjects ?? [])
      .filter(subject => heldScenes.has(subject.target) && heldScenes.get(subject.target) !== subject.sceneDigest)
      .map(subject => subject.target),
  };
}
