import { createHash } from "node:crypto";
import { checkKey } from "./scope.mjs";

export const UNJUDGED = Object.freeze(["unstable", "failed"]);

export function screenVerdict(answers) {
  if (answers.some(answer => answer.verdict === "not_held")) return "mismatch";
  if (!answers.length || answers.some(answer => answer.verdict !== "held")) return "incomplete";
  return "match";
}

export function basisDigest({ checks, scenes }) {
  const content = [checks.map(checkKey).sort(), Object.entries(scenes).sort(([a], [b]) => (a < b ? -1 : 1))];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export const checksDigest = checks => createHash("sha256").update(JSON.stringify(checks.map(checkKey).sort())).digest("hex");

const checkLine = check => `${check.target} at ${check.width}px: ${check.text}`;

export function basisChanges(held, current) {
  const heldKeys = new Set(held.checks.map(checkKey));
  const currentKeys = new Set(current.checks.map(checkKey));
  return {
    removed: held.checks.filter(check => !currentKeys.has(checkKey(check))).map(checkLine),
    added: current.checks.filter(check => !heldKeys.has(checkKey(check))).map(checkLine),
    scenes: Object.keys(held.scenes).filter(target => Object.hasOwn(current.scenes, target) && current.scenes[target] !== held.scenes[target]),
  };
}

export function decide({ screens, unanswered, undeclared, failure, current, held }) {
  if (failure) return { stop: true, reasons: ["failure"], held };
  const changes = held ? basisChanges(held, current) : null;
  const heldChanged = Boolean(changes && (changes.removed.length || changes.scenes.length));
  const reasons = [];
  if (undeclared) reasons.push("undeclared");
  if (screens.some(screen => screen.verdict === "not-listed")) reasons.push("uncovered");
  if (screens.some(screen => screen.verdict === "mismatch")) reasons.push("mismatch");
  if (unanswered.length) reasons.push("no-scene");
  if (reasons.length) return { stop: true, reasons, held: heldChanged ? held : current };
  if (heldChanged) return { stop: true, reasons: ["basis-changed"], held, changes };
  return { stop: false, reasons: [], held: null };
}

const readable = basis => Array.isArray(basis?.checks) && basis.scenes !== null && typeof basis.scenes === "object" &&
  basis.checks.every(check => typeof check?.target === "string" && Number.isInteger(check.width) && typeof check.text === "string");

export function readHeld({ held, heldBasis }) {
  return readable(held) && basisDigest(held) === heldBasis ? held : null;
}
