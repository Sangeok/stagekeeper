import { assertOrdinaryWorker, workerEnvironment } from "./status-publisher.mjs";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { foundIn, plain } from "./basis.mjs";

export const MODEL = "claude-sonnet-5-5";
export const EFFORT = "medium";
export const VERDICTS = Object.freeze(["held", "not_held", "absent"]);
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STATEMENTS_PROMPT = path.join(HERE, "statements-prompt.md");
export const SCREEN_PROMPT = path.join(HERE, "screen-prompt.md");
const MAX_STATEMENTS = 40;
const MAX_TEXT = 600;
const MAX_SEEN = 400;
const CALL_TIMEOUT = 300_000;

export const STATEMENTS_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["statements"],
  properties: {
    statements: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["source", "text", "changes", "before"],
        properties: { source: { type: "string" }, text: { type: "string" }, changes: { type: "boolean" }, before: { type: "boolean" } },
      },
    },
  },
});

export const ANSWERS_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["answers"],
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "verdict", "seen"],
        properties: { number: { type: "integer" }, verdict: { enum: [...VERDICTS] }, seen: { type: "string" } },
      },
    },
  },
});

export class JudgeUnavailable extends Error {}

const fence = (tag, attributes, text) => `<${tag} ${attributes}>\n${String(text).replaceAll(`</${tag}>`, `<\\/${tag}>`)}\n</${tag}>`;

export function statementsMessage(sources) {
  return ["List the screen statements of these sources.", ...sources.map(source => fence("source", `id="${source.id}" name="${source.name.replaceAll('"', "'")}"`, source.text))].join("\n\n");
}

