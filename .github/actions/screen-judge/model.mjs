import { assertOrdinaryWorker, workerEnvironment } from "./status-publisher.mjs";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { foundIn } from "./basis.mjs";
import { decidedByText, shownText } from "./screen-text.mjs";

export const MODEL = "claude-sonnet-5-5";
export const EFFORT = "medium";
export const ITEM_PROBLEMS = Object.freeze(["several", "not_visible", "vague"]);
export const VERDICTS = Object.freeze(["held", "not_held", "absent"]);
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WARNINGS_PROMPT = path.join(HERE, "warnings-prompt.md");
export const SCREEN_PROMPT = path.join(HERE, "screen-prompt.md");
const MAX_UNLISTED = 10;
const MAX_TEXT = 600;
const MAX_SEEN = 400;
const CALL_TIMEOUT = 300_000;

export const WARNINGS_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["items", "unlisted"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "problem"],
        properties: { number: { type: "integer" }, problem: { enum: [...ITEM_PROBLEMS] } },
      },
    },
    unlisted: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["source", "text"],
        properties: { source: { type: "string" }, text: { type: "string" } },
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
        required: ["number", "seen", "verdict"],
        properties: { number: { type: "integer" }, seen: { type: "string" }, verdict: { enum: [...VERDICTS] } },
      },
    },
  },
});

export class JudgeUnavailable extends Error {}

const fence = (tag, attributes, text) => `<${tag} ${attributes}>\n${String(text).replaceAll(`</${tag}>`, `<\\/${tag}>`)}\n</${tag}>`;

export function warningsMessage({ items, sources }) {
  return ["Check these items and sources.",
    fence("items", 'name="Screen checks"', items.map(item => `${item.number}. ${oneLine(item.text)}`).join("\n")),
    ...sources.map(source => fence("source", `id="${source.id}" name="${source.name.replaceAll('"', "'")}"`, source.text))].join("\n\n");
}

export function readWarnings({ items, sources }, answer) {
  const numbers = new Set(items.map(item => item.number));
  const byId = new Map(sources.map(source => [source.id, source]));
  const listed = value => (Array.isArray(value) ? value : []);
  const problems = new Map();
  for (const entry of listed(answer?.items)) {
    if (numbers.has(entry?.number) && ITEM_PROBLEMS.includes(entry?.problem)) problems.set(`${entry.number} ${entry.problem}`, { number: entry.number, problem: entry.problem });
  }
  const unlisted = new Map();
  for (const entry of listed(answer?.unlisted)) {
    const source = byId.get(entry?.source);
    const text = typeof entry?.text === "string" ? entry.text.trim() : "";
    if (source && text && text.length <= MAX_TEXT && foundIn(text, source.text)) unlisted.set(`${source.id} ${text}`, { source: source.name, text });
  }
  return { items: [...problems.values()].sort((a, b) => a.number - b.number), unlisted: [...unlisted.values()].slice(0, MAX_UNLISTED) };
}

const RESULT_WORDS = { same: "stable screen (only the after picture is given)", changed: "changed (the before and after pictures differ)", added: "new screen (no before picture)", removed: "removed screen (no after picture)" };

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

const PLACE = /\b(?:under|below|above|beside|next to|to the (?:left|right) of)\b/i;

const namesPlace = text => !/^\s*\[look\]/i.test(text) && PLACE.test(text.replace(/"[^"]*"|“[^”]*”/g, ""));

function placeLines(statements) {
  const numbers = statements.filter(statement => namesPlace(statement.text)).map(statement => statement.number);
  if (!numbers.length) return [];
  return ["", `These statements find their part by its place: ${numbers.join(", ")}. For them only, check the place as well as everything else the statement says about the part, such as its color, order, kind or state. "Under" is lower on the screen, not beside it on the same row; "to the right of" is beside it, not lower. When the quoted text is in another place than the statement says, or the part differs in any other way the statement names, the answer is "not_held", even when its words match.`];
}

export function screenMessage({ entry, files, statements, screenText = null }) {
  return [
    `Screen: ${entry.route}`,
    ...sceneLines(entry.scene),
    `Width: ${entry.width}px`,
    `Result: ${RESULT_WORDS[entry.result] ?? entry.result}`,
    `Pictures to read: ${files.map(file => file.name).join(", ")}`,
    "",
    "Statements:",
    ...statements.map(statement => `${statement.number}. ${oneLine(statement.text)}`),
    ...placeLines(statements),
    ...(screenText ? ["", fence("screen-text", 'of="head.png"', shownText(screenText))] : []),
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

const STRICTNESS = { missing: 0, held: 1, absent: 2, not_held: 3 };

export function settle(first, second) {
  return first.map((answer, index) => {
    const other = second[index];
    if (answer.verdict === other.verdict) return answer;
    const kept = STRICTNESS[other.verdict] > STRICTNESS[answer.verdict] ? other : answer;
    return { ...kept, split: [answer.verdict, other.verdict] };
  });
}

export async function judgeScreenTwice(request) {
  const decided = new Map((request.screenText ? decidedByText(request.statements, request.screenText) : []).map(answer => [answer.number, answer]));
  const open = request.statements.filter(statement => !decided.has(statement.number));
  if (!open.length) return { answers: [...decided.values()], cost: 0, calls: 0 };
  const asked = await askTwice({ ...request, statements: open });
  for (const answer of asked.answers) decided.set(answer.number, answer);
  return { ...asked, answers: request.statements.map(statement => decided.get(statement.number)) };
}

async function askTwice(request) {
  const [first, second] = await Promise.all([judgeScreen(request), judgeScreen(request)]);
  return { answers: settle(first.answers, second.answers), cost: first.cost + second.cost, calls: 2 };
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

export async function findWarnings({ items, sources, run = runClaude }) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "screen-judge-warnings-"));
  try {
    const { answer, cost } = await call(run, { prompt: WARNINGS_PROMPT, schema: WARNINGS_SCHEMA, tools: "", input: warningsMessage({ items, sources }), cwd });
    return { ...readWarnings({ items, sources }, answer), cost, calls: 1 };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function judgeScreen({ entry, files, statements, screenText, cwd, run = runClaude }) {
  const { answer, cost } = await call(run, { prompt: SCREEN_PROMPT, schema: ANSWERS_SCHEMA, tools: "Read", input: screenMessage({ entry, files, statements, screenText }), cwd });
  return { answers: readAnswers(statements, answer), cost };
}