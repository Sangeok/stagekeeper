import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { hasReason, screenFiles } from "../../../scripts/checks/verify-pr-screens.mjs";
import { describeScene, parseScene, SCENES_DIR, sceneShotName } from "../../../scripts/verify/scenes.mjs";
import { shotName } from "../../../scripts/verify/screens.mjs";
import { expectedLines, linkedDocs, section } from "./basis.mjs";
import { MARKER, renderComment } from "./comment.mjs";
import { findWarnings, judgeScreenTwice, runClaude } from "./model.mjs";
import { preparePictures } from "./pictures.mjs";
import { checkKey, checksFor, readScreenChecks, screenCheckTargets, ScreenScopeError, unansweredChecks } from "./scope.mjs";
import { readScreenText, textNotes } from "./screen-text.mjs";
import { UNJUDGED, basisDigest, checksDigest, decide, readHeld, screenVerdict } from "./verdict.mjs";

import { assertOrdinaryWorker, workerEnvironment } from "./status-publisher.mjs";
import { captureName, makeReceipt } from "./shadow-policy.mjs";

export const WORKFLOW = "screen-judge.yml";
const SCHEMA_VERSION = 2;
export const CAPTURE_WORKFLOW = ".github/workflows/screen-capture.yml";
const OID = /^[0-9a-f]{40}$/;
const PAGE = 100;
const MAX_FILE_PAGES = 30;
const MAX_RUN_PAGES = 3;
const MAX_EARLIER = 20;
const PARALLEL = 3;
const CAPTURE_TOOLS = path => path === CAPTURE_WORKFLOW || path.startsWith("scripts/verify/") ||
  path === ".github/actions/screen-judge/scope.mjs" || path === ".github/actions/screen-judge/basis.mjs";

export class JudgeFailure extends Error {}
export class InputError extends Error {}

export const runName = (pr, head) => `screen judge #${pr} ${head}`;
export const artifactName = (pr, head) => `screen-judge-${pr}-${head}`;

export function readInputs({ pr, head, captureRun, runId }) {
  if (!/^[1-9]\d{0,9}$/.test(String(pr ?? ""))) throw new InputError("pr must be a pull request number");
  if (!OID.test(String(head ?? ""))) throw new InputError("head must be a full commit SHA");
  if (!/^[1-9]\d{0,19}$/.test(String(captureRun ?? ""))) throw new InputError("capture_run must be a run id");
  if (!/^[1-9]\d{0,19}$/.test(String(runId ?? ""))) throw new InputError("run-id must be a run id");
  return { pr: Number(pr), head: String(head), captureRun: Number(captureRun), runId: Number(runId) };
}