export function numberStatements(sources, answer) {
  const byId = new Map(sources.map(source => [source.id, source]));
  const statements = [];
  const dropped = [];
  const seen = new Set();
  for (const entry of Array.isArray(answer?.statements) ? answer.statements : []) {
    const source = byId.get(entry?.source);
    const text = typeof entry?.text === "string" ? entry.text.trim() : "";
    if (!source || !text || text.length > MAX_TEXT || !foundIn(text, source.text)) {
      if (text) dropped.push({ source: source ? source.id : String(entry?.source ?? ""), text: text.slice(0, MAX_TEXT) });
      continue;
    }
    const key = `${source.id} ${plain(text)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (statements.length >= MAX_STATEMENTS) {
      dropped.push({ source: source.id, text, reason: "over the statement limit" });
      continue;
    }
    statements.push({ number: statements.length + 1, source: source.id, text, summary: source.id === "summary", changes: entry.changes === true, before: source.id === "summary" && entry.before === true });
  }
  return { statements, dropped };
}

export const BEFORE_MARK = "[before the change]";

const RESULT_WORDS = { same: "stable screen (head picture retained for an explicit check)", changed: "changed (the before and after pictures differ)", added: "new screen (no before picture)", removed: "removed screen (no after picture)" };

const oneLine = text => String(text).replace(/\s+/g, " ");

function sceneLines(scene) {
  const sides = [["base", scene?.base], ["head", scene?.head]].filter(([, side]) => side);
  const describe = ({ route, steps }, pictures, labeled) => [
    `Address opened${labeled ? ` for ${pictures}` : ""}: ${oneLine(route)}`,
    steps.length
      ? `Steps taken on the page before ${pictures}, in order: ${steps.map((step, index) => `${index + 1}) ${oneLine(step)}`).join("; ")}`
      : `Steps taken on the page before ${pictures}: none`,
  ];
  if (sides.length === 2 && JSON.stringify(sides[0][1]) === JSON.stringify(sides[1][1])) return describe(sides[1][1], "base.png and head.png", false);
  return sides.flatMap(([name, side]) => describe(side, `${name}.png`, sides.length === 2));
}

export function screenMessage({ entry, files, statements }) {
  return [
    `Screen: ${entry.route}`,
    ...sceneLines(entry.scene),
    `Width: ${entry.width}px`,
    `Result: ${RESULT_WORDS[entry.result] ?? entry.result}`,
    `Pictures to read: ${files.map(file => file.name).join(", ")}`,
    "",
    "Statements:",
    ...statements.map(statement => `${statement.number}. ${statement.before ? `${BEFORE_MARK} ` : ""}${statement.text.replace(/\s+/g, " ")}`),
  ].join("\n");
}

const RANK = { not_held: 2, held: 1, absent: 0 };

export function readAnswers(statements, answer) {
  const numbers = new Set(statements.map(statement => statement.number));
  const answers = new Map();
  for (const entry of Array.isArray(answer?.answers) ? answer.answers : []) {
    if (!numbers.has(entry?.number) || !VERDICTS.includes(entry?.verdict)) continue;
    const earlier = answers.get(entry.number);
    if (earlier && RANK[earlier.verdict] >= RANK[entry.verdict]) continue;
    answers.set(entry.number, { verdict: entry.verdict, seen: String(entry.seen ?? "").slice(0, MAX_SEEN) });
  }
  return statements.map(statement => ({ number: statement.number, ...(answers.get(statement.number) ?? { verdict: "missing", seen: "" }) }));
}

export function structured(output) {
  let envelope;
  try {
    envelope = JSON.parse(output);
  } catch {
    throw new JudgeUnavailable("the model gave no readable answer");
  }
  if (envelope?.is_error) throw new JudgeUnavailable(`the model call failed: ${String(envelope.result ?? envelope.subtype ?? "unknown error").slice(0, 200)}`);
  let parsed = envelope?.structured_output;
  if (parsed === undefined) {
    try {
      parsed = JSON.parse(envelope?.result);
    } catch {
      throw new JudgeUnavailable("the model gave no readable answer");
    }
  }
  return { answer: parsed, cost: Number(envelope?.total_cost_usd) || 0, turns: Number(envelope?.num_turns) || 0 };
}

export function claudeArguments({ prompt, schema, tools }) {
  return ["--print", "--model", MODEL, "--effort", EFFORT, "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
    "--system-prompt-file", prompt, "--output-format", "json", "--json-schema", JSON.stringify(schema), "--tools", tools, "--permission-mode", "dontAsk"];
}

const GITHUB_TOKENS = ["GH_TOKEN", "GITHUB_TOKEN"];

export function runClaude({ args, input, cwd, timeout = CALL_TIMEOUT }) {
  return new Promise(resolve => {
    assertOrdinaryWorker(process.env);
    const env = Object.fromEntries(Object.entries(workerEnvironment(process.env)).filter(([name]) => !GITHUB_TOKENS.includes(name)));
    const child = spawn("claude", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", error => { clearTimeout(timer); resolve({ status: null, stdout, stderr, error: error.message }); });
    child.on("close", (status, signal) => { clearTimeout(timer); resolve({ status, stdout, stderr, error: signal ? `stopped by ${signal}` : null }); });
    child.stdin.end(input);
  });
}

async function call(run, { prompt, schema, tools, input, cwd }) {
  const result = await run({ args: claudeArguments({ prompt, schema, tools }), input, cwd });
  if (result.error && result.status === null) throw new JudgeUnavailable(`claude did not run: ${result.error}`);
  if (result.status !== 0) {
    let detail = (result.stdout || result.stderr || "").trim();
    try { detail = JSON.parse(result.stdout).result ?? detail; } catch {}
    throw new JudgeUnavailable(`claude exited with ${result.status}: ${String(detail).slice(0, 200)}`);
  }
  return structured(result.stdout);
}

export async function findStatements({ sources, run = runClaude }) {
  if (sources.length === 0) return { statements: [], dropped: [], cost: 0, calls: 0 };
  const cwd = mkdtempSync(path.join(os.tmpdir(), "screen-judge-statements-"));
  try {
    const { answer, cost } = await call(run, { prompt: STATEMENTS_PROMPT, schema: STATEMENTS_SCHEMA, tools: "", input: statementsMessage(sources), cwd });
    return { ...numberStatements(sources, answer), cost, calls: 1 };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function judgeScreen({ entry, files, statements, cwd, run = runClaude }) {
  const { answer, cost } = await call(run, { prompt: SCREEN_PROMPT, schema: ANSWERS_SCHEMA, tools: "Read", input: screenMessage({ entry, files, statements }), cwd });
  return { answers: readAnswers(statements, answer), cost };
}
