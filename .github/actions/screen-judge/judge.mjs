import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describeScene, parseScene, SCENES_DIR, sceneShotName } from "../../../scripts/verify/scenes.mjs";
import { shotName } from "../../../scripts/verify/screens.mjs";
import { docBasis, linkedDocs, section } from "./basis.mjs";
import { MARKER, renderComment } from "./comment.mjs";
import { findStatements, judgeScreen, runClaude } from "./model.mjs";
import { preparePictures } from "./pictures.mjs";
import { matchScreenChecks, matchingCapturePlan, readScreenChecks, REQUIRED_WIDTHS, screenCheckTargets, scopedMissingScenes, ScreenScopeError } from "./scope.mjs";
import { JUDGED, UNJUDGED, basisChanges, basisDigest, decide, missingScenes, readHeldText, screenVerdict } from "./verdict.mjs";

import { assertOrdinaryWorker, workerEnvironment } from "./status-publisher.mjs";
import { makeHeldEvidence } from "./held-evidence.mjs";
import { captureName, makeReceipt } from "./shadow-policy.mjs";

export const WORKFLOW = "screen-judge.yml";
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

export async function readBasis({ port, pull, files }) {
  const sources = [];
  const summary = section(pull.body, "Summary");
  if (summary) sources.push({ id: "summary", name: "Pull request Summary", path: null, writtenHere: false, text: summary });
  const unreadDocs = [];
  for (const docPath of linkedDocs(section(pull.body, "Related"))) {
    const writtenHere = files.some(file => file.path === docPath && file.status !== "removed");
    const text = await readDoc(port, docPath, writtenHere ? pull.head.sha : pull.base.sha);
    if (text === null) {
      unreadDocs.push(docPath);
      continue;
    }
    const basis = docBasis(docPath, text);
    if (basis) sources.push({ id: `doc-${sources.filter(source => source.id !== "summary").length + 1}`, name: docPath, path: docPath, writtenHere, text: basis });
  }
  return { sources, unreadDocs };
}

