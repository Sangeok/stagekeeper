import { createHash } from "node:crypto";

const FLAGGED = ["looser", "longer"];
const flagged = verdict => (verdict === null || verdict === undefined ? null : FLAGGED.includes(verdict));

export const sha256 = text => createHash("sha256").update(text).digest("hex");

export function wrongCases(cases, results) {
  const byId = new Map(results.map(result => [result.id, result]));
  return cases
    .map(entry => ({ id: entry.id, expected: entry.expected, verdict: byId.get(entry.id)?.verdict ?? null, reason: byId.get(entry.id)?.reason ?? "" }))
    .filter(row => flagged(row.verdict) !== flagged(row.expected))
    .map(row => ({ ...row, miss: flagged(row.expected) ? "missed" : "false-flag" }));
}

export function scorePublic(cases, runs) {
  const wrong = runs.map(results => wrongCases(cases, results));
  return { passed: wrong.every(rows => rows.length === 0), wrong };
}

export function stableIds(cases, runs) {
  const unstable = new Set(runs.flatMap(results => wrongCases(cases, results).map(row => row.id)));
  return cases.map(entry => entry.id).filter(id => !unstable.has(id));
}

export function scoreHidden(cases, stable, results) {
  const kept = new Set(stable);
  const wrong = wrongCases(cases.filter(entry => kept.has(entry.id)), results);
  return { passed: wrong.length === 0, wrong };
}

export const resultKey = ({ prompt, runner, publicCases, publicRuns, hiddenCases }) => sha256(JSON.stringify([sha256(prompt), runner, sha256(publicCases), publicRuns, sha256(hiddenCases)]));
