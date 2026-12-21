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
