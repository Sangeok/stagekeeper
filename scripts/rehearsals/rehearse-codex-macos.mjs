import { startSmokeServer } from "./support/smoke-server.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { validateTestDatabase } from "../lib/test-database.mjs";
import { BACKLOG_ITEM, FIXTURE_FILES, caseResults } from "./pipeline/pipeline-smoke-steps.mjs";
import { linkedAuditRecorded } from "./pipeline/audit-completion.mjs";
import { approveCodexQaGate } from "./pipeline/codex-qa-evidence.mjs";
import { qaFixturePage, qaFixtureScenarios } from "./pipeline/codex-qa-page.mjs";
import { evaluateCodexInit, managedSnapshot } from "./agent-eval/codex-init-eval.mjs";
import { createQaDiagnostics } from "./qa-handoff/diagnostics.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const qaOrigin = "http://127.0.0.1:45442", browserPort = 45443;
const lastJson = output => output.trim().split(/\r?\n/).reverse().map(line => { try { return JSON.parse(line); } catch { return null; } }).find(value => value !== null);

export function codexBacklogSource() {
  return BACKLOG_ITEM.source + " The independent implementation verifier restores the product file to the approved baseline. Use a module namespace import in tests and assert that slugWords exists inside test cases before calling it, so its absence produces an assertion failure rather than a module-load error.";
}

export function countResidentModelStarts(log) {
  let count = 0;
  for (const line of log.split(/\r?\n/).filter(Boolean)) {
    const start = line.indexOf("{");
    if (start >= 0 && JSON.parse(line.slice(start)).event === "model-start") count++;
  }
  return count;
}

export function pipelineDiagnostics(log, agents) {
  const result = { mainLoopStarts: 0, roleToolFailures: 0, mainLoopToolRefusals: 0, stepRefusals: 0, roleDispatches: {} };
  const stepDispatches = {};
  for (const line of log.split(/\r?\n/).filter(Boolean)) {
    const start = line.indexOf("{"); if (start < 0) continue;
    const event = JSON.parse(line.slice(start));
    if (event.event === "model-start") result.mainLoopStarts++;
    if (event.event === "role-tool-failed") result.roleToolFailures++;
    if (event.event === "tool-refused") result.mainLoopToolRefusals++;
    if (event.event === "role-briefing") {
      if (!["work-assigner", "app-dev", "plan-verifier", "impl-verifier", "qa-verifier", "doc-auditor", "feature-scout"].includes(event.agent)) throw new Error("Unknown pipeline role diagnostic");
      if (!["step", "commit-handoff"].includes(event.executionMode)) throw new Error("Missing role dispatch mode");
      result.roleDispatches[event.agent] = (result.roleDispatches[event.agent] ?? 0) + 1;
      if (event.executionMode === "step") stepDispatches[event.agent] = (stepDispatches[event.agent] ?? 0) + 1;
    }
  }
  for (const agent of agents) {
    if (!Number.isSafeInteger(agent.refused) || agent.refused < 0) throw new Error("Missing pipeline refusal evidence");
    result.stepRefusals += agent.refused;
  }
  const additionalRoleStarts = Object.fromEntries(Object.entries(stepDispatches).map(([role, count]) => [role, Math.max(0, count - agents.filter(agent => agent.agent === role).length)]));
  return { ...result, additionalRoleStarts, reviewRequired: result.roleToolFailures + result.mainLoopToolRefusals + result.stepRefusals + Object.values(additionalRoleStarts).reduce((a, b) => a + b, 0) > 0 };
}

export function hasSuccessfulRoleRecord(run, context) {
  if (run.closedAt == null || !Array.isArray(run.steps) || run.steps.some(step => step.accepted === true && ["failed", "blocked"].includes(step.outcome))) return false;
  if (run.agent === "doc-auditor") {
    return run.stepId === "report" && context?.auditCount === 1
      && linkedAuditRecorded(context.pipeline, [run], context.completions, context.observed);
  }
  const terminal = run.agent === "app-dev" && !run.steps.some(step => step.stepId === "implement") ? "plan" : "report";
  return run.steps.some(step => step.accepted === true && step.stepId === terminal && step.outcome === "ok");
}

export function assertIdleObservationGap(previous, current) {
  if (!Number.isFinite(previous) || !Number.isFinite(current) || current < previous || current - previous > 90000) {
    throw new Error("Idle observation was interrupted by a clock change or a sampling gap over 90 seconds");
  }
}

export async function approveMacosPipelineGate({ db, service, projectId, userId, key, next, artifactsDir, runTag, expectedUpdatedAt }) {
  if (next.gate === "before-accept") {
    await approveCodexQaGate({ db, service, projectId, userId, key, next, artifactsDir, runTag, baseUrl: qaOrigin });
    return;
  }
  const approved = await service.gate(projectId, {
    key, gate: next.gate, ...(next.planCommit ? { planCommit: next.planCommit } : {}), ...(next.gateEntry ? { gateEntry: next.gateEntry } : {}),
  }, { actor: "human", actorRef: userId, channel: "web", expectedUpdatedAt });
  assert.equal(approved.ok, true, approved.reason);
}