export function githubPort(repo) {
  assertOrdinaryWorker(process.env);
  const env = workerEnvironment(process.env);
  const gh = (args, encoding = "utf8") => spawnSync("gh", args, { encoding, env, maxBuffer: 512 * 1024 * 1024 });
  const failed = (what, result) => new JudgeFailure(`${what} failed: ${String(result.stderr || result.stdout || result.error?.message || "").trim().slice(0, 200)}`);
  return {
    async get(suffix) {
      const result = gh(["api", `repos/${repo}${suffix}`]);
      if (result.status !== 0) throw failed(`GET ${suffix.split("?")[0]}`, result);
      return JSON.parse(result.stdout);
    },
    async getOptional(suffix) {
      const result = gh(["api", `repos/${repo}${suffix}`]);
      if (result.status !== 0) return /HTTP 404/.test(result.stderr) ? null : Promise.reject(failed(`GET ${suffix.split("?")[0]}`, result));
      return JSON.parse(result.stdout);
    },
    async download(artifactId, dir) {
      mkdirSync(dir, { recursive: true });
      const zip = path.join(dir, "artifact.zip");
      const result = gh(["api", `repos/${repo}/actions/artifacts/${artifactId}/zip`], "buffer");
      if (result.status !== 0) throw failed("downloading an artifact", { ...result, stderr: String(result.stderr ?? "") });
      writeFileSync(zip, result.stdout);
      const unzip = spawnSync("unzip", ["-q", "-o", zip, "-d", dir], { encoding: "utf8", env });
      rmSync(zip, { force: true });
      if (unzip.status !== 0) throw failed("unpacking an artifact", unzip);
    },
    async writeComment(pr, body) {
      const list = gh(["api", "--paginate", `repos/${repo}/issues/${pr}/comments`, "--jq", `.[] | select(.user.login == "github-actions[bot]" and (.body | startswith("${MARKER}"))) | .id`]);
      if (list.status !== 0) throw failed("listing comments", list);
      const id = list.stdout.split("\n").find(Boolean);
      const file = path.join(mkdtempSync(path.join(os.tmpdir(), "screen-judge-comment-")), "body.md");
      writeFileSync(file, body);
      const result = id ? gh(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${id}`, "-F", `body=@${file}`, "--silent"])
        : gh(["api", `repos/${repo}/issues/${pr}/comments`, "-F", `body=@${file}`, "--silent"]);
      rmSync(path.dirname(file), { recursive: true, force: true });
      if (result.status !== 0) throw failed("writing the comment", result);
    },
  };
}

async function changedFiles(port, pr) {
  const files = [];
  for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
    const batch = await port.get(`/pulls/${pr}/files?per_page=${PAGE}&page=${page}`);
    if (!Array.isArray(batch)) throw new JudgeFailure("the list of changed files could not be read");
    files.push(...batch.map(entry => ({ path: entry.filename, previous: entry.previous_filename ?? null, status: entry.status })));
    if (batch.length < PAGE) return files;
  }
  throw new JudgeFailure("the pull request changes too many files to list");
}

async function readDoc(port, docPath, ref) {
  const content = await port.getOptional(`/contents/${docPath.split("/").map(encodeURIComponent).join("/")}?ref=${ref}`);
  if (!content || content.type !== "file" || typeof content.content !== "string") return null;
  return Buffer.from(content.content, "base64").toString("utf8");
}

async function readUngraded({ port, pull, files }) {
  const sources = [];
  const summary = section(pull.body, "Summary");
  if (summary) sources.push({ id: "summary", name: "Summary", text: summary });
  const docs = linkedDocs(section(pull.body, "Related"));
  for (const docPath of docs.filter(entry => entry.startsWith("docs/bugs/"))) {
    const writtenHere = files.some(file => file.path === docPath && file.status !== "removed");
    const expected = expectedLines(await readDoc(port, docPath, writtenHere ? pull.head.sha : pull.base.sha));
    if (expected) sources.push({ id: `bug-${sources.length + 1}`, name: docPath, text: expected });
  }
  return { sources, proposals: docs.filter(entry => entry.startsWith("docs/proposals/")) };
}

async function readWarnings({ port, pull, files, checks, run }) {
  const items = [...new Map(checks.map(check => [check.number, check])).values()];
  try {
    const { sources, proposals } = await readUngraded({ port, pull, files });
    if (!items.length && !sources.length) return { proposals, warnings: { items: [], unlisted: [] }, cost: 0, calls: 0 };
    const { cost, calls, ...warnings } = await findWarnings({ items, sources, run });
    return { proposals, warnings, cost, calls };
  } catch {
    return { proposals: linkedDocs(section(pull.body, "Related")).filter(entry => entry.startsWith("docs/proposals/")), warnings: null, cost: 0, calls: 0 };
  }
}

const gradedPart = pull => JSON.stringify([section(pull.body, "Screen checks"), hasReason(pull.body), pull.state, pull.base?.ref]);

function capturedShot(report, { target, width }) {
  const where = `${target} at ${width}px`;
  const matches = (report.results ?? []).filter(entry => entry.route === target && entry.width === width);
  if (matches.length !== 1) throw new ScreenScopeError(`Screen checks: the capture has no picture of ${where}. Name a captured screen, or push a commit to capture again.`);
  const [shot] = matches;
  if (UNJUDGED.includes(shot.result)) throw new ScreenScopeError(`Screen checks: the capture of ${where} is not usable. ${unjudgedReason(shot)}`);
  const side = shot.result === "removed" ? "base" : "head";
  const name = target.startsWith("scene:") ? sceneShotName(target.slice("scene:".length), width) : shotName(target, width);
  if (shot.name !== name || shot.pictures?.[side] !== `images/${name}.${side}.png`) {
    throw new ScreenScopeError(`Screen checks: the capture kept no picture of ${where}, because the section did not name it then. Push a commit to capture again.`);
  }
  return shot;
}

async function readCapturedScenes({ port, head, checks, report }) {
  const scenes = {};
  for (const target of screenCheckTargets(checks)) {
    const widths = [...new Set(checks.filter(check => check.target === target).map(check => check.width))];
    const shots = widths.map(width => capturedShot(report, { target, width })).filter(shot => shot.result !== "removed");
    scenes[target] = null;
    if (!target.startsWith("scene:") || !shots.length) continue;
    const text = await readDoc(port, `${SCENES_DIR}/${target.slice("scene:".length)}.json`, head);
    if (text === null) throw new ScreenScopeError(`Screen checks: ${target} does not exist at this head.`);
    let scene;
    try { scene = parseScene(JSON.parse(text)); }
    catch { throw new ScreenScopeError(`Screen checks: invalid scene definition for ${target}.`); }
    const expected = describeScene(scene);
    if (shots.some(({ scene: sides }) => sides?.head?.route !== expected.route || JSON.stringify(sides.head.steps) !== JSON.stringify(expected.steps))) {
      throw new ScreenScopeError(`Screen checks: the capture state of ${target} does not match its definition at this head.`);
    }
    scenes[target] = createHash("sha256").update(JSON.stringify(scene)).digest("hex");
  }
  return scenes;
}

async function pool(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  }));
  return results;
}

function unjudgedReason(entry) {
  if (entry.result === "unstable") return `Two captures of the ${entry.side ?? "same"} side differ, so the pictures were not judged.`;
  return `Not captured on the ${entry.side ?? "one"} side: ${entry.reason ?? "no picture was taken"}`;
}

export async function judgeScreens({ report, captureDir, checks, work, run }) {
  const targets = (report.results ?? []).filter(entry => entry.result !== "same" || checksFor(checks, entry).length);
  let cost = 0;
  let calls = 0;
  const screens = await pool(targets, PARALLEL, async (entry, index) => {
    const base = { name: entry.name, route: entry.route, width: entry.width, result: entry.result };
    if (UNJUDGED.includes(entry.result)) return { ...base, verdict: "not-checked", reason: unjudgedReason(entry), answers: [] };
    const listed = checksFor(checks, entry);
    if (!listed.length) return { ...base, verdict: "not-listed", reason: "This screen differs from the base, but no item of Screen checks names it at this width.", answers: [] };
    const cwd = path.join(work, "screens", String(index + 1));
    const { files, pieces } = await preparePictures({ pictures: entry.pictures, from: captureDir, to: cwd });
    if (!files.length) return { ...base, verdict: "incomplete", reason: "The capture kept no picture of this screen.", answers: [] };
    const { answers, cost: spent, calls: made } = await judgeScreenTwice({ entry, files, statements: listed, screenText: readScreenText(captureDir, entry, "head"), cwd, run });
    cost += spent;
    calls += made;
    return { ...base, pieces, verdict: screenVerdict(answers), answers };
  });
  return { screens, cost, calls };
}

export async function previousJudgment({ port, pr, runId, work }) {
  const runs = [];
  for (let page = 1; page <= MAX_RUN_PAGES; page += 1) {
    const response = await port.get(`/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&branch=dev&per_page=${PAGE}&page=${page}`);
    const batch = Array.isArray(response?.workflow_runs) ? response.workflow_runs : [];
    runs.push(...batch);
    if (batch.length < PAGE) break;
  }
  const prefix = `screen judge #${pr} `;
  const earlier = runs
    .filter(run => run.id < runId && run.status === "completed" && run.head_branch === "dev" && String(run.display_title ?? "").startsWith(prefix))
    .sort((a, b) => b.id - a.id)
    .slice(0, MAX_EARLIER);
  let unread = false;
  let lostHold = false;
  for (const run of earlier) {
    const sha = String(run.display_title).slice(prefix.length);
    if (!OID.test(sha)) continue;
    const listed = await port.get(`/actions/runs/${run.id}/artifacts?per_page=${PAGE}`);
    const artifact = (listed?.artifacts ?? []).find(entry => entry.name === artifactName(pr, sha));
    if (!artifact) continue;
    if (artifact.expired) {
      unread = true;
      continue;
    }
    const dir = path.join(work, "previous", String(run.id));
    try {
      await port.download(artifact.id, dir);
      const judgment = JSON.parse(readFileSync(path.join(dir, "judge.json"), "utf8"));
      const heldBasis = typeof judgment?.heldBasis === "string" ? judgment.heldBasis : null;
      const held = heldBasis ? readHeld(judgment) : null;
      if (held || !heldBasis) return { judgment: { runId: run.id, held, firstChecks: judgment?.firstChecks ?? null }, unread: lostHold };
      unread = true;
      lostHold = true;
    } catch {
      unread = true;
    }
  }
  return { judgment: null, unread };
}

const readReport = dir => {
  try {
    return JSON.parse(readFileSync(path.join(dir, "report.json"), "utf8"));
  } catch {
    return null;
  }
};

export async function judge({ repo, inputs, runUrl, out, port, run = runClaude, clock = Date.now }) {
  const { pr, head, captureRun, runId } = readInputs(inputs);
  const started = clock();
  const work = mkdtempSync(path.join(os.tmpdir(), "screen-judge-"));
  try {
    const pull = await port.get(`/pulls/${pr}`);
    if (pull?.head?.sha !== head) return { outcome: "superseded", exitCode: 0 };
    const result = {
      head, captureUrl: `https://github.com/${repo}/actions/runs/${captureRun}`, runUrl,
      toolsChanged: false, previousUnread: false, checks: [], added: [], screens: [], unanswered: [],
      undeclared: false, proposals: [], warnings: null, textNotes: [], failure: null,
    };
    let capture, artifact, report;
    let current = null;
    let cost = 0;
    let calls = 0;
    try {
      if (pull.state !== "open" || pull.base?.ref !== "dev" || pull.head?.repo?.full_name !== repo) throw new JudgeFailure("the pull request is not an open pull request from this repository into dev");
      capture = await port.get(`/actions/runs/${captureRun}`);
      if (capture?.path !== CAPTURE_WORKFLOW || capture?.event !== "pull_request" || capture?.head_sha !== head) throw new JudgeFailure("the capture run is not the screen-capture run of this head");
      const listed = await port.get(`/actions/runs/${captureRun}/artifacts?per_page=${PAGE}`);
      artifact = (listed?.artifacts ?? []).find(entry => entry.name === captureName(head, capture.run_attempt) && !entry.expired)
        // Older runs are still readable by the existing judge but cannot pass the shadow gate.
        ?? (listed?.artifacts ?? []).find(entry => entry.name === `screen-capture-${head}` && !entry.expired);
      if (!artifact) throw new JudgeFailure(`the capture run has no artifact screen-capture-${head}`);
      const captureDir = path.join(work, "capture");
      await port.download(artifact.id, captureDir);
      report = readReport(captureDir);
      if (!report) throw new JudgeFailure("the capture artifact has no report");
      if (report.headSha !== head) throw new JudgeFailure("the capture report is for another head");
      if (report.skipped !== true && report.errors?.length && !(report.results ?? []).length) {
        throw new JudgeFailure(`the capture compared no screens (${report.errors.map(error => `${error.side}: ${error.reason}`).join("; ")})`);
      }
      const files = await changedFiles(port, pr);
      result.toolsChanged = files.some(file => CAPTURE_TOOLS(file.path) || (file.previous && CAPTURE_TOOLS(file.previous)));
      result.checks = readScreenChecks(pull.body);
      result.undeclared = !result.checks.length && !hasReason(pull.body) && screenFiles(files.flatMap(file => [file.path, file.previous].filter(Boolean))).length > 0;
      const shown = report.skipped === true ? { results: [] } : report;
      current = { checks: result.checks, scenes: await readCapturedScenes({ port, head, checks: result.checks, report: shown }) };
      const [judged, ungraded] = await Promise.all([
        judgeScreens({ report: shown, captureDir, checks: result.checks, work, run }),
        readWarnings({ port, pull, files, checks: result.checks, run }),
      ]);
      result.screens = judged.screens;
      result.textNotes = textNotes({ report: shown, captureDir, checks: result.checks });
      result.unanswered = unansweredChecks(result.checks, judged.screens);
      result.proposals = ungraded.proposals;
      result.warnings = ungraded.warnings;
      cost += judged.cost + ungraded.cost;
      calls += judged.calls + ungraded.calls;
    } catch (error) {
      result.failure = String(error?.message ?? error).split("\n")[0].slice(0, 300);
      if (!(error instanceof JudgeFailure || error instanceof ScreenScopeError)) console.error(error);
    }
    let previous = null;
    try {
      const found = await previousJudgment({ port, pr, runId, work });
      previous = found.judgment;
      result.previousUnread = found.unread;
    } catch {
      result.previousUnread = true;
    }
    const held = previous?.held ?? null;
    const decideNow = () => decide({ ...result, current, held });
    result.decision = decideNow();
    const latest = await port.get(`/pulls/${pr}`);
    if (latest?.head?.sha !== head) return { outcome: "superseded", exitCode: 0 };
    if (!result.failure && gradedPart(latest) !== gradedPart(pull)) {
      result.failure = "the Screen checks section, the reason line or the state of the pull request changed during judgment; run the judge again";
      result.decision = decideNow();
    }
    const firstChecks = previous?.firstChecks ?? (current ? current.checks.map(checkKey) : null);
    if (firstChecks) result.added = result.checks.filter(check => !firstChecks.includes(checkKey(check))).map(checkKey);
    const digest = current ? basisDigest(current) : null;
    const heldNow = result.decision.held;
    const heldBasis = heldNow ? basisDigest(heldNow) : null;
    const comment = renderComment(result);
    const judgment = {
      schemaVersion: SCHEMA_VERSION, pr, head, captureRun, runId, previousRun: previous?.runId ?? null,
      basis: { digest, ...current }, screens: result.screens, noScene: result.unanswered, undeclared: result.undeclared,
      toolsChanged: result.toolsChanged, failure: result.failure, warnings: result.warnings, textNotes: result.textNotes,
      decision: { stop: result.decision.stop, reasons: result.decision.reasons }, heldBasis, held: heldNow, firstChecks,
      calls, costUsd: Number(cost.toFixed(4)), durationMs: clock() - started,
    };
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, "judge.json"), `${JSON.stringify(judgment, null, 2)}\n`);
    const receipt = makeReceipt({ pull, result, capture, report, artifact, runId,
      runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT || 0), judgment });
    writeFileSync(path.join(out, "receipt.json"), JSON.stringify(receipt));
    const { stop, reasons } = result.decision;
    if (stop && reasons.length === 1 && reasons[0] === "basis-changed")
      writeFileSync(path.join(out, "basis-changed.json"), JSON.stringify({ pr, head, runId, heldBasis, basis: digest }));
    if (!stop) writeFileSync(path.join(out, "graded.txt"), `${checksDigest(result.checks)}-${report.baseSha ?? pull.base.sha}\n`);
    writeFileSync(path.join(out, "comment.md"), comment);
    await port.writeComment(pr, comment);
    return { outcome: result.decision.stop ? "stop" : "pass", exitCode: result.decision.stop ? 1 : 0, judgment };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function main(argv) {
  const value = name => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  const repo = value("--repo");
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(repo ?? ""))) throw new InputError("--repo must be owner/name");
  const result = await judge({
    repo,
    inputs: { pr: value("--pr"), head: value("--head"), captureRun: value("--capture-run"), runId: value("--run-id") },
    runUrl: value("--run-url") ?? "",
    out: path.resolve(value("--out") ?? "screen-judge"),
    port: githubPort(repo),
  });
  console.log(JSON.stringify({ outcome: result.outcome }));
  return result.exitCode;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    console.error(String(error?.message ?? error));
    process.exitCode = error instanceof InputError ? 2 : 1;
  });
}