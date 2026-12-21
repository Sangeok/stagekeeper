#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { RESIDENT_RUNNER_PLAN_GATE, CODEX_RESIDENT_RUNNER_PLAN_GATE } from "../lib/plans/limits.mjs";
import { parseBearer } from "../lib/tokens/format.mjs";
import { claudeExecutable } from "../runtime/model-process.mjs";
import { managedWait } from "../runtime/managed-diagnostics.mjs";
import { runManagedPipelineStep } from "../runtime/managed-main-loop.mjs";
import { modelCaller } from "../runtime/runner-client.mjs";
import { actionableWork } from "../runtime/execution/watch.mjs";
import { APPROVAL_SERVER_RULE, backgroundSettings, classifyRun, delegatedEnvironment, fileList, fillNotice, INTERVAL_MS, porcelainPaths, pushBlockedEnv,
  quoteWindowsArgument, readStreamLine, ResidentRunUnsettled, RUN_LIMIT_MS, RUN_LOG_KEEP, runArguments, runResident } from "../runtime/background.mjs";
import { credentialKeeper, requestRunnerCredential } from "../runtime/runner-credential.mjs";
import { atomicWrite, canReclaimResident, checkoutRunbookVersion, clearState, gitRoot, inspectResidentStart, isAlive, lifecycleOf, markUnsettled, matchesBinding, NewerState, readState, readStateWithGuard, staleResident,
  recordAlive, recordedChildren, registerChild, replacedProcesses, requestStop, residentLock, settleChild, stateFiles, withGuard, writeStopRequest } from "../runtime/local-session.mjs";
import { callTool, connectionInput, verifyProject, verifyCodexSupport } from "../runtime/mcp-client.mjs";
import { runnerCallWithin, runnerHost } from "../runtime/runner-client.mjs";
import { resolveConnection } from "../runtime/connection.mjs";
import { readStoredConnection } from "../runtime/device-store.mjs";
import { createCodexExecution } from "../runtime/codex-main-loop.mjs";
import { CODEX_UNSUPPORTED_PLATFORM, supportsCodexPlatform } from "../runtime/codex-platform.mjs";
import { installedRoleRuntime } from "../runtime/role-command-backend.mjs";
import { stateDiagnostic, readStateDiagnostic } from "../runtime/state-diagnostics.mjs";
import { codexExecutable } from "../runtime/codex-executable.mjs";
import { recoverMacosCommands } from "../runtime/macos-recovery.mjs";

const PLUGIN_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const SELF = fileURLToPath(import.meta.url);
const REQUEST_TIMEOUT = 20_000;
const STOP_ATTEMPTS = 3;
const STOP_RETRY_DELAY = 250;
const STOP_QUICK_FAILURE = 2_000;
const PROBE_LIMIT = 120_000;
const START_WAIT = 20_000;
const START_SETTLE = START_WAIT + 30_000;
const BACKGROUND_LOG_MAX = 1024 * 1024;

export const REASONS = {
  "invalid-arguments": "Invalid background arguments. Check the operation and its values.",
  "invalid-config": "Watch configuration is invalid. Run /harness:init and start again.",
  "invalid-token": "This device is not connected to Stagekeeper. Run /harness:init or $harness-init to connect it.",
  "identity-mismatch": "This token does not match the configured repository. Stop and reconnect with /harness:init.",
  "request-failed": "Five consecutive requests failed. Resolve the server or connection error before starting again.",
  "dirty": "Uncommitted changes: {files}. Commit or stash them before you start the runner.",
  "detached": "This checkout is not on a branch. Switch to the branch the runner should work on.",
  "push-url": "Remote {remote} has its own push URL, which the runner cannot block. Remove it, or start the runner from another clone.",
  "locked": "This checkout already has a watch or runner (started {startedAt}). Stop it first.",
  "busy": "A runner is already running for this project on {host} (last signal {time} UTC). Stop it there, or take it over.",
  "plan": RESIDENT_RUNNER_PLAN_GATE,
  "codex-plan": CODEX_RESIDENT_RUNNER_PLAN_GATE,
  "codex-route": "This server did not confirm Codex resident ownership. To run ready work in this session, ask Codex to start the Stagekeeper pipeline.",
  "codex-config": "Codex configuration or installed package verification failed. Reconnect with $harness-init.",
  "codex-platform": CODEX_UNSUPPORTED_PLATFORM,
  "codex-runtime": "The complete Codex runtime package is missing or changed. Install the matching Stagekeeper package for this operating system.",
  "no-route": "This Stagekeeper server does not take runners yet. Use /harness:watch in a Claude Code session.",
  "no-claude": "Claude Code (claude.exe) was not found on PATH. Install the native Claude Code, then start again.",
  "claude-failed": "Claude Code did not start. Run claude once in a terminal to check the sign-in, then start again.",
  "runner-credential": "Stagekeeper could not issue the background runner credential. Check the server and this device's connection (/harness:init or $harness-init), then start again.",
  "runner-exited": "The runner exited before it started work. Check {log}.",
  "not-running": "No background runner is running in this checkout.",
  "held": "A stopped runner still holds this checkout (started {startedAt}). No runner process is left. Check the checkout, then release it with /harness:background release.",
  "still-running": "The runner is still running. Stop it with /harness:background stop, then wait until it stops.",
  "release-changed": "The runner in this checkout changed after you checked it. Check it again with /harness:background release.",
  "newer-state": "A newer Stagekeeper plugin holds this checkout. You can stop it from here, but update this plugin before you start or release here.",
  "autostart-branch": "Sign-in start was set up on {branch}, but this checkout is on {current}. Switch back, or turn sign-in start off and on again.",
  "autostart-missing": "Sign-in start is not set up for this checkout.",
  "autostart-windows": "Sign-in start is available on Windows only.",
  "autostart-token": "Sign-in start needs a connected device. Run /harness:init or $harness-init to connect this device first.",
  "autostart-failed": "Windows refused the sign-in task. Nothing was changed.",
  "corrupt-state": "Watch state is unreadable or inconsistent. Stop all related tasks before removing it.",
  "guard-busy": "Watch state is busy. Stop related tasks before recovering an abandoned guard.",
};
export const START_LINES = {
  started: "Background runner started on {host} for {branch}.",
  logs: "Run logs: {logs}",
  stop: "Stop it with /harness:background stop.",
  edit: "The runner works in this checkout on {branch}. Pause it on the Stagekeeper Board before you edit files here.",
  allowlist: "Auto mode is not available here, so the runner runs only the commands on its allow list.",
};
export const RELEASE_LINES = {
  process: "The runner that started {startedAt} has no process left.",
  unsettled: "Its last run did not finish cleanly.",
  files: "Uncommitted changes: {files}.",
  log: "Run log: {log}",
  released: "Released this checkout. A runner can start here again.",
  check: "Check the uncommitted changes from its last run before you start.",
};