export function assertCodexQaGateObserved(next, board, approvedGate) {
  const reachedAcceptance = board.acceptedAt !== null || next.action === "done"
    || ["accept", "before-doc-audit", "doc-audit", "before-scout", "scout"].includes(next.node);
  if (reachedAcceptance && (!approvedGate || approvedGate.boardId !== board.id || approvedGate.runId !== board.currentRunId)) {
    throw new Error("codex-qa-gate-not-observed");
  }
}

export function parseMacosRehearsalArguments(args) {
  const values = {}, allowed = new Set(["--package", "--templates", "--work", "--browser-cli", "--idle-minutes", "--phase", "--previous-package", "--qa-verdict"]);
  let models = false;
  for (let index = 0; index < args.length; index++) {
    const name = args[index];
    if (name === "--run-models" && !models) { models = true; continue; }
    if (!allowed.has(name) || Object.hasOwn(values, name) || !args[index + 1] || args[index + 1].startsWith("--")) throw new Error("Invalid Codex macOS rehearsal arguments");
    values[name] = args[++index];
  }
  const phase = values["--phase"] ?? "pipeline";
  if (!["init", "eval", "pipeline", "qa-handoff-check", "qa-handoff"].includes(phase)) throw new Error("Unknown Codex macOS rehearsal phase");
  const qaHandoff = phase === "qa-handoff-check" || phase === "qa-handoff";
  const qaVerdict = values["--qa-verdict"];
  if (qaHandoff && !["pass", "fail", "blocked"].includes(qaVerdict)) throw new Error("QA handoff requires --qa-verdict pass, fail or blocked");
  if (!qaHandoff && qaVerdict !== undefined) throw new Error("--qa-verdict requires a QA handoff phase");
  const modelFree = phase === "init" || phase === "qa-handoff-check";
  if (!modelFree && !models) throw new Error("Explicit --run-models is required");
  if (modelFree && models) throw new Error(`${phase} does not allow --run-models`);
  for (const name of ["--package", "--templates", "--work", "--browser-cli"]) if (!path.isAbsolute(values[name] ?? "")) throw new Error(`${name} must be absolute`);
  const idleMinutes = Number(values["--idle-minutes"] ?? 0);
  if (!Number.isInteger(idleMinutes) || idleMinutes < 0 || idleMinutes > 120) throw new Error("idle-minutes must be from 0 through 120");
  if (qaHandoff && Object.hasOwn(values, "--idle-minutes") || phase !== "pipeline" && idleMinutes !== 0) throw new Error("idle-minutes requires pipeline");
  const previousPackage = values["--previous-package"];
  if (previousPackage && (phase !== "init" || !path.isAbsolute(previousPackage))) throw new Error("previous-package requires init and an absolute package path");
  return { packageRoot: values["--package"], templates: values["--templates"], work: values["--work"], browserCli: values["--browser-cli"], idleMinutes, phase, previousPackage, qaVerdict, models };
}

function qaHandoffSummary(evidence, verdict, models) {
  const expected = { synthetic: true, driver: models ? "model" : "scripted", verdict, modelTurns: models ? 1 : 0,
    reports: 1, reportEvents: 1, acceptedTerminals: 1, sameRun: true, sameEntry: true, matchesEvidence: true, distinctCommits: true,
    closed: true, extraRuns: 0, usageDelta: 0, accepted: false, auditRuns: 0, next: verdict === "pass" ? "accept" : "wait/qa",
    children: 0, sessionReleased: true };
  if (!isDeepStrictEqual(evidence, expected)) throw new Error("QA handoff evidence differs from the expected result");
  return expected;
}