async function readScreenScope({ port, head, checks, report }) {
  if (!matchingCapturePlan(report, checks)) {
    throw new ScreenScopeError("Screen checks: the capture does not match the current target list. Capture this PR again.");
  }
  const subjects = await Promise.all(screenCheckTargets(checks).map(async target => {
    if (!target.startsWith("scene:")) return { target, scene: null };
    const name = target.slice("scene:".length);
    const text = await readDoc(port, SCENES_DIR + "/" + name + ".json", head);
    if (text === null) throw new ScreenScopeError("Screen checks: scene " + target + " does not exist at this head.");
    try { return { target, scene: parseScene(JSON.parse(text)) }; }
    catch { throw new ScreenScopeError("Screen checks: invalid scene definition for " + target + "."); }
  }));
  for (const { target, scene } of subjects) {
    const expected = scene ? describeScene(scene) : null;
    for (const width of REQUIRED_WIDTHS) {
      const matches = (report.results ?? []).filter(entry => entry.route === target && entry.width === width);
      const shot = matches[0];
      const name = scene ? sceneShotName(target.slice("scene:".length), width) : shotName(target, width);
      if (matches.length !== 1 || !["changed", "added", "same"].includes(shot?.result) ||
        shot.name !== name || shot.pictures?.head !== "images/" + name + ".head.png") {
        throw new ScreenScopeError("Screen checks: need one stable head picture for " + target + " at " + width + "px.");
      }
      const state = shot.scene?.head;
      if (expected ? state?.route !== expected.route || JSON.stringify(state.steps) !== JSON.stringify(expected.steps) : shot.scene != null) {
        throw new ScreenScopeError("Screen checks: the capture state for " + target + " at " + width + "px does not match the head definition.");
      }
    }
  }
  return {
    version: 1,
    checks: [...checks].sort((a, b) => {
      const left = JSON.stringify(a), right = JSON.stringify(b);
      return left < right ? -1 : left > right ? 1 : 0;
    }),
    subjects: subjects.map(({ target, scene }) => ({
      target, sceneDigest: scene ? createHash("sha256").update(JSON.stringify(scene)).digest("hex") : null,
    })),
  };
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

export async function judgeScreens({ report, captureDir, statements, work, run }) {
  const scopedTargets = new Set(statements.flatMap(statement => statement.target ? [statement.target] : []));
  const targets = (report.results ?? []).filter(entry => JUDGED.includes(entry.result) || UNJUDGED.includes(entry.result) ||
    (entry.result === "same" && scopedTargets.has(entry.route)));
  let cost = 0;
  let calls = 0;
  const screens = await pool(targets, PARALLEL, async (entry, index) => {
    const base = { name: entry.name, route: entry.route, width: entry.width, result: entry.result };
    if (UNJUDGED.includes(entry.result)) return { ...base, verdict: "not-checked", reason: unjudgedReason(entry), answers: [] };
    const applicable = statements.filter(statement => statement.target ? statement.target === entry.route : entry.result !== "same");
    if (!applicable.length) return { ...base, verdict: "not-checked", reason: statements.length
      ? "The description has no statement about this screen." : "The description has no statement about screens.", answers: [] };
    const cwd = path.join(work, "screens", String(index + 1));
    const pictures = applicable.every(statement => statement.target) ? { head: entry.pictures?.head } : entry.pictures;
    const { files, pieces } = await preparePictures({ pictures, from: captureDir, to: cwd });
    if (!files.length) return { ...base, verdict: "not-checked", reason: "The capture kept no picture of this screen.", answers: [] };
    const { answers, cost: spent } = await judgeScreen({ entry, files, statements: applicable, cwd, run });
    cost += spent;
    calls += 1;
    const missing = answers.filter(answer => answer.verdict === "missing").map(answer => answer.number);
    const screen = { ...base, pieces, verdict: screenVerdict(answers), answers };
    if (missing.length) screen.reason = `${missing.length} missing ${missing.length === 1 ? "answer" : "answers"} (${missing.join(", ")}).`;
    return screen;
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
      if (judgment?.schemaVersion === 1) {
        const heldBasis = typeof judgment.heldBasis === "string" ? judgment.heldBasis : null;
        return { judgment: { runId: run.id, heldBasis, heldBasisText: heldBasis ? readHeldText(judgment) : null }, unread: false };
      }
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

export async function judge({ repo, inputs, runUrl, out, port, run = runClaude, clock = Date.now, judgeAttempt = Number(process.env.GITHUB_RUN_ATTEMPT || 0) }) {
  const { pr, head, captureRun, runId } = readInputs(inputs);
  const started = clock();
  const work = mkdtempSync(path.join(os.tmpdir(), "screen-judge-"));
  try {
    const pull = await port.get(`/pulls/${pr}`);
    if (pull?.head?.sha !== head) return { outcome: "superseded", exitCode: 0 };
    const result = {
      head, captureUrl: `https://github.com/${repo}/actions/runs/${captureRun}`, runUrl,
      basisWrittenHere: [], toolsChanged: false, unreadDocs: [], previousUnread: false,
      statements: [], dropped: [], screens: [], noScene: [], sourceNames: {}, failure: null,
    };
    let capture, artifact, report;
    let sources = [];
    let checks = [];
    let scope = null;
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
      const basis = await readBasis({ port, pull, files });
      sources = basis.sources;
      result.unreadDocs = basis.unreadDocs;
      result.basisWrittenHere = sources.filter(source => source.writtenHere).map(source => source.path);
      result.sourceNames = Object.fromEntries(sources.map(source => [source.id, source.name]));
      checks = readScreenChecks(pull.body);
      const { legacy, scoped } = matchScreenChecks(sources, checks);
      if (!checks.length && report.retainedHeadTargets !== undefined) {
        throw new ScreenScopeError("Screen checks: the capture has targets no longer declared on this pull request.");
      }
      scope = checks.length ? await readScreenScope({ port, head, checks, report }) : null;
      const found = await findStatements({ sources: legacy, run });
      result.statements = [...found.statements, ...scoped.map((statement, index) => ({
        number: found.statements.length + index + 1, ...statement,
      }))];
      result.dropped = found.dropped;
      cost += found.cost;
      calls += found.calls;
      const judged = await judgeScreens({ report: report.skipped === true ? { results: [] } : report, captureDir, statements: result.statements, work, run });
      result.screens = judged.screens;
      cost += judged.cost;
      calls += judged.calls;
      result.noScene = [
        ...missingScenes(found.statements, result.screens),
        ...scopedMissingScenes(result.statements, result.screens),
      ];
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
    const digest = sources.length || !result.failure ? basisDigest(sources, scope) : null;
    result.decision = decide({ screens: result.screens, noScene: result.noScene, failure: result.failure, digest, previous });
    const latest = await port.get(`/pulls/${pr}`);
    if (latest?.head?.sha !== head) return { outcome: "superseded", exitCode: 0 };
    if (checks.length && (latest.body !== pull.body || latest.base?.sha !== pull.base?.sha || latest.state !== pull.state)) {
      result.failure = "Screen checks: the pull request basis changed during judgment. Run the check again.";
      result.decision = decide({ screens: [], noScene: [], failure: result.failure, digest, previous });
    }
    const basisText = { sources, ...(scope ? { screenChecks: scope } : {}) };
    const { heldBasis } = result.decision;
    let heldBasisText = null;
    if (heldBasis) heldBasisText = heldBasis === digest ? basisText : previous?.heldBasisText ?? null;
    if (result.decision.reasons.includes("basis-changed")) result.basisChanges = basisChanges(heldBasisText, basisText);
    const comment = renderComment(result);
    const judgment = {
      schemaVersion: 1, pr, head, captureRun, runId, previousRun: previous?.runId ?? null,
      basis: { digest, ...basisText },
      statements: result.statements, dropped: result.dropped, screens: result.screens,
      noScene: result.noScene.map(statement => statement.number), toolsChanged: result.toolsChanged, failure: result.failure,
      decision: { stop: result.decision.stop, reasons: result.decision.reasons }, heldBasis, heldBasisText,
      calls, costUsd: Number(cost.toFixed(4)), durationMs: clock() - started,
    };
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, "judge.json"), `${JSON.stringify(judgment, null, 2)}\n`);
    const receipt = makeReceipt({ pull, result, capture, report, artifact, runId,
      runAttempt: judgeAttempt, judgment });
    writeFileSync(path.join(out, "receipt.json"), JSON.stringify(receipt));
    const held = makeHeldEvidence({ repo, pull, capture, report, artifact, judgment, receipt, result });
    if (held) writeFileSync(path.join(out, "held-evidence.json"), JSON.stringify(held));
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