const fill = (text, values = {}) => text.replace(/\{(\w+)\}/g, (match, key) => (Object.hasOwn(values, key) ? String(values[key]) : match));
const forClient = (text, client) => (client === "codex" ? text.replaceAll("/harness:background", "$harness-background") : text);
class Refusal extends Error {
  constructor(code, values = {}, client = "claude") {
    super(forClient(fill(REASONS[code], values), client));
    this.code = code;
  }
}
const refuse = (code, values, client) => { throw new Refusal(code, values, client); };
const nonempty = value => typeof value === "string" && value.trim().length > 0;
const hash = value => createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();

function parseArguments(argv) {
  const ops = new Set(["preflight", "start", "run", "stop", "status", "release", "autostart-on", "autostart-off"]);
  const values = new Set(["root", "server", "client", "propose", "session", "interval", "run-limit"]);
  const flags = new Set([...ops, "takeover", "from-autostart"]);
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].startsWith("--") ? argv[i].slice(2) : "";
    if (Object.hasOwn(options, name) || (!values.has(name) && !flags.has(name))) refuse("invalid-arguments");
    if (flags.has(name)) options[name] = true;
    else {
      const value = argv[++i];
      if (!nonempty(value) || value.startsWith("--")) refuse("invalid-arguments");
      options[name] = value;
    }
  }
  const selected = [...ops].filter(op => options[op]);
  if (selected.length !== 1) refuse("invalid-arguments");
  const op = selected[0];
  if (options.client !== undefined && !["claude", "codex"].includes(options.client)) refuse("invalid-arguments");
  if (options.client !== undefined && !["preflight", "start", "run"].includes(op)) refuse("invalid-arguments");
  if (options.client === "codex" && options["from-autostart"]) refuse("invalid-arguments");
  if (options.client === "codex" && !supportsCodexPlatform()) refuse("codex-platform");
  if (options.client === "codex" && process.platform === "darwin") { try { installedRoleRuntime(); } catch { refuse("codex-runtime"); } }
  const needsPropose = op === "start" || op === "autostart-on";
  if (needsPropose !== ["yes", "no"].includes(options.propose) || (!needsPropose && options.propose)) refuse("invalid-arguments");
  if (op === "run" && !options.session) refuse("invalid-arguments");
  if (options.session && !["run", "release"].includes(op)) refuse("invalid-arguments");
  if (options.takeover && op !== "start") refuse("invalid-arguments");
  if (options["from-autostart"] && op !== "start") refuse("invalid-arguments");
  const timing = (name, fallback, unit) => {
    if (options[name] === undefined) return fallback;
    const value = Number(options[name]);
    if (!Number.isFinite(value) || value <= 0 || !["start", "run"].includes(op)) refuse("invalid-arguments");
    return value * unit;
  };
  return { ...options, op, root: options.root ?? ".", interval: timing("interval", INTERVAL_MS, 1000), runLimit: timing("run-limit", RUN_LIMIT_MS, 60_000) };
}

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
}

function headBranch(root) {
  const head = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  return head === "HEAD" ? null : head;
}

function treeState(root) {
  const branch = headBranch(root);
  const current = branch ?? git(root, ["rev-parse", "--short=7", "HEAD"]).trim();
  const dirty = porcelainPaths(git(root, ["--no-optional-locks", "status", "--porcelain", "-z"]));
  return { branch, current, dirty };
}

function pushUrlRemotes(root) {
  let output;
  try { output = git(root, ["config", "--get-regexp", "^remote\\..*\\.pushurl$"]); }
  catch (error) { if (error.status === 1) return []; throw error; }
  return [...new Set(output.split(/\r?\n/).filter(Boolean).map(line => line.split(" ")[0].replace(/^remote\./, "").replace(/\.pushurl$/, "")))];
}

function claudeCommand() {
  const fake = process.env.STAGEKEEPER_TEST_CLAUDE;
  if (fake) return { command: process.execPath, prefix: [fake] };
  try { return { command: claudeExecutable(), prefix: [] }; }
  catch (error) { if (error.code !== "ENOENT") throw error; refuse("no-claude"); }
}

const powershell = () => path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

function spawnClaude({ root, args, env, claude, requestFile, onLine, log }) {
  let child;
  if (process.platform === "win32") {
    writeFileSync(requestFile, JSON.stringify({ resident: process.pid, cwd: root, executable: claude.command,
      arguments: [...claude.prefix, ...args].map(quoteWindowsArgument).join(" ") }));
    child = spawn(powershell(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
      path.join(PLUGIN_ROOT, "runtime", "windows", "job-launch.ps1"), "-RequestPath", requestFile],
    { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  } else {
    child = spawn(claude.command, [...claude.prefix, ...args], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  }
  let pending = "";
  child.stdout.on("data", chunk => {
    log?.write(chunk);
    pending += chunk.toString("utf8");
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) if (line.trim()) onLine(line);
  });
  const stderr = [];
  child.stderr.on("data", chunk => { if (stderr.length < 64) stderr.push(chunk); });
  const done = new Promise(resolve => {
    child.on("error", () => resolve({ exitCode: -1, stderr: Buffer.concat(stderr).toString("utf8") }));
    child.on("close", code => {
      if (pending.trim()) onLine(pending);
      resolve({ exitCode: code ?? -1, stderr: Buffer.concat(stderr).toString("utf8") });
    });
  });
  const end = () => {
    try {
      if (process.platform === "win32") child.kill();
      else process.kill(-child.pid, "SIGKILL");
    } catch {   }
  };
  return { child, done, end };
}

async function probePermission(root, settings, env, directory) {
  const claude = claudeCommand();
  const run = { permissionMode: null };
  let started;
  const probe = spawnClaude({ root, env, claude, requestFile: path.join(directory, "probe.launch.json"),
    args: ["-p", "Reply with OK.", "--permission-mode", "auto", "--settings", settings,
      "--disallowedTools", "Bash(git push:*)", "PowerShell(git push*)", APPROVAL_SERVER_RULE, "--output-format", "stream-json", "--verbose"],
    onLine: line => { readStreamLine(line, run); if (run.permissionMode) started?.end(); } });
  started = probe;
  if (run.permissionMode) probe.end();
  const timer = setTimeout(() => probe.end(), PROBE_LIMIT);
  await probe.done;
  clearTimeout(timer);
  try { unlinkSync(path.join(directory, "probe.launch.json")); } catch {   }
  if (!run.permissionMode) refuse("claude-failed");
  return run.permissionMode === "auto" ? "auto" : "allowlist";
}

function notify(directory, notice) {
  backgroundLog(directory, `notice ${notice.kind}: ${notice.title} — ${notice.body}`);
  const file = process.env.STAGEKEEPER_TEST_NOTIFY_FILE;
  if (file) { appendFileSync(file, JSON.stringify(notice) + "\n"); return Promise.resolve(); }
  if (process.platform !== "win32") return Promise.resolve();
  const child = spawn(powershell(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    path.join(PLUGIN_ROOT, "runtime", "windows", "notify.ps1"), "-Title", notice.title, "-Body", notice.body],
  { stdio: "ignore", windowsHide: true });
  return new Promise(resolve => {
    const timer = setTimeout(resolve, 15_000);
    const settle = failed => { clearTimeout(timer); if (failed) backgroundLog(directory, "notice failed"); resolve(); };
    child.on("error", () => settle(true));
    child.on("close", code => settle(code !== 0));
  });
}

function backgroundLog(directory, line) {
  try {
    mkdirSync(directory, { recursive: true });
    const file = path.join(directory, "background.log");
    if (existsSync(file) && statSync(file).size > BACKGROUND_LOG_MAX) renameSync(file, file + ".1");
    appendFileSync(file, `${now()} ${line}\n`);
  } catch {   }
}

const statusFile = directory => path.join(directory, "background.json");
const autostartFile = directory => path.join(directory, "autostart.json");
const runsDirectory = directory => path.join(directory, "runs");
const settingsFile = directory => path.join(directory, "background-settings.json");
function readOptional(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") backgroundLog(path.dirname(file), JSON.stringify({ event: "state-diagnostic", ...stateDiagnostic("read-json", file, error) }));
    return null;
  }
}

function recordStateFailure(directory, operation, error) {
  backgroundLog(directory, JSON.stringify({ event: "state-diagnostic", operation, ...readStateDiagnostic(error) }));
}

function pruneRuns(runs) {
  const names = readdirSync(runs).filter(name => name.endsWith(".jsonl")).sort();
  for (const name of names.slice(0, Math.max(0, names.length - RUN_LOG_KEEP))) {
    const id = name.slice(0, -".jsonl".length);
    for (const suffix of [".jsonl", ".meta.json", ".stderr.txt", ".launch.json"]) {
      try { unlinkSync(path.join(runs, id + suffix)); } catch {   }
    }
  }
}

function connection(root, options) {
  const resolved = resolveConnection({ server: options.server });
  if (!parseBearer(`Bearer ${resolved.token}`)) refuse("invalid-token");
  let input;
  try {
    input = connectionInput(root, { client: options.client ?? "claude", server: options.server, connection: resolved });
    if (input.client === "claude") input.runbook = checkoutRunbookVersion(root);
  } catch { refuse(options.client === "codex" ? "codex-config" : "invalid-config"); }
  return input;
}

function processProbe() {
  const injected = process.env.STAGEKEEPER_TEST_PROCESS_STARTS;
  if (!injected) return {};
  let starts;
  try { starts = new Map(Object.entries(JSON.parse(injected)).map(([pid, at]) => [Number(pid), Date.parse(at)])); } catch { starts = new Map(); }
  return { platform: "win32", starts: () => starts };
}
const replacedIn = lock => (lock.mode === "resident" ? replacedProcesses([...(lock.poller ? [lock.poller] : []), ...recordedChildren(lock)], processProbe()) : new Set());

function processLeft(lock, replaced) {
  const runner = lock.poller === null ? Date.now() - Date.parse(lock.startedAt) <= START_SETTLE : recordAlive(lock.poller, replaced);
  return runner || recordedChildren(lock).some(child => recordAlive(child, replaced));
}

const heldResident = (state, replaced) => state.lock.mode === "resident" && !processLeft(state.lock, replaced) && !staleResident(state);
const occupied = (state, client, replaced) => refuse(heldResident(state, replaced) ? "held" : "locked", { startedAt: state.lock.startedAt }, client);

async function startChecks(location, files, options) {
  const input = connection(location.root, options);
  const tree = treeState(location.root);
  if (options["from-autostart"]) {
    const autostart = readOptional(autostartFile(files.directory));
    if (!autostart) refuse("autostart-missing");
    if (tree.branch !== autostart.branch) refuse("autostart-branch", { branch: autostart.branch, current: tree.current });
  }
  if (!tree.branch) refuse("detached");
  if (tree.dirty.length > 0) refuse("dirty", { files: fileList(tree.dirty) });
  const remotes = pushUrlRemotes(location.root);
  if (remotes.length > 0) refuse("push-url", { remote: remotes[0] });
  const previous = await inspectResidentStart(files, runnerHost());
  if (previous && !previous.stale) occupied(previous.state, input.client, replacedIn(previous.state.lock));
  if (input.client === "codex") { codexExecutable(); await verifyCodexSupport(input); }
  else claudeCommand();
  let identity;
  for (let failures = 0;;) {
    try { identity = await verifyProject(input); break; }
    catch (error) {
      if (/identity mismatch/i.test(error?.message ?? "")) refuse("identity-mismatch");
      if (++failures >= 5) refuse("request-failed");
      await delay(1000 * failures);
    }
  }
  return { input, tree, identity, previous };
}

const runnerTarget = input => ({ server: input.server, token: input.token, project: input.config.project.slug, client: input.client,
  explicitLoopbackServer: input.explicitLoopbackServer });
const credentialTarget = input => ({ server: input.server, token: input.token, explicitLoopbackServer: input.explicitLoopbackServer });

function launchEnvironment(input, overrides = {}) {
  const env = pushBlockedEnv({ ...process.env, HARNESS_SERVER: input.server, ...overrides });
  if (!input.explicitLoopbackServer) delete env.STAGEKEEPER_LOCAL_OPERATIONS;
  return env;
}

async function probeEnvironment(input, env) {
  let credential;
  try { credential = await requestRunnerCredential(credentialTarget(input)); }
  catch { refuse("runner-credential"); }
  return delegatedEnvironment(env, credential, input.binding.tokenHash);
}

async function retryingRunnerCall(target, payload) {
  let result;
  for (let failures = 0;;) {
    result = await runnerCallWithin(target, payload, REQUEST_TIMEOUT);
    if (result.kind !== "transient" || ++failures >= 5) break;
    await delay(Math.min(Math.max(1000 * failures, result.retryAfter), 10_000));
  }
  return result;
}

async function start(location, files, options) {
  const { input, tree, previous } = await startChecks(location, files, options);
  const directory = files.directory;
  mkdirSync(runsDirectory(directory), { recursive: true });
  const settings = settingsFile(directory);
  if (input.client === "claude") writeFileSync(settings, JSON.stringify(backgroundSettings(input.config), null, 2) + "\n");
  const env = launchEnvironment(input);
  const permission = input.client === "codex" ? "scoped" : await probePermission(location.root, settings, await probeEnvironment(input, env), directory);
  const session = randomUUID();
  const host = runnerHost();
  await withGuard(files, () => {
    const state = readState(files);
    if (state && !canReclaimResident(previous, state)) occupied(state, input.client);
    if (state) clearState(files);
    atomicWrite(files.policy, { schemaVersion: 1, session, commit: true, propose: options.propose === "yes" });
    if (existsSync(path.join(input.binding.root, "harness.init.guard"))) throw new Error("Template init is in progress");
    atomicWrite(files.lock, residentLock({ session, binding: input.binding, client: input.client, host, at: now() }));
  });
  const autostart = input.client === "claude" && existsSync(autostartFile(directory));
  const result = await retryingRunnerCall(runnerTarget(input), { op: "start", session, mode: "resident", host, branch: tree.branch, permission, autostart,
    ...(options.takeover ? { takeover: true } : {}) });
  if (result.kind !== "ok") {
    await withGuard(files, () => { if (readState(files)?.lock.id === session) clearState(files); });
    if (result.kind === "busy") refuse("busy", { host: result.holder.host, time: result.holder.seenAt });
    if (result.kind === "plan") refuse(input.client === "codex" ? "codex-plan" : "plan");
    if (result.kind === "missing" || (input.client === "codex" && result.kind === "refused")) refuse(input.client === "codex" ? "codex-route" : "no-route");
    if (result.kind === "transient") refuse("request-failed");
    refuse("request-failed");
  }
  atomicWrite(statusFile(directory), { schemaVersion: 1, session, client: input.client, host, branch: tree.branch, permission, propose: options.propose === "yes",
    autostart, state: "starting", startedAt: now(), updatedAt: now() });
  const out = openSync(path.join(directory, "background.log"), "a");
  const resident = spawn(process.execPath, [SELF, "--run", "--root", location.root, "--session", session,
    ...(input.client === "codex" ? ["--client", "codex"] : []),
    ...(options.server ? ["--server", options.server] : []),
    ...(options.interval !== INTERVAL_MS ? ["--interval", String(options.interval / 1000)] : []),
    ...(options.runLimit !== RUN_LIMIT_MS ? ["--run-limit", String(options.runLimit / 60_000)] : [])],
  { detached: true, stdio: ["ignore", out, out], windowsHide: true, env: process.env });
  resident.unref();
  const expires = performance.now() + START_WAIT;
  const exited = async () => {
    await withGuard(files, () => {
      const state = readState(files);
      if (state?.lock.id === session && state.lock.poller === null) clearState(files);
    }).catch(() => {});
    await runnerCallWithin(runnerTarget(input),
      { op: "stop", session, reason: "error" }, REQUEST_TIMEOUT);
    refuse("runner-exited", { log: path.join(directory, "background.log") });
  };
  while (performance.now() < expires) {
    const state = await readStateWithGuard(files);
    if (state?.lock.id !== session) await exited();
    if (state.lock.poller) {
      const lines = [START_LINES.started, START_LINES.logs, START_LINES.stop, START_LINES.edit, ...(permission === "allowlist" ? [START_LINES.allowlist] : [])]
        .map(line => line.replaceAll("{host}", host).replaceAll("{branch}", tree.branch).replaceAll("{logs}", input.client === "codex" ? path.join(directory, "background.log") : runsDirectory(directory)));
      for (const line of lines) process.stdout.write(forClient(line, input.client) + "\n");
      return { event: "started", session, host, branch: tree.branch, permission };
    }
    await delay(200);
  }
  await exited();
}

async function stop(files) {
  if (!existsSync(files.directory)) return { event: "error", code: "not-running", reason: REASONS["not-running"] };
  let stopped = null, replaced;
  try {
    const before = await readStateWithGuard(files);
    if (before) replaced = replacedIn(before.lock);
  } catch (error) { if (!(error instanceof NewerState)) throw error; }
  const event = await withGuard(files, () => {
    let state;
    try { state = readState(files); }
    catch (error) {
      if (!(error instanceof NewerState) || error.session === null) throw error;
      writeStopRequest(files, error.session);
      return { event: "stopping", session: error.session };
    }
    if (state === null || state.lock.mode !== "resident") return { event: "error", code: "not-running", reason: REASONS["not-running"] };
    if (staleResident(state)) {
      stopped = state.lock;
      clearState(files);
      return { event: "stopped", session: state.lock.id };
    }
    if (heldResident(state, replaced)) refuse("held", { startedAt: state.lock.startedAt }, state.lock.client);
    state.lock.lifecycle = "stopping";
    atomicWrite(files.lock, state.lock);
    writeStopRequest(files, state.lock.id);
    return { event: "stopping", session: state.lock.id };
  });
  if (stopped) await stopRunnerLease(stopped);
  return event;
}

async function stopRunnerLease(lock) {
  const { token } = resolveConnection({ server: lock.binding.server });
  if (!nonempty(token)) return;
  await reportStop({ server: lock.binding.server, token, project: lock.binding.project, client: lock.client, explicitLoopbackServer: false },
    lock.id, "owner");
}

async function reportStop(target, session, reason) {
  for (let attempt = 1; ; attempt++) {
    const started = performance.now();
    const result = await runnerCallWithin(target, { op: "stop", session, reason }, REQUEST_TIMEOUT);
    if (result.kind !== "transient" || attempt === STOP_ATTEMPTS || performance.now() - started > STOP_QUICK_FAILURE) return result;
    await delay(STOP_RETRY_DELAY);
  }
}

function lastRunLog(directory, client) {
  if (client === "codex") return path.join(directory, "background.log");
  const runs = runsDirectory(directory);
  const latest = existsSync(runs) ? readdirSync(runs).filter(name => name.endsWith(".jsonl")).sort().at(-1) : undefined;
  return latest ? path.join(runs, latest) : runs;
}

async function release(location, files, options) {
  const state = existsSync(files.directory) ? await readStateWithGuard(files) : null;
  if (state === null || state.lock.mode !== "resident") return { event: "error", code: "not-running", reason: REASONS["not-running"] };
  const client = state.lock.client ?? "claude";
  const replaced = replacedIn(state.lock);
  if (processLeft(state.lock, replaced)) refuse("still-running", {}, client);
  const dirty = treeState(location.root).dirty;
  const print = lines => { for (const line of lines) process.stdout.write(forClient(line, client) + "\n"); };
  if (!options.session) {
    const values = { startedAt: state.lock.startedAt, files: fileList(dirty), log: lastRunLog(files.directory, client) };
    print([RELEASE_LINES.process, ...(state.lock.unsettled ? [RELEASE_LINES.unsettled] : []), ...(dirty.length ? [RELEASE_LINES.files] : []), RELEASE_LINES.log]
      .map(line => fill(line, values)));
    return { event: "release-check", session: state.lock.id, client, startedAt: state.lock.startedAt, unsettled: state.lock.unsettled === true, files: dirty };
  }
  await requestStop(files, options.session);
  await recoverMacosCommands(files, options.session);
  const released = await withGuard(files, () => {
    const current = readState(files);
    if (current?.lock.id !== options.session) refuse("release-changed", {}, client);
    if (processLeft(current.lock, replaced)) refuse("still-running", {}, client);
    if (recordedChildren(current.lock).some(child => child.sandbox)) refuse("held", {}, client);
    clearState(files);
    return current.lock;
  });
  backgroundLog(files.directory, `runner ${released.id} released by the owner`);
  const saved = readOptional(statusFile(files.directory));
  if (saved?.session === released.id) atomicWrite(statusFile(files.directory), { ...saved, state: "stopped", stopReason: "owner", updatedAt: now() });
  await stopRunnerLease(released);
  print([RELEASE_LINES.released, ...(dirty.length ? [RELEASE_LINES.check] : [])]);
  return { event: "released", session: released.id, files: dirty };
}

async function status(files) {
  const directory = files.directory;
  let state, newer = null;
  try { state = await readStateWithGuard(files); }
  catch (error) {
    if (error instanceof NewerState) newer = error;
    else recordStateFailure(directory, "status", error);
    state = null;
  }
  const saved = readOptional(statusFile(directory));
  const autostart = readOptional(autostartFile(directory));
  const replaced = state ? replacedIn(state.lock) : new Set();
  const running = state?.lock.mode === "resident" && state.lock.poller !== null && recordAlive(state.lock.poller, replaced);
  const limitedUntil = running && typeof saved?.limitedUntil === "string" && Date.parse(saved.limitedUntil) > Date.now() ? saved.limitedUntil : null;
  return { event: "status", running, limitedUntil, held: state !== null && heldResident(state, replaced), newer: newer !== null,
    client: state?.lock.client ?? newer?.client ?? saved?.client ?? "claude", session: state?.lock.mode === "resident" ? state.lock.id : newer?.session ?? null,
    lifecycle: state?.lock.mode === "resident" ? state.lock.lifecycle : null,
    otherSession: state && state.lock.mode !== "resident" ? state.lock.mode ?? "watch" : null,
    host: saved?.host ?? null, branch: saved?.branch ?? null, permission: saved?.permission ?? null, state: saved?.state ?? null,
    waitReason: saved?.waitReason ?? null, waitFiles: saved?.waitFiles ?? [], interrupted: saved?.interrupted ?? null,
    lastResult: saved?.lastResult ?? null, lastLog: saved?.lastLog ?? null, stopReason: saved?.stopReason ?? null,
    logs: (state?.lock.client ?? saved?.client) === "codex" ? path.join(directory, "background.log") : runsDirectory(directory),
    autostart: autostart ? { registered: true, branch: autostart.branch, propose: autostart.propose, pluginMatches: autostart.pluginRoot === PLUGIN_ROOT } : { registered: false } };
}

const SIGNIN_CODES = { dirty: "dirty", "autostart-branch": "autostart-branch", detached: "detached", "push-url": "push-url", locked: "checkout-in-use",
  held: "checkout-in-use", "newer-state": "checkout-in-use" };
const SIGNIN_UNREPORTED = new Set(["invalid-arguments", "invalid-config", "invalid-token", "identity-mismatch", "busy", "plan",
  "no-route", "autostart-missing"]);

async function reportAutostart(root, options, payload) {
  let input;
  try { input = connection(root, options); } catch { return false; }
  const result = await retryingRunnerCall(runnerTarget(input), { op: "autostart", session: randomUUID(), host: runnerHost(), ...payload });
  return result.kind === "ok";
}

function autostartTask(root) { return `Stagekeeper runner ${hash(root).slice(0, 8)}`; }

function autostartScript(args) {
  const output = execFileSync(powershell(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    path.join(PLUGIN_ROOT, "runtime", "windows", "autostart.ps1"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  return JSON.parse(output.trim().split(/\r?\n/).pop());
}

async function autostartOn(location, files, options) {
  if (process.platform !== "win32") refuse("autostart-windows");
  if (!readStoredConnection().token) refuse("autostart-token");
  const tree = treeState(location.root);
  if (!tree.branch) refuse("detached");
  const conhost = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "conhost.exe");
  const argument = ["--headless", powershell(), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    path.join(PLUGIN_ROOT, "bin", "harness.ps1"), "background", "--start", "--from-autostart", "--root", location.root,
    "--propose", options.propose, ...(options.server ? ["--server", options.server] : [])].map(quoteWindowsArgument).join(" ");
  const task = autostartTask(location.root);
  let result;
  try { result = autostartScript(["-Action", "register", "-TaskName", task, "-Execute", conhost, "-Argument", argument]); }
  catch { refuse("autostart-failed"); }
  if (result?.ok !== true) refuse("autostart-failed");
  mkdirSync(files.directory, { recursive: true });
  atomicWrite(autostartFile(files.directory), { schemaVersion: 1, task, pluginRoot: PLUGIN_ROOT, root: location.root, branch: tree.branch,
    propose: options.propose, server: options.server ?? null, registeredAt: now() });
  if (!await reportAutostart(location.root, options, { state: "on", branch: tree.branch })) backgroundLog(files.directory, "sign-in start on: not reported");
  return { event: "autostart", registered: true, branch: tree.branch };
}

async function autostartOff(location, files, options) {
  if (process.platform !== "win32") refuse("autostart-windows");
  const registered = readOptional(autostartFile(files.directory));
  let result;
  try { result = autostartScript(["-Action", "unregister", "-TaskName", autostartTask(location.root)]); }
  catch { refuse("autostart-failed"); }
  if (result?.ok !== true) refuse("autostart-failed");
  try { unlinkSync(autostartFile(files.directory)); } catch {   }
  if (!await reportAutostart(location.root, { server: options.server ?? registered?.server ?? undefined }, { state: "off" })) {
    backgroundLog(files.directory, "sign-in start off: not reported");
  }
  return { event: "autostart", registered: false };
}

async function resident(location, files, options) {
  const directory = files.directory;
  const session = options.session;
  const log = line => backgroundLog(directory, line);
  const saved = readOptional(statusFile(directory));
  if (saved?.session !== session) return { event: "error", code: "corrupt-state", reason: REASONS["corrupt-state"] };
  const input = connection(location.root, options);
  const target = runnerTarget(input);
  const nonce = randomUUID();
  const poller = { pid: process.pid, nonce };
  const ownsPoller = state => state?.lock.id === session && (input.client !== "codex"
    || (state.lock.poller?.pid === poller.pid && state.lock.poller?.nonce === poller.nonce));
  const monotonicNow = () => performance.now();
  await withGuard(files, () => {
    const state = readState(files);
    if (state?.lock.id !== session || state.lock.mode !== "resident" || !matchesBinding(state.lock.binding, input.binding)) refuse("corrupt-state");
    if ((state.lock.client ?? "claude") !== input.client || (saved.client ?? "claude") !== input.client) refuse("corrupt-state");
    if (state.lock.poller && isAlive(state.lock.poller.pid)) refuse("locked", { startedAt: state.lock.startedAt });
    state.lock.poller = { ...poller, at: now() };
    state.lock.seenAt = now();
    atomicWrite(files.lock, state.lock);
  });
  const env = launchEnvironment(input, { CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0" });
  const credential = credentialKeeper(credentialTarget(input), { runLimit: options.runLimit, log });
  let childEnv = null;
  const prepareRun = async () => {
    childEnv = null;
    try { childEnv = delegatedEnvironment(env, await credential(), input.binding.tokenHash); return null; }
    catch (error) { log(`runner credential failed: ${error?.message ?? error}`); return "runner-credential"; }
  };
  const settings = settingsFile(directory);
  const claude = input.client === "claude" ? claudeCommand() : null;
  const status = { ...saved, pid: process.pid };
  const save = values => { Object.assign(status, values, { updatedAt: now() }); atomicWrite(statusFile(directory), status); };
  save({ state: "idle", limitedUntil: null });
  const lifecycle = async () => {
    try {
      const state = await readStateWithGuard(files);
      if (!ownsPoller(state)) return "gone";
      return lifecycleOf(state) === "stopping" ? "stopping" : "active";
    } catch (error) { recordStateFailure(directory, "lifecycle", error); return "gone"; }
  };
  let execution;
  const beat = async payload => {
    try {
      const owned = await withGuard(files, () => {
        const state = readState(files);
        if (!ownsPoller(state)) return false;
        state.lock.seenAt = now();
        atomicWrite(files.lock, state.lock);
        return true;
      });
      if (!owned) {
        const result = { kind: "replaced" };
        execution?.observeLease?.(result);
        return result;
      }
    } catch (error) { recordStateFailure(directory, "beat", error); }
    const result = await runnerCallWithin(target, { op: "beat", session, ...payload }, REQUEST_TIMEOUT);
    execution?.observeLease?.(result);
    return result;
  };
  const startRun = () => {
    const id = new Date().toISOString().replace(/[-:.]/g, "");
    const runs = runsDirectory(directory);
    mkdirSync(runs, { recursive: true });
    const stream = createWriteStream(path.join(runs, `${id}.jsonl`));
    const run = { permissionMode: null, result: null };
    const startedAt = now();
    if (!childEnv) throw new Error("Runner credential required before a run");
    const child = spawnClaude({ root: location.root, env: childEnv, claude, requestFile: path.join(runs, `${id}.launch.json`), log: stream,
      args: runArguments({ session, permission: saved.permission, settings }), onLine: line => readStreamLine(line, run) });
    const owned = { pid: child.child.pid, nonce: randomUUID() };
    let endedFor = null;
    const end = reason => { if (endedFor) return; endedFor = reason; child.end(); };
    const registered = Number.isInteger(owned.pid)
      ? registerChild(files, session, input.binding, owned).catch(() => end("stop"))
      : Promise.resolve();
    const done = (async () => {
      const exit = await child.done;
      await registered;
      await new Promise(resolve => stream.end(resolve));
      await settleChild(files, session, owned);
      try { unlinkSync(path.join(runs, `${id}.launch.json`)); } catch {   }
      if (exit.stderr.trim()) writeFileSync(path.join(runs, `${id}.stderr.txt`), exit.stderr);
      const ending = { limited: run.limited === true, limitReset: run.limitReset ?? null, cutOff: run.cutOff === true };
      const meta = { startedAt, endedAt: now(), exitCode: exit.exitCode, permissionMode: run.permissionMode, result: run.result, endedFor, ...ending };
      meta.line = classifyRun({ ...meta }).line;
      writeFileSync(path.join(runs, `${id}.meta.json`), JSON.stringify(meta, null, 2) + "\n");
      pruneRuns(runs);
      log(`run ${id}: ${meta.line}`);
      return { exitCode: exit.exitCode, result: run.result, permissionMode: run.permissionMode, endedFor, ...ending, log: `${id}.jsonl` };
    })();
    log(`run ${id} started`);
    return { done, end };
  };
  execution = input.client === "codex"
    ? createCodexExecution({ input, files, session, branch: saved.branch, beat, poller, now: monotonicNow, runLimit: options.runLimit,
      record: event => log(JSON.stringify(event)) })
    : { start: startRun, classify: classifyRun, stopMode: "drain", prepare: prepareRun };
  const legacy = execution;
  let managedActive = false;
  execution = {
    get stopMode() { return managedActive ? "interrupt" : legacy.stopMode; },
    observeLease: result => legacy.observeLease?.(result),
    hasQaRecovery: () => !managedActive && legacy.hasQaRecovery?.() === true,
    cancelQaRecovery: () => legacy.cancelQaRecovery?.(),
    prepare: options => (options.target ? null : legacy.prepare?.(options) ?? null),
    start(options) {
      if (!options.target) { managedActive = false; return legacy.start(options); }
      managedActive = true;
      const controller = new AbortController();
      const done = runManagedPipelineStep(input, files, session, options.target, controller.signal, event => log(JSON.stringify(event)))
        .then(step => ({ managed: true, failed: step.diagnostic.outcome === "failed" }), () => ({ managed: true, failed: true }));
      return { done, end: async () => controller.abort() };
    },
    classify(result) {
      if (!result.managed) return legacy.classify(result);
      return { outcome: result.failed ? "error" : "success", line: result.failed ? "Model step needs attention." : "Model step finished." };
    },
  };
  let previousWaits = new Set();
  const deps = {
    lifecycle, beat, log, save, now: monotonicNow,
    sleep: (ms, signal) => delay(ms, undefined, { signal }).catch(() => {}),
    notify: notice => notify(directory, notice),
    overview: async () => {
      const view = await callTool({ ...input, modelCaller: modelCaller(session, input.client, "resident") }, "pipeline_next");
      const waits = new Set();
      for (const next of [view.head, ...view.items]) {
        if (!(next?.modelTarget?.wait || next?.action === "wait")) continue;
        const line = JSON.stringify(managedWait(next));
        waits.add(line);
        if (!previousWaits.has(line)) log(line);
      }
      previousWaits = waits;
      return actionableWork(view, { commit: true, propose: saved.propose === true });
    },
    tree: () => treeState(location.root),
    branch: () => headBranch(location.root),
    execution,
  };
  let reason;
  try {
    log(`runner ${session} started on ${saved.branch} (${saved.permission})`);
    reason = await runResident({ branch: saved.branch, interval: options.interval, runLimit: options.runLimit }, deps);
  } catch (error) {
    if (error?.code === "corrupt-state") recordStateFailure(directory, "run", error);
    log(`runner failed: ${error?.message ?? error}`);
    if (error instanceof ResidentRunUnsettled) {
      await withGuard(files, () => {
        const state = readState(files);
        if (!ownsPoller(state)) return;
        atomicWrite(files.lock, markUnsettled(state.lock));
        save({ state: "stopping", stopReason: "unsettled" });
      }).catch(error => recordStateFailure(directory, "unsettled", error));
      return { event: "stopping", session, code: error.code };
    }
    reason = "error";
  }
  return finish(files, { session, target, reason, save, log, directory, nonce });
}

const NOTICE_FOR = { stuck: "stuck", error: "error", plan: "plan", replaced: "replaced", missing: "missing", "runner-credential": "error" };
const SERVER_STOP_REASON = { "runner-credential": "error" };

async function finish(files, { session, target, reason, save, log, directory, nonce }) {
  log(`runner ${session} stopping: ${reason}`);
  const ownsState = state => state.lock.id === session && state.lock.poller?.pid === process.pid && state.lock.poller?.nonce === nonce;
  const replaced = { event: "stopped", session, reason: "replaced" };
  const settled = await withGuard(files, () => {
    const state = readState(files);
    if (target.client === "codex" && state && !ownsState(state)) return replaced;
    if (state?.lock.id !== session) return true;
    if (!ownsState(state) || recordedChildren(state.lock).length || state.lock.unsettled) {
      atomicWrite(files.lock, markUnsettled(state.lock)); return false;
    }
    return true;
  }).catch(error => { recordStateFailure(directory, "settle", error); return false; });
  if (settled === replaced) return replaced;
  if (!settled) { save({ state: "stopping", stopReason: "unsettled" }); return { event: "stopping", session, code: "resident-run-unsettled" }; }
  const reported = SERVER_STOP_REASON[reason] ?? reason;
  if (["owner", "stuck", "error", "plan"].includes(reported)) {
    const stop = await reportStop(target, session, reported);
    if (stop.kind === "transient") log(`runner ${session} could not report its stop to the server`);
  }
  const cleared = await withGuard(files, () => {
    const state = readState(files);
    if (target.client === "codex" && state && !ownsState(state)) return replaced;
    if (state?.lock.id !== session) return true;
    if (!ownsState(state) || recordedChildren(state.lock).length || state.lock.unsettled) return false;
    save({ state: "stopped", stopReason: reason });
    clearState(files); return true;
  }).catch(error => { recordStateFailure(directory, "clear", error); return false; });
  if (cleared === replaced) return replaced;
  if (!cleared) { save({ state: "stopping", stopReason: "unsettled" }); return { event: "stopping", session, code: "resident-run-unsettled" }; }
  if (NOTICE_FOR[reason]) {
    const notice = fillNotice(NOTICE_FOR[reason]);
    notice.body = forClient(notice.body, target.client);
    await notify(directory, notice);
  }
  return { event: "stopped", session, reason };
}

async function main() {
  let options;
  let event;
  let directory = null;
  let root = null;
  try {
    options = parseArguments(process.argv.slice(2));
    const location = gitRoot(options.root);
    const files = { ...stateFiles(location.directory), directory: location.directory };
    directory = location.directory;
    root = location.root;
    if (options.op === "preflight") {
      const { tree } = await startChecks(location, files, options);
      event = { event: "ready", host: runnerHost(), branch: tree.branch, autostart: existsSync(autostartFile(directory)) };
    } else if (options.op === "start") event = await start(location, files, options);
    else if (options.op === "run") event = await resident(location, files, options);
    else if (options.op === "stop") event = await stop(files);
    else if (options.op === "status") event = await status(files);
    else if (options.op === "release") event = await release(location, files, options);
    else if (options.op === "autostart-on") event = await autostartOn(location, files, options);
    else event = await autostartOff(location, files, options);
  } catch (error) {
    const code = error instanceof Refusal ? error.code : error?.code && REASONS[error.code] ? error.code : "corrupt-state";
    const reason = error instanceof Refusal ? error.message : REASONS[code];
    event = { event: "error", code, reason };
    if (code === "corrupt-state" && directory) recordStateFailure(directory, options.op, error);
    if (options?.["from-autostart"] && directory) {
      await notify(directory, fillNotice("startRefused", { reason }));
      const registered = readOptional(autostartFile(directory));
      if (root && registered?.branch && !SIGNIN_UNREPORTED.has(code)) {
        const payload = { state: "refused", branch: registered.branch, code: Object.hasOwn(SIGNIN_CODES, code) ? SIGNIN_CODES[code] : "other" };
        if (!await reportAutostart(root, options, payload)) backgroundLog(directory, `sign-in start refusal not reported: ${code}`);
      }
    }
    if (options?.op === "start" && directory) backgroundLog(directory, `start refused: ${code}`);
  }
  if (event.event === "error" && event.reason) process.stdout.write(event.reason + "\n");
  process.stdout.write(JSON.stringify(event) + "\n");
  process.exitCode = event.event === "error" ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) void main();