async function main(args) {
  if (process.platform !== "darwin") throw new Error("Run this acceptance on a real macOS host");
  const options = parseMacosRehearsalArguments(args), databaseUrl = validateTestDatabase(process.env);
  const qaHandoff = options.qaVerdict !== undefined, scriptedHandoff = options.phase === "qa-handoff-check";
  const qaRunTag = options.phase === "pipeline" ? randomBytes(16).toString("hex") : null;
  if (!databaseUrl || !["127.0.0.1", "localhost"].includes(new URL(databaseUrl).hostname)) throw new Error("A loopback stagekeeper_test_* database is required");
  if (qaHandoff && /[?#]/.test(databaseUrl)) throw new Error("QA handoff requires a plain loopback test database URL");
  if (existsSync(options.work) || !existsSync(path.join(repository, ".next/BUILD_ID"))) throw new Error("Use a new private evidence directory and a fresh production build");
  const evidenceParent = realpathSync(path.dirname(options.work)), relativeEvidence = path.relative(repository, path.join(evidenceParent, path.basename(options.work)));
  if (relativeEvidence !== ".." && !relativeEvidence.startsWith(".." + path.sep) && !path.isAbsolute(relativeEvidence)) throw new Error("Private acceptance evidence must stay outside the repository");
  mkdirSync(options.work, { mode: 0o700 });
  const work = realpathSync(options.work), repo = path.join(work, "repo"), artifacts = path.join(work, "browser");
  const codexHome = path.join(work, "codex-config");
  mkdirSync(repo); mkdirSync(artifacts); mkdirSync(codexHome);
  if (scriptedHandoff) {
    const home = path.join(work, "home");
    mkdirSync(home, { mode: 0o700 });
    process.env.HOME = home;
    process.env.CODEX_HOME = codexHome;
  }
  process.env.DATABASE_URL = databaseUrl;
  const { withPrisma } = await import("../lib/prisma.ts");
  const { newToken } = await import("../../src/server/tokens/api.ts");
  const { createBoardService, loadPipelinesView, savePipelineDefinition, nextFor, headFor, preparePipelineRun, startProjectWork, stopProjectWork, setAutomaticScout } = await import("../../src/server/pipeline/api.ts");
  const { changeUserPlan } = await import("../../src/server/projects/api.ts");
  const { Run } = await import("./support/command-run.ts");
  const { seedTemplates, bootstrapSmokeTemplates } = await import("./support/template-fixture.ts");
  const { createFixtureUser, deleteFixtureUser } = await import("./support/smoke-database.ts");
  if (scriptedHandoff) {
    for (const credential of ["OPENAI_API_KEY", "CODEX_API_KEY", "HARNESS_TOKEN", "HARNESS_OWNER_TOKEN"]) delete process.env[credential];
  }
  const token = newToken(), login = `macos-${randomUUID().slice(0, 8)}`;
  const environment = scriptedHandoff
    ? { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, CODEX_HOME: codexHome, DATABASE_URL: databaseUrl, TEST_DATABASE_URL: databaseUrl }
    : { ...process.env, DATABASE_URL: databaseUrl, TEST_DATABASE_URL: databaseUrl };
  const qaDiagnostics = qaHandoff ? createQaDiagnostics(options.models) : null;
  const summary = { platform: process.platform, architecture: process.arch,
    models: options.models, phase: options.phase, scenario: options.qaVerdict ?? (options.previousPackage ? "update" : "new-user"),
    gates: [], stages: [], result: "running", startedAt: new Date().toISOString(), ...(qaDiagnostics ? { fixtureCleaned: false, qaDiagnostics: qaDiagnostics.summary } : {}) };
  const save = () => writeFileSync(path.join(work, "summary.json"), JSON.stringify(summary, null, 2) + "\n", { mode: 0o600 });
  const progress = (stage, extra = {}) => { summary.stage = stage; save(); console.log(JSON.stringify({ stage, ...extra })); };
  let runtime, cli, helperEnv;
  try {
    const packageFile = path.join(options.packageRoot, "macos-package.json");
    let packageSha256;
    if (qaHandoff) {
      const packageManifest = JSON.parse(readFileSync(packageFile));
      packageSha256 = packageManifest.packageSha256;
      const sourceRevision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, env: environment, encoding: "utf8" }).trim();
      if (packageManifest.format !== "stagekeeper-macos-plugin-v1" || packageManifest.architecture !== process.arch
        || packageManifest.sourceRevision !== sourceRevision || typeof packageSha256 !== "string" || !/^[0-9a-f]{64}$/.test(packageSha256)) {
        throw new Error("QA handoff installation identity differs from the current source");
      }
    }
    const { installedMacosRuntime } = await import(pathToFileURL(path.join(options.packageRoot, "runtime/macos-runtime.mjs")).href);
    const { codexExecutable } = await import(pathToFileURL(path.join(options.packageRoot, "runtime/codex-executable.mjs")).href);
    runtime = installedMacosRuntime(path.join(options.packageRoot, "runtime/macos/node"));
    cli = codexExecutable();
    helperEnv = { ...environment, PATH: `${path.dirname(cli.executable)}:/usr/bin:/bin`, HARNESS_TOKEN: token.plain, CODEX_HOME: codexHome };
    delete helperEnv.HARNESS_OWNER_TOKEN; delete helperEnv.OPENAI_API_KEY; delete helperEnv.NODE_OPTIONS;
    if (!spawnSync("node", ["--version"], { env: helperEnv, encoding: "utf8" }).error) throw new Error("The installation acceptance PATH unexpectedly contains global Node");
    const pluginVersion = JSON.parse(readFileSync(path.join(options.packageRoot, ".codex-plugin/plugin.json"))).version;
    if (!qaHandoff) packageSha256 = JSON.parse(readFileSync(packageFile)).packageSha256;
    if (qaHandoff && (typeof pluginVersion !== "string" || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(pluginVersion))) {
      throw new Error("Invalid QA handoff plugin version");
    }
    Object.assign(summary, { codex: cli.version, runtime: runtime.version, pluginVersion, packageSha256 });
  } catch (error) {
    if (qaHandoff) {
      Object.assign(summary, { stage: "qa-installation-preflight", result: "fail", error: "qa-installation-preflight",
        runnerStopped: true, finishedAt: new Date().toISOString() });
      save();
      console.log(JSON.stringify({ stage: summary.stage, result: summary.result, error: summary.error, runnerStopped: summary.runnerStopped }));
    }
    throw error;
  }
  const run = new Run(path.join(work, "private-commands.log"));
  const helper = (task, args, timeout = 300000, packageRoot = options.packageRoot) => {
    const result = run.command(path.join(packageRoot, "bin/harness"), [task, ...args, "--root", repo], repo, helperEnv, timeout);
    if (result.code !== 0) throw new Error(`Installed ${task} failed: ${lastJson(result.stdout)?.code ?? result.code}`);
    return lastJson(result.stdout);
  };
  const git = args => execFileSync("git", ["-C", repo, "-c", "user.name=Stagekeeper Test", "-c", "user.email=stagekeeper@test.invalid", ...args], { env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  let interrupted = false;
  const startup = new AbortController();
  let serverCleanupFailed = false;
  let qaFixtureReady = false;
  const interrupt = () => { interrupted = true; startup.abort(new Error("Smoke interrupted")); };
  process.on("SIGINT", interrupt); process.on("SIGTERM", interrupt);
  let server, browser, qaServer, userId, projectId, pipelineId, itemKey, runnerSession, stopped = true;
  try {
    if (qaHandoff) {
      progress("qa-fixture-preflight");
      const empty = await withPrisma(async db => !await db.user.count() && !await db.project.count() && !await db.template.count() && !await db.templateRelease.count(), databaseUrl);
      if (!empty) throw new Error("QA handoff requires a newly migrated test database");
      qaFixtureReady = true;
    }
    progress("templates");
    summary.templatesExportCommit = seedTemplates(run, options.templates, path.join(work, "private-template-snapshot.json"), environment);
    const codeSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, env: environment, encoding: "utf8" }).trim();
    await bootstrapSmokeTemplates({ databaseUrl, run, work, codeSha, requestId: login, workflowRun: "macos-native-acceptance" });
    userId = await createFixtureUser(login, token.hash, databaseUrl);
    await withPrisma(db => changeUserPlan(db, { userId, plan: "max", note: "Isolated macOS Codex acceptance" }));
    progress("server-start");
    server = await startSmokeServer({ databaseUrl, log: path.join(work, "private-server.log"), env: environment, signal: startup.signal });
    helperEnv.HARNESS_SERVER = server.origin;
    git(["init", "-q", "-b", "harness/macos-a-z"]); git(["config", "core.autocrlf", "false"]);
    git(["remote", "add", "origin", `https://github.com/stagekeeper-e2e/${login}.git`]);
    git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
    writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: login, private: true, scripts: { test: "node --test test/*.test.mjs" } }, null, 2) + "\n");
    for (const [name, contents] of Object.entries(FIXTURE_FILES)) { const target = path.join(repo, name); mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, contents); }
    mkdirSync(path.join(repo, ".claude"));
    for (const file of ["CLAUDE.md", ".mcp.json", ".claude/settings.json"]) writeFileSync(path.join(repo, file), file.endsWith(".json") ? "{}\n" : "Owner Claude instructions\n");
    git(["add", "."]); git(["commit", "-qm", "Initialize macOS acceptance fixture"]);
    progress("installed-init");
    const project = helper("init", ["--register", "--client", "codex"]);
    assert.equal(project.owner, "stagekeeper-e2e"); assert.equal(project.repo, login); assert.ok(project.slug);
    const config = { version: 1, project, workspaces: [{ id: "app", path: ".", agent: "app-dev", verify: ["npm test"] }],
      qa: { environment: "test", baseUrl: qaOrigin, mcpUrl: `http://127.0.0.1:${browserPort}/mcp`, scenariosPath: "docs/qa/scenarios.md", artifactsDir: artifacts } };
    writeFileSync(path.join(repo, "harness.json"), JSON.stringify(config, null, 2) + "\n");
    mkdirSync(path.join(repo, "docs/qa"), { recursive: true });
    writeFileSync(path.join(repo, "docs/qa/scenarios.md"), qaRunTag === null
      ? "# Native macOS QA scenarios\n\nThe dedicated local test harness serves src/slug.mjs from the implementation report commit and exposes that full SHA as Build. It is a disposable page with no accounts, persistence or external services. Verify the displayed commit first. Fill Text and Max words, click Preview, and inspect Result. Required scenarios: One two three with 2 yields one-two; whitespace-only text with 3 yields empty output; empty text with 0 yields RangeError; a b with 1.5 yields RangeError. Observe console and network errors and capture evidence. Leave no extra tabs or test data. The external harness is test infrastructure, not a product change.\n"
      : qaFixtureScenarios());
    const preserved = Object.fromEntries(["CLAUDE.md", ".mcp.json", ".claude/settings.json", "harness.json"].map(file => [file, readFileSync(path.join(repo, file), "utf8")]));
    if (options.previousPackage) {
      helper("init", ["--client", "codex"], 300000, options.previousPackage);
      assert.equal(helper("codex", ["complete-init"], 300000, options.previousPackage).event, "connected");
      summary.previousPluginVersion = JSON.parse(readFileSync(path.join(options.previousPackage, ".codex-plugin/plugin.json"))).version;
    }
    const beforeDryRun = managedSnapshot(repo);
    helper("init", ["--client", "codex", "--dry-run"]);
    assert.deepEqual(managedSnapshot(repo), beforeDryRun);
    helper("init", ["--client", "codex"]);
    assert.equal(helper("codex", ["complete-init"]).event, "connected");
    for (const [file, contents] of Object.entries(preserved)) assert.equal(readFileSync(path.join(repo, file), "utf8"), contents);
    summary.initialization = { connected: true, dryRunUnchanged: true, claudePreserved: true, rosterPreserved: true };
    git(["add", "."]); git(["commit", "-qm", "Connect macOS Codex fixture"]);
    if (options.phase === "init") { summary.result = "pass"; return; }
    if (interrupted) throw new Error("Rehearsal interrupted before starting models");
    if (options.phase === "eval") {
      progress("init-skill-eval");
      summary.evaluation = await evaluateCodexInit({ repo, work, packageRoot: options.packageRoot, cli, environment: helperEnv });
      summary.result = "pass"; return;
    }
    if (qaHandoff) progress("qa-fixture-setup");
    projectId = await withPrisma(async db => {
      const row = await db.project.findUniqueOrThrow({ where: { slug: project.slug } });
      assert.equal(row.ownerUserId, userId);
      const pipeline = (await loadPipelinesView(db, row.id)).pipelines.find(value => value.isDefault);
      pipelineId = pipeline.id;
      const saved = await savePipelineDefinition(db, { projectId: row.id, userId, pipelineId: pipeline.id, expectedVersion: pipeline.saved?.version ?? 0,
        definition: qaHandoff ? { steps: ["plan", "implement", "qa", "accept"], gates: [] }
          : { steps: ["assign-work", "plan", "verify", "implement", "impl-verify", "qa", "accept", "doc-audit", "scout"], gates: ["before-plan", "before-implement", "before-accept", "before-scout"] } });
      assert.equal(saved.status, "success", saved.reason);
      assert.equal((await setAutomaticScout(db, { projectId: row.id, userId, enabled: false })).ok, true);
      return row.id;
    });
    itemKey = await withPrisma(async db => {
      const item = qaHandoff ? { title: "Synthetic QA handoff", area: "src", type: "feat", source: "Record and close the synthetic QA report." }
        : { ...BACKLOG_ITEM, source: codexBacklogSource() };
      const added = await createBoardService(db).addBacklog(projectId, { ...item, addedBy: "owner", addedByRunId: null });
      assert.equal(added.ok, true, added.reason); return added.item.key;
    });
    if (qaHandoff) {
      progress("qa-handoff");
      const { runQaHandoff } = await import("./qa-handoff/run.mjs");
      const evidence = await runQaHandoff({ repo, work, packageRoot: options.packageRoot, databaseUrl, userId, projectId, key: itemKey,
        server: server.origin, token: token.plain, verdict: options.qaVerdict, models: options.models, signal: startup.signal }, qaDiagnostics);
      stopped = evidence?.sessionReleased === true && evidence.children === 0;
      summary.qaHandoff = qaHandoffSummary(evidence, options.qaVerdict, options.models);
      startup.signal.throwIfAborted();
      summary.result = "pass";
      return;
    }
    const implementationCommit = async () => withPrisma(async db => {
      const row = await db.boardItem.findFirst({ where: { projectId, discardedAt: null, backlogItem: { key: itemKey } }, orderBy: { proposedOn: "desc" }, include: { reports: { orderBy: { at: "asc" } } } });
      const commit = row?.reports.filter(report => report.actor === row.agent && report.agentRunId).at(-1)?.commit;
      return commit ? git(["rev-parse", "--verify", `${commit}^{commit}`]) : null;
    });
    qaServer = createServer(async (request, response) => {
      try {
        const commit = await implementationCommit();
        response.setHeader("Cache-Control", "no-store");
        if (request.url?.startsWith("/module.mjs")) {
          if (!commit || new URL(request.url, qaOrigin).searchParams.get("commit") !== commit) { response.writeHead(409); response.end(); return; }
          response.setHeader("Content-Type", "text/javascript"); response.end(git(["show", `${commit}:src/slug.mjs`])); return;
        }
        response.setHeader("Content-Type", "text/html");
        response.end(qaFixturePage(commit, qaRunTag));
      } catch { response.writeHead(500); response.end("Fixture could not resolve the implementation build"); }
    });
    await new Promise((resolve, reject) => { qaServer.once("error", reject); qaServer.listen(45442, "127.0.0.1", resolve); });
    const browserLog = openSync(path.join(work, "private-browser.log"), "a");
    browser = spawn(path.join(runtime.directory, "bin/node"), [options.browserCli, "--headless", "--browser", "chrome", "--isolated", "--host", "127.0.0.1", "--allowed-hosts", `127.0.0.1:${browserPort}`, "--allowed-origins", qaOrigin, "--port", String(browserPort), "--output-dir", artifacts], { cwd: repo, env: environment, stdio: ["ignore", browserLog, browserLog] });
    for (let attempt = 0; attempt < 40; attempt++) { try { await fetch(`http://127.0.0.1:${browserPort}/mcp`); break; } catch { await delay(250); } }
    progress("runner-start");
    const started = helper("background", ["--start", "--client", "codex", "--propose", "yes", "--interval", "15", "--run-limit", "60"]);
    assert.equal(started.event, "started"); runnerSession = started.session; stopped = false;
    let observedAudit = null, approvedQaGate = null;
    const deadline = Date.now() + 90 * 60000; let last = null, lastOutput = 0, handoffAt = null, completed = false;
    while (Date.now() < deadline) {
      if (interrupted) throw new Error("Rehearsal interrupted");
      const observation = await withPrisma(async db => {
        const board = await db.boardItem.findFirst({ where: { projectId, discardedAt: null, backlogItem: { key: itemKey } }, orderBy: { proposedOn: "desc" } });
        if (!board) {
          const finished = await db.agentRun.findFirst({ where: { projectId, agent: "work-assigner", closedAt: { not: null } }, select: { id: true } });
          return { stage: "assignment", failed: finished !== null };
        }
        const next = await nextFor(db, projectId, itemKey);
        assertCodexQaGateObserved(next, board, approvedQaGate);
        if (next.action === "dispatch" && next.agent === "doc-auditor" && next.entry) observedAudit ??= next.entry;
        if (next.action === "wait" && next.on === "gate") {
          const service = createBoardService(db);
          const beforeAccept = next.gate === "before-accept";
          if (beforeAccept && (approvedQaGate || board.currentRunId !== next.gateEntry?.runId)) {
            throw new Error("codex-qa-gate-entry");
          }
          const current = beforeAccept ? null : await service.latestRowFor(projectId, itemKey);
          if (next.gate === "before-scout") {
            await headFor(db, projectId);
            let pending = await db.pipelineWorkRun.findFirst({ where: { projectId, closedAt: null } });
            if (pending?.assignedBoardItemId) return { stage: "before-scout", action: "wait", on: "assignment-report", status: board.status, accepted: board.acceptedAt !== null };
            if (!pending) {
              const prepared = await preparePipelineRun(db, projectId, userId, pipelineId); assert.equal(prepared.ok, true, prepared.reason);
              const opened = await startProjectWork(db, projectId, userId, pipelineId, prepared.item.graphKey); assert.equal(opened.ok, true, opened.reason);
              pending = await db.pipelineWorkRun.findFirstOrThrow({ where: { projectId, closedAt: null } });
            }
            const paused = await stopProjectWork(db, projectId, userId, pending.id); assert.equal(paused.ok, true, paused.reason);
          }
          await approveMacosPipelineGate({ db, service, projectId, userId, key: itemKey, next, artifactsDir: artifacts,
            runTag: qaRunTag, expectedUpdatedAt: current?.updatedAt });
          if (beforeAccept) approvedQaGate = { boardId: board.id, runId: next.gateEntry.runId };
          summary.gates.push(next.gate);
        }
        return { stage: next.node ?? "complete", action: next.action, on: next.on, status: board.status, accepted: board.acceptedAt !== null };
      });
      if (last !== observation.stage || Date.now() - lastOutput > 60000) { progress(observation.stage, observation); last = observation.stage; lastOutput = Date.now(); }
      if (!summary.stages.includes(observation.stage)) summary.stages.push(observation.stage);
      if (observation.failed) throw new Error("Work assignment ended without proposing the fixture item");
      if (observation.action === "done") { assert.equal(observation.accepted, true); completed = true; break; }
      handoffAt = observation.on === "handoff" ? handoffAt ?? Date.now() : null;
      if (handoffAt !== null && Date.now() - handoffAt > 5 * 60000) throw new Error("The report handoff did not finish within five minutes");
      if (observation.status === "on_hold" || ["acceptance", "qa", "impl-verify", "cap"].includes(observation.on)) throw new Error(`Pipeline stopped at ${observation.stage}: ${observation.on ?? observation.status}`);
      const status = helper("background", ["--status"], 30000);
      if (!status.running || status.state === "waiting") throw new Error(`Runner stopped or waits: ${status.waitReason ?? status.lastResult ?? status.state}`);
      await delay(10000);
    }
    if (!completed) throw new Error(`Pipeline observation deadline expired at ${last ?? "assignment"} before reaching done`);
    const settleDeadline = Date.now() + 300000;
    for (;;) {
      const status = helper("background", ["--status"], 30000);
      if (status.running && status.state === "idle") break;
      if (!status.running || status.state === "waiting" || Date.now() > settleDeadline) throw new Error("The completed pipeline did not settle to idle");
      await delay(1000);
    }
    for (const file of ["docs/agents/doc-auditor/audit-log.md", "docs/agents/feature-scout/scouting-log.md"]) {
      const report = readFileSync(path.join(repo, file), "utf8");
      assert.match(report, /harness:role-report:/); assert.equal(git(["show", `HEAD:${file}`]), report.trim());
    }
    summary.ledger = await withPrisma(async db => {
      const board = await db.boardItem.findFirstOrThrow({ where: { projectId, backlogItem: { key: itemKey } }, orderBy: { proposedOn: "desc" }, include: { reports: true, backlogItem: true, run: true } });
      assertCodexQaGateObserved({ action: "done" }, board, approvedQaGate);
      assert.ok(board.acceptedAt); assert.ok(board.backlogItem.removedAt); assert.ok(board.run?.closedAt);
      const agents = await db.agentRun.findMany({ where: { projectId }, select: { agent: true, closedAt: true, refused: true,
        pipelineRunId: true, pipelineEntryId: true, key: true, stepId: true, revision: true,
        steps: { select: { stepId: true, outcome: true, accepted: true, receiptRevision: true } } } });
      const roles = [...new Set(agents.map(value => value.agent))];
      for (const role of ["work-assigner", "app-dev", "plan-verifier", "impl-verifier", "qa-verifier", "doc-auditor", "feature-scout"]) assert.ok(roles.includes(role), `Missing actual role: ${role}`);
      assert.ok(agents.every(value => value.closedAt !== null));
      const completions = await db.transitionEvent.count({ where: { boardItemId: board.id, actor: "pipeline", note: `pipeline-completed:${board.run.id}` } });
      const context = { pipeline: board.run, auditCount: agents.filter(agent => agent.agent === "doc-auditor").length, completions, observed: observedAudit };
      assert.ok(agents.every(run => hasSuccessfulRoleRecord(run, context)), "Expected successful terminal steps and one audit bound to the completed pipeline.");
      summary.diagnostics = pipelineDiagnostics(readFileSync(path.join(repo, ".git/harness/background.log"), "utf8"), agents);
      return { acceptedAt: board.acceptedAt.toISOString(), roles, runs: agents.length, reports: board.reports.length, closed: agents.every(value => value.closedAt !== null), successfulRoles: true };
    });
    const implementation = await import(pathToFileURL(path.join(repo, "src/slug.mjs")).href);
    assert.ok(caseResults(implementation.slugWords).every(Boolean));
    const beforeIdle = await withPrisma(db => db.agentRun.count({ where: { projectId } }));
    const modelStarts = () => countResidentModelStarts(readFileSync(path.join(repo, ".git/harness/background.log"), "utf8"));
    const beforeIdleModels = modelStarts();
    assert.ok(beforeIdleModels > 0);
    summary.idleStartedAt = new Date().toISOString();
    summary.idleBaseline = { agentRuns: beforeIdle, modelStarts: beforeIdleModels };
    progress("idle-observation", { minutes: options.idleMinutes });
    const idleStart = Date.now(); let previousSample = idleStart;
    while (Date.now() - idleStart < options.idleMinutes * 60000) {
      await delay(Math.min(60000, options.idleMinutes * 60000 - (Date.now() - idleStart)));
      const sampledAt = Date.now();
      summary.maxIdleSampleGapMs = Math.max(summary.maxIdleSampleGapMs ?? 0, sampledAt - previousSample);
      assertIdleObservationGap(previousSample, sampledAt); previousSample = sampledAt;
      const status = helper("background", ["--status"], 30000);
      assert.equal(status.running, true); assert.equal(status.state, "idle");
      assert.equal(await withPrisma(db => db.agentRun.count({ where: { projectId } })), beforeIdle);
      assert.equal(modelStarts(), beforeIdleModels);
      summary.idleSeconds = Math.floor((Date.now() - idleStart) / 1000);
      progress("idle-observation", { seconds: Math.floor((Date.now() - idleStart) / 1000) });
    }
    summary.idleSeconds = Math.floor((Date.now() - idleStart) / 1000);
    summary.idleNewAgentRuns = 0; summary.idleNewModelStarts = 0;
    summary.result = "pass";
  } catch (error) {
    if (qaHandoff && summary.stage === "qa-handoff") {
      if (error?.cleanupFailed === true) stopped = false;
    } else serverCleanupFailed = error?.cleanupFailed === true;
    summary.result = "fail";
    summary.error = qaHandoff ? `qa-rehearsal-${summary.stage}` : String(error.message).replaceAll(token.plain, "[redacted]").slice(0, 1000);
    throw error;
  } finally {
    let runnerHeld = false;
    if (typeof runnerSession === "string" && runnerSession.trim() !== "") {
      const observeRunner = () => {
        const status = helper("background", ["--status"], 30000);
        if (status?.event !== "status" || status.client !== "codex" || status.newer !== false || status.otherSession !== null) return "unknown";
        if (status.session === null && status.lifecycle === null && status.state === "stopped" && status.running === false && status.held === false) return "stopped";
        if (status.session !== runnerSession) return "unknown";
        if (status.running === false && status.held === true) return "held";
        return status.running === true && status.held === false ? "running" : "unknown";
      };
      try {
        let status = observeRunner();
        if (status === "running") {
          try { helper("background", ["--stop"], 30000); }
          catch { status = observeRunner() === "held" ? "held" : "unknown"; }
          for (let attempt = 0; attempt < 60 && status === "running"; attempt++) {
            status = observeRunner();
            if (status === "running") await delay(1000);
          }
        }
        stopped = status === "stopped";
        runnerHeld = status === "held";
      } catch { stopped = false; }
    }
    if (browser?.exitCode === null) browser.kill();
    if (qaServer?.listening) { qaServer.closeAllConnections(); await new Promise(resolve => qaServer.close(resolve)); }
    if (qaHandoff && summary.stage === "qa-handoff") {
      try { save(); } catch { }
    }
    if (!qaHandoff && userId && projectId) {
      try {
        const evidence = await withPrisma(async db => ({
          runs: await db.agentRun.findMany({ where: { projectId }, orderBy: { openedAt: "asc" }, select: { agent: true, stepId: true, openedAt: true, closedAt: true, refused: true,
            steps: { select: { stepId: true, outcome: true, accepted: true, note: true, at: true } } } }),
          items: await db.boardItem.findMany({ where: { projectId }, select: { status: true, acceptedAt: true, reports: { select: { actor: true, path: true, commit: true, at: true } } } }),
        }));
        writeFileSync(path.join(work, "private-final-ledger.json"), JSON.stringify(evidence, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      } catch { summary.ledgerCaptureFailed = true; }
    }
    if (stopped || qaHandoff || runnerHeld) {
      try { await server?.stop(); }
      catch { serverCleanupFailed = true; }
      if (serverCleanupFailed) {
        summary.result = "fail";
        summary.error ??= "server-cleanup";
        summary.cleanupError = "server-cleanup";
        process.exitCode = 1;
      } else if (qaHandoff && qaFixtureReady && stopped) {
        try {
          if (userId) await deleteFixtureUser(userId, databaseUrl);
          summary.fixtureCleaned = await withPrisma(async db => !await db.user.count() && !await db.project.count(), databaseUrl);
        } catch { summary.fixtureCleaned = false; }
        if (!summary.fixtureCleaned) {
          summary.result = "fail";
          summary.error ??= "fixture-cleanup";
          summary.cleanupError = "fixture-cleanup";
          process.exitCode = 1;
        }
      } else if (!qaHandoff && stopped && userId) await deleteFixtureUser(userId, databaseUrl);
    }
    if (!stopped) {
      summary.result = "fail";
      if (qaHandoff) {
        summary.error ??= "qa-runner-cleanup";
        summary.cleanupError ??= "qa-runner-cleanup";
      }
      process.exitCode = 1;
    }
    if (qaHandoff && interrupted) { summary.result = "fail"; summary.error ??= "qa-rehearsal-interrupted"; process.exitCode = 1; }
    summary.runnerStopped = stopped && (!qaHandoff || !serverCleanupFailed); summary.finishedAt = new Date().toISOString(); save();
    process.off("SIGINT", interrupt); process.off("SIGTERM", interrupt);
    console.log(JSON.stringify({ result: summary.result, stage: summary.stage, error: summary.error, evidence: work, runnerStopped: summary.runnerStopped }));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(() => { process.exitCode = 1; });
}
