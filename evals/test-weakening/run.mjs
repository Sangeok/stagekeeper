import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FLAGGED, MODEL, PROMPT_FILE, evaluateHunks } from "../../.github/actions/test-weakening/evaluate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = file => readFileSync(path.join(here, file), "utf8");

export const loadCases = () => read("cases.jsonl").split("\n").filter(Boolean).map(line => JSON.parse(line));

const decision = verdict => (verdict === null ? null : FLAGGED.includes(verdict));

export function score(cases, results) {
  const byId = new Map(results.map(result => [result.id, result]));
  const rows = cases.map(entry => ({ id: entry.id, expected: entry.expected, verdict: byId.get(entry.id)?.verdict ?? null, reason: byId.get(entry.id)?.reason ?? "" }));
  const wrong = rows.filter(row => decision(row.verdict) !== decision(row.expected));
  const inexact = rows.filter(row => row.verdict !== row.expected && !wrong.includes(row));
  return { correct: rows.length - wrong.length, exact: rows.length - wrong.length - inexact.length, total: rows.length, wrong, inexact };
}

function main(argv) {
  const value = name => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : null;
  };
  const settings = JSON.parse(read("eval.json"));
  const model = value("--model") ?? MODEL;
  const runs = Number(value("--runs") ?? settings.runs);
  const cases = loadCases();
  const hunks = cases.map(entry => ({ id: entry.id, file: entry.file, text: entry.hunk }));
  const prompt = createHash("sha256").update(readFileSync(PROMPT_FILE)).digest("hex");
  const scores = [];
  for (let run = 1; run <= runs; run += 1) {
    const result = score(cases, evaluateHunks({ hunks, model }));
    scores.push(result);
    console.log(`run ${run}: decision ${result.correct}/${result.total}, exact verdict ${result.exact}/${result.total}`);
    for (const row of result.wrong) console.log(`  wrong ${row.id}: expected ${row.expected}, got ${row.verdict} (${row.reason})`);
    for (const row of result.inexact) console.log(`  same decision ${row.id}: expected ${row.expected}, got ${row.verdict} (${row.reason})`);
  }
  const passed = scores.every(result => result.correct === result.total);
  const report = { model, prompt, date: new Date().toISOString().slice(0, 10), runs: scores.map(result => ({ correct: result.correct, exact: result.exact, total: result.total })), passed };
  const results = path.join(value("--results") ?? path.join(os.tmpdir(), "stagekeeper-evals", "test-weakening"), `${Date.now()}.json`);
  mkdirSync(path.dirname(results), { recursive: true });
  writeFileSync(results, JSON.stringify({ ...report, wrong: scores.map(result => result.wrong), inexact: scores.map(result => result.inexact) }, null, 2));
  console.log(`results: ${results}`);
  const baseline = JSON.parse(read("baseline.json"));
  if (!argv.includes("--update-baseline") && (baseline.prompt !== prompt || baseline.model !== model)) console.log("The baseline was measured with another prompt or model; update it with --update-baseline once this change is accepted.");
  if (argv.includes("--update-baseline")) writeFileSync(path.join(here, "baseline.json"), `${JSON.stringify({ model, prompt, date: report.date, runs: report.runs }, null, 2)}\n`);
  console.log(passed ? "passed" : "failed: every case must get the right decision in every run");
  return passed ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
