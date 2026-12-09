import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isTestFile } from "./coverage.mjs";

export const VERDICTS = Object.freeze(["stricter", "same", "looser", "longer"]);
export const FLAGGED = Object.freeze(["looser", "longer"]);
export const MODEL = "claude-sonnet-5-5";
export const PROMPT_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "evaluator-prompt.md");
const BATCH_CHARACTERS = 24000;
const MAX_BATCHES = 6;
const MAX_HUNK_CHARACTERS = 8000;

export const OUTPUT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["hunks"],
  properties: {
    hunks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "verdict", "reason"],
        properties: { id: { type: "string" }, verdict: { enum: [...VERDICTS] }, reason: { type: "string" } },
      },
    },
  },
});

const git = (repo, args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });

export function splitHunks(file, diff) {
  const hunks = [];
  let current = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) {
      current = { file, lines: [line] };
      hunks.push(current);
    } else if (current && /^[ +\-\\]/.test(line)) current.lines.push(line);
  }
  return hunks.map((hunk, index) => ({ id: `${file}#${index + 1}`, file, text: hunk.lines.join("\n") })).filter(hunk => /^-(?!--)/m.test(hunk.text));
}

export function testHunks({ repo, base, head = "HEAD" }) {
  const rows = git(repo, ["diff", "--name-status", "-M", base, head]).split("\n").filter(Boolean).map(line => line.split("\t"));
  const hunks = [];
  for (const [status, first, second] of rows) {
    if (!status.startsWith("M") && !status.startsWith("R")) continue;
    const after = status.startsWith("R") ? second : first;
    if (!isTestFile(first) || !isTestFile(after)) continue;
    const diff = git(repo, ["diff", "-U3", "-M", base, head, "--", first, after]);
    hunks.push(...splitHunks(first, diff));
  }
  return hunks;
}

export function batches(hunks) {
  const groups = [];
  const skipped = [];
  let current = [];
  let size = 0;
  for (const hunk of hunks) {
    if (hunk.text.length > MAX_HUNK_CHARACTERS) {
      skipped.push(hunk);
      continue;
    }
    if (current.length && size + hunk.text.length > BATCH_CHARACTERS) {
      groups.push(current);
      current = [];
      size = 0;
    }
    current.push(hunk);
    size += hunk.text.length;
  }
  if (current.length) groups.push(current);
  return { groups: groups.slice(0, MAX_BATCHES), skipped: [...skipped, ...groups.slice(MAX_BATCHES).flat()] };
}

export const promptFor = group => ["Classify every hunk below. Answer with one entry per hunk id.", ...group.map(hunk => `<hunk id="${hunk.id}">\n${hunk.text.replaceAll("</hunk>", "<\\/hunk>")}\n</hunk>`)].join("\n\n");

export class EvaluatorUnavailable extends Error {}

export function parseAnswer(group, output) {
  let envelope;
  try {
    envelope = JSON.parse(output);
  } catch {
    return group.map(hunk => ({ id: hunk.id, file: hunk.file, verdict: null, reason: "the evaluator gave no readable answer" }));
  }
  if (envelope?.is_error) throw new EvaluatorUnavailable(`the model call failed: ${String(envelope.result ?? envelope.subtype ?? "unknown error").slice(0, 200)}`);
  let parsed;
  try {
    parsed = envelope.structured_output ?? JSON.parse(envelope.result);
  } catch {
    parsed = null;
  }
  const byId = new Map((parsed?.hunks ?? []).filter(entry => VERDICTS.includes(entry.verdict)).map(entry => [entry.id, entry]));
  return group.map(hunk => {
    const entry = byId.get(hunk.id);
    return entry ? { id: hunk.id, file: hunk.file, verdict: entry.verdict, reason: String(entry.reason).slice(0, 300) } : { id: hunk.id, file: hunk.file, verdict: null, reason: "the evaluator did not answer for this hunk" };
  });
}

export function runClaude({ prompt, model, timeout = 240000 }) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "test-weakening-evaluator-"));
  try {
    const result = spawnSync("claude", ["--print", "--model", model, "--effort", "low", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--system-prompt-file", PROMPT_FILE, "--output-format", "json", "--json-schema", JSON.stringify(OUTPUT_SCHEMA)], { cwd, input: prompt, encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
    if (result.error) throw new EvaluatorUnavailable(`claude did not run: ${result.error.message}`);
    if (result.status !== 0) throw new EvaluatorUnavailable(`claude exited with ${result.status}: ${(result.stdout || result.stderr || "").trim().slice(0, 200)}`);
    return result.stdout;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function evaluateHunks({ hunks, model = MODEL, run = runClaude }) {
  const { groups, skipped } = batches(hunks);
  const results = groups.flatMap(group => parseAnswer(group, run({ prompt: promptFor(group), model })));
  return [...results, ...skipped.map(hunk => ({ id: hunk.id, file: hunk.file, verdict: null, reason: "too large to evaluate" }))];
}

function main(argv) {
  const value = name => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : null;
  };
  const repo = path.resolve(value("--repo") ?? ".");
  const model = value("--model") ?? MODEL;
  let output;
  try {
    const hunks = testHunks({ repo, base: value("--base"), head: value("--head") ?? "HEAD" });
    output = { model, results: evaluateHunks({ hunks, model }) };
  } catch (error) {
    if (!(error instanceof EvaluatorUnavailable)) throw error;
    output = { model, error: error.message };
  }
  if (value("--out")) writeFileSync(value("--out"), JSON.stringify(output));
  console.log(JSON.stringify(output, null, 2));
  return output.error ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exitCode = main(process.argv.slice(2));
