import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { STUCK_AFTER } from "./execution/watch.mjs";
import { isRunbookVersion } from "../lib/templates/runbook.mjs";
import { atomicWrite as atomicText, safeTarget, windowsTransient } from "./file-ownership.mjs";
import { stateDiagnostic } from "./state-diagnostics.mjs";
const REASONS = {
  "invalid-arguments": "Invalid watch arguments. Check the mode, required values, and positive timing limits.",
  "invalid-config": "Watch configuration is invalid. Run /harness:init and start again.",
  "invalid-token": "This device is not connected to Stagekeeper. Run /harness:init or $harness-init to connect it.",
  "missing-project": "A user token requires harness.json project.slug. Run /harness:init.",
  "identity-mismatch": "This token does not match the configured repository. Stop and reconnect with /harness:init.",
  "binding-changed": "The checkout, server, or configuration changed. Stop and start a new watch.",
  "corrupt-state": "Watch state is unreadable or inconsistent. Stop all related tasks before removing it.",
  "guard-busy": "Watch state is busy. Stop related tasks before recovering an abandoned guard.",
  "poller-active": "A watcher is already running for this session.",
  "protocol-error": "Unexpected MCP response. Update the compatible plugin and server before restarting.",
  "request-failed": "Five consecutive watch requests failed. Resolve the server or connection error before restarting.",
  "newer-state": "A newer Stagekeeper plugin holds this checkout. You can stop it from here, but update this plugin before you start or release here.",
};

const GUARD_LIMIT = 5000;
const exhaustedLockWrites = new WeakMap();
const guardOwnerWriteDiagnostics = new WeakMap();
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = value => typeof value === "string" && value.trim().length > 0;
const fail = (code, reason, diagnostic) => { throw new WatchFailure(code, reason, diagnostic); };
export class WatchFailure extends Error {
  constructor(code, reason = REASONS[code], diagnostic) { super(reason); this.code = code; if (diagnostic) this.diagnostic = diagnostic; }
}
export class NewerState extends WatchFailure {
  constructor(lock) {
    super("newer-state");
    this.session = nonempty(lock?.id) ? lock.id : null;
    this.client = ["claude", "codex"].includes(lock?.client) ? lock.client : null;
  }
}
const newerThanKnown = (value, maximum = 1) => isObject(value) && Number.isInteger(value.schemaVersion) && value.schemaVersion > maximum;
export class Interrupted extends Error {
  constructor(event) { super(event.event); this.event = event; }
}
export function gitRoot(input) {
  try {
    const git = (...args) => execFileSync("git", ["-C", input, "rev-parse", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    if (git("--is-bare-repository") !== "false") fail("invalid-config");
    const root = realpathSync(git("--show-toplevel"));
    return { root, directory: path.join(realpathSync(path.resolve(input, git("--git-common-dir"))), "harness") };
  } catch { fail("invalid-config"); }
}

export function checkoutRunbookVersion(root) {
  const body = readFileSync(path.join(root, "CLAUDE.md"), "utf8");
  const start = "<!-- harness:runbook:start -->";
  const end = "<!-- harness:runbook:end -->";
  const starts = body.split(start).length - 1;
  const ends = body.split(end).length - 1;
  if (starts === 0 && ends === 0) return null;
  if (starts !== 1 || ends !== 1 || body.indexOf(start) >= body.indexOf(end)) fail("invalid-config");
  const managed = body.slice(body.indexOf(start) + start.length, body.indexOf(end));
  const versions = [];
  const prefixes = [...managed.matchAll(/This document is runbook version|\brunbook\s*:/g)];
  const declarations = [...managed.matchAll(/This document is runbook version\s+`([^`\r\n]*)`|\brunbook\s*:\s*"([^"\r\n]*)"/g)];
  if (prefixes.length !== declarations.length) fail("invalid-config");
  for (const match of declarations) {
    const value = match[1] ?? match[2];
    if (!isRunbookVersion(value)) fail("invalid-config");
    versions.push(value);
  }
  if (new Set(versions).size > 1) fail("invalid-config");
  return versions[0] ?? null;
}

export function stateFiles(directory) {
  return { policy: path.join(directory, "watch.json"), lock: path.join(directory, "watch.lock.json"), guard: path.join(directory, "watch.guard"),
    stop: path.join(directory, "watch.stop.json") };
}
function stopRequestSession(files) {
  if (!files.stop || !existsSync(files.stop)) return null;
  try {
    const request = JSON.parse(readFileSync(files.stop, "utf8"));
    return isObject(request) && request.schemaVersion === 1 && nonempty(request.session) ? request.session : null;
  } catch { return null; }
}
export function readJson(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch (error) { fail("corrupt-state", undefined, stateDiagnostic("read-json", file, error)); }
}
export function readState(files) {
  const directory = path.dirname(files.lock), common = path.dirname(directory);
  for (const file of [files.policy, files.lock, files.guard, files.stop].filter(Boolean)) safeTarget(common, path.relative(common, file));
  if (!existsSync(files.lock) && !existsSync(files.policy)) return null;
  const lock = readJson(files.lock);
  if (newerThanKnown(lock, 2)) throw new NewerState(lock);
  const policy = readJson(files.policy);
  if (newerThanKnown(policy)) throw new NewerState(lock);
  const binding = lock?.binding;
  const state = lock?.state;
  const poller = lock?.poller;
  const validTime = (value) => nonempty(value) && Number.isFinite(Date.parse(value));
  const validHash = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  if (!isObject(lock) || ![1, 2].includes(lock.schemaVersion) || !nonempty(lock.id)
    || !isObject(policy) || policy.schemaVersion !== 1 || policy.session !== lock.id
    || typeof policy.commit !== "boolean" || typeof policy.propose !== "boolean"
    || !isObject(binding) || !nonempty(binding.root) || !nonempty(binding.server)
    || !(binding.project === null || nonempty(binding.project)) || !validHash(binding.configHash) || !validHash(binding.tokenHash)
    || !validTime(lock.startedAt) || !validTime(lock.seenAt) || !isObject(state)
    || !(state.lastSignature === null || nonempty(state.lastSignature))
    || !Number.isInteger(state.repeats) || state.repeats < 0 || typeof state.stuck !== "boolean"
    || (state.lastSignature === null && (state.repeats !== 0 || state.stuck))
    || state.stuck !== (state.repeats >= STUCK_AFTER)
    || !(poller === null || (isObject(poller) && Number.isInteger(poller.pid) && poller.pid > 0 && nonempty(poller.nonce)))
    || (lock.client !== undefined && !["claude", "codex"].includes(lock.client))
    || (lock.mode !== undefined && !["watch", "foreground", "resident"].includes(lock.mode))
    || (lock.lifecycle !== undefined && !["active", "stopping"].includes(lock.lifecycle))
    || (lock.runnerLease !== undefined && typeof lock.runnerLease !== "boolean")
    || (lock.unsettled !== undefined && typeof lock.unsettled !== "boolean")
    || (lock.children !== undefined && (!Array.isArray(lock.children) || lock.children.some(child => !isObject(child) || !Number.isInteger(child.pid) || child.pid <= 0 || !nonempty(child.nonce)
      || child.sandbox !== undefined && (lock.schemaVersion !== 2 || !isObject(child.sandbox) || child.sandbox.kind !== "macos-seatbelt-v1" || !nonempty(child.sandbox.root) || !path.isAbsolute(child.sandbox.root)))))) fail("corrupt-state", undefined, stateDiagnostic("state-schema", files.lock));
  return { lock, policy, stopRequested: stopRequestSession(files) === lock.id };
}
export const lifecycleOf = state => (state.stopRequested || state.lock.lifecycle === "stopping" ? "stopping" : state.lock.lifecycle ?? "active");
export function atomicWrite(file, value) {
  try { atomicText(file, JSON.stringify(value) + "\n"); }
  catch (error) {
    const diagnostic = stateDiagnostic("state-write", file, error);
    const failure = new WatchFailure("corrupt-state", undefined, diagnostic);
    if (diagnostic.target === "lock" && diagnostic.systemCode === "ENOSPC") {
      try {
        if (value?.client === "codex" && isObject(value.binding)) exhaustedLockWrites.set(failure, { file, session: value.id, binding: { ...value.binding } });
      } catch { }
    }
    throw failure;
  }
}
export async function readStateWithGuard(files) {
  if (!existsSync(path.dirname(files.lock))) return null;
  return withGuard(files, () => readState(files));
}
function processPresence(pid) {
  try { process.kill(pid, 0); return "alive"; }
  catch (error) { return error.code === "ESRCH" ? "absent" : "unknown"; }
}
export function isAlive(pid) {
  return processPresence(pid) !== "absent";
}

export const PROCESS_START_LIMIT = 5000;
export const PROCESS_START_TOLERANCE = 2000;
const processStartCommand = pids => `Get-Process -Id ${pids.join(",")} -ErrorAction SilentlyContinue | ForEach-Object { try { '{0} {1}' -f $_.Id, $_.StartTime.ToUniversalTime().ToString('o') } catch {} }`;
function windowsProcessStarts(pids) {
  const result = spawnSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", processStartCommand(pids)],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: PROCESS_START_LIMIT, windowsHide: true });
  if (result.error || typeof result.stdout !== "string") return new Map();
  return new Map(result.stdout.split(/\r?\n/).map(line => line.trim().split(" ")).filter(parts => parts.length === 2)
    .map(([pid, start]) => [Number(pid), Date.parse(start)]).filter(([pid, start]) => Number.isInteger(pid) && Number.isFinite(start)));
}
const recordedAt = record => (typeof record.at === "string" && Number.isFinite(Date.parse(record.at)) ? Date.parse(record.at) : null);
export const recordKey = record => `${record.pid}:${record.nonce}`;
export function replacedProcesses(records, { platform = process.platform, starts = windowsProcessStarts } = {}) {
  if (platform !== "win32") return new Set();
  const dated = records.filter(record => recordedAt(record) !== null && record.pid !== process.pid && isAlive(record.pid));
  if (dated.length === 0) return new Set();
  let answer;
  try { answer = starts([...new Set(dated.map(record => record.pid))]); } catch { return new Set(); }
  return new Set(dated.filter(record => {
    const start = answer instanceof Map ? answer.get(record.pid) : undefined;
    return Number.isFinite(start) && start - recordedAt(record) > PROCESS_START_TOLERANCE;
  }).map(recordKey));
}
export const recordAlive = (record, replaced = new Set()) => record.pid !== process.pid && !replaced.has(recordKey(record)) && isAlive(record.pid);

export function readGuardOwnerWriteDiagnostic(error) {
  return guardOwnerWriteDiagnostics.get(error) ?? null;
}

export async function withGuard(files, action, expires = Infinity) {
  const directory = path.dirname(files.lock), common = path.dirname(directory);
  safeTarget(common, path.relative(common, files.guard));
  const nonce = randomUUID();
  const limit = Math.min(performance.now() + GUARD_LIMIT, expires);
  const ownerPath = path.join(files.guard, "owner.json");
  for (;;) {
    try { mkdirSync(files.guard); break; }
    catch (error) {
      const contended = error.code === "EEXIST";
      if (!contended && !windowsTransient(error)) fail("corrupt-state", undefined, stateDiagnostic("guard-create", files.guard, error));
      if (performance.now() >= expires) throw new Interrupted({ event: "idle" });
      if (performance.now() >= limit) fail(contended ? "guard-busy" : "corrupt-state", undefined, contended ? undefined : stateDiagnostic("guard-create", files.guard, error));
      await delay(Math.min(25, Math.max(1, limit - performance.now())));
    }
  }
  const identity = lstatSync(files.guard, { bigint: true });
  let ownerWrite;
  try {
    try {
      const record = JSON.stringify({ pid: process.pid, nonce });
      try { writeFileSync(ownerPath, record, { flag: "wx", mode: 0o600 }); }
      catch (error) {
        try {
          const { phase, target, systemCode } = stateDiagnostic("state-write", ownerPath, error);
          ownerWrite = Object.freeze({ phase, target, systemCode });
        } catch { }
        throw error;
      }
      return await action();
    } finally {
      if (existsSync(ownerPath)) await releaseGuard(files.guard, ownerPath, identity, nonce);
    }
  } catch (error) {
    try { if (ownerWrite && error instanceof Error) guardOwnerWriteDiagnostics.set(error, ownerWrite); } catch { }
    throw error;
  }
}
async function releaseGuard(guard, ownerPath, identity, nonce) {
  const deadline = performance.now() + GUARD_LIMIT;
  const retry = async operation => {
    for (;;) {
      try { return operation(); }
      catch (error) { if (!windowsTransient(error) || performance.now() >= deadline) throw error; await delay(25); }
    }
  };
  const sameGuard = () => { const current = lstatSync(guard, { bigint: true }); return !current.isSymbolicLink() && current.ino === identity.ino && current.dev === identity.dev; };
  if (!await retry(() => { const same = sameGuard(), owner = readJson(ownerPath); return same && owner.pid === process.pid && owner.nonce === nonce; })) return;
  await retry(() => { if (existsSync(ownerPath)) unlinkSync(ownerPath); });
  await retry(() => { if (sameGuard()) rmdirSync(guard); });
}
export function replaced(session, state) { return { event: "replaced", session, seenAt: state?.lock.seenAt ?? null }; }
export function matchesBinding(a, b) { return Object.keys(a).every((key) => a[key] === b[key]) && Object.keys(a).length === Object.keys(b).length; }
export function requireOwnership(state, session, binding, nonce) {
  if (state === null || state.lock.id !== session) throw new Interrupted(replaced(session, state));
  if (!matchesBinding(state.lock.binding, binding)) fail("binding-changed");
  if (nonce !== undefined && state.lock.poller?.nonce !== nonce) throw new Interrupted(replaced(session, state));
  if (lifecycleOf(state) === "stopping") throw new Interrupted({ event: "stopping", session });
}
export function clearState(files) {
  unlinkSync(files.lock);
  unlinkSync(files.policy);
  if (files.stop && existsSync(files.stop)) unlinkSync(files.stop);
}
export function writeStopRequest(files, session) { atomicWrite(files.stop, { schemaVersion: 1, session, requestedAt: new Date().toISOString() }); }

const LEGACY_RECLAIM_GUARD_NONCE = "legacy-reclaim-guard";
export const LEGACY_RECLAIM_GUARD = Object.freeze({ pid: process.platform === "win32" ? 4 : 1, nonce: LEGACY_RECLAIM_GUARD_NONCE });
export const recordedChildren = lock => (lock.children ?? []).filter(child => child.nonce !== LEGACY_RECLAIM_GUARD_NONCE);

export function staleResident(state) {
  const { lock } = state;
  return lock.client !== "codex" && lock.mode === "resident" && lock.unsettled !== true
    && !(lock.poller && isAlive(lock.poller.pid)) && recordedChildren(lock).every(child => !isAlive(child.pid));
}

export async function inspectResidentStart(files, host) {
  if (!existsSync(path.dirname(files.lock))) return null;
  return withGuard(files, () => {
    const state = readState(files);
    if (!state) return null;
    const { lock } = state;
    const stale = staleResident(state);
    const observedExit = stale && process.platform === "win32" && lock.client === "claude" && lock.schemaVersion === 1
      && lock.host === host && host !== "unknown" && lock.poller !== null && lifecycleOf(state) === "active"
      && (lock.children ?? []).length === recordedChildren(lock).length;
    return { state, stale, observedExit };
  });
}

export function canReclaimResident(previous, current) {
  if (!previous?.stale || !isDeepStrictEqual(previous.state, current)) return false;
  if (!previous.observedExit) return staleResident(current);
  return [current.lock.poller, ...recordedChildren(current.lock)].every(record => processPresence(record.pid) !== "unknown");
}

export function guardLegacyReclaim(lock) {
  if (recordedChildren(lock).length === (lock.children ?? []).length) lock.children = [...(lock.children ?? []), { ...LEGACY_RECLAIM_GUARD }];
  return lock;
}
export function markUnsettled(lock) {
  lock.lifecycle = "stopping";
  lock.unsettled = true;
  return guardLegacyReclaim(lock);
}
export function residentLock({ session, binding, client, host, at }) {
  const lock = { schemaVersion: 1, id: session, binding, startedAt: at, seenAt: at, state: { lastSignature: null, repeats: 0, stuck: false },
    poller: null, client, mode: "resident", lifecycle: "active", children: [], host, runnerLease: true };
  return client === "codex" ? guardLegacyReclaim(lock) : lock;
}

export function sessionView(state) {
  return { session: state.lock.id, client: state.lock.client ?? "claude", mode: state.lock.mode ?? "watch",
    lifecycle: lifecycleOf(state), host: state.lock.host ?? null,
    policy: { commit: state.policy.commit, propose: state.policy.propose } };
}

export async function startSession(files, binding, options) {
  mkdirSync(path.dirname(files.lock), { recursive: true });
  return withGuard(files, () => {
    if (existsSync(path.join(binding.root, "harness.init.guard"))) throw new Error("Template init is in progress");
    const state = readState(files);
    if (state) return { event: "locked", ...sessionView(state), startedAt: state.lock.startedAt };
    const session = randomUUID(), timestamp = new Date().toISOString();
    const policy = { schemaVersion: 1, session, commit: options.commit, propose: options.propose };
    atomicWrite(files.policy, policy);
    atomicWrite(files.lock, { schemaVersion: 1, id: session, binding, startedAt: timestamp, seenAt: timestamp,
      state: { lastSignature: null, repeats: 0, stuck: false }, poller: null, children: [],
      client: options.client, mode: "foreground", lifecycle: "active", host: options.host ?? null });
    return { event: "started", ...sessionView(readState(files)) };
  });
}

export async function checkSession(files, session, binding) {
  if (!existsSync(path.dirname(files.lock))) return replaced(session, null);
  return withGuard(files, () => {
    const state = readState(files);
    if (state === null || state.lock.id !== session) return replaced(session, state);
    if (!matchesBinding(state.lock.binding, binding)) fail("binding-changed");
    state.lock.seenAt = new Date().toISOString();
    atomicWrite(files.lock, state.lock);
    return { event: "owned", ...sessionView(state) };
  });
}

export async function requestStop(files, session) {
  if (!existsSync(path.dirname(files.lock))) return { event: "stopped", session };
  return withGuard(files, () => {
    let state;
    try { state = readState(files); }
    catch (error) {
      if (!(error instanceof NewerState) || error.session === null) throw error;
      if (error.session !== session) return replaced(session, null);
      writeStopRequest(files, session);
      return { event: "stopping", session };
    }
    if (state === null) return { event: "stopped", session };
    if (state.lock.id !== session) return replaced(session, state);
    state.lock.lifecycle = "stopping";
    atomicWrite(files.lock, state.lock);
    writeStopRequest(files, session);
    return { event: "stopping", ...sessionView(state) };
  });
}

export async function releaseSession(files, session, { abandoned = false } = {}) {
  if (!existsSync(path.dirname(files.lock))) return { event: "released", session };
  return withGuard(files, () => {
    const state = readState(files);
    if (state === null) return { event: "released", session };
    if (state.lock.id !== session) return replaced(session, state);
    if (lifecycleOf(state) !== "stopping") return { event: "error", code: "stop-required", session };
    const children = recordedChildren(state.lock);
    if (state.lock.poller !== null || children.length !== 0) {
      const foreground = state.lock.mode === "foreground";
      const processLeft = state.lock.poller !== null || children.some(child => isAlive(child.pid));
      if (!(abandoned && foreground && !processLeft && children.every(child => child.sandbox === undefined))) return { event: "error", code: "quiescence-required", session, ...(foreground ? { processLeft } : {}) };
    }
    clearState(files);
    return { event: "released", session };
  });
}

export async function registerChild(files, session, binding, child) {
  return withGuard(files, () => {
    const state = readState(files);
    requireOwnership(state, session, binding);
    state.lock.children ??= [];
    if (state.lock.children.some(item => item.nonce === child.nonce)) fail("corrupt-state");
    if (child.sandbox !== undefined) state.lock.schemaVersion = 2;
    state.lock.children.push({ ...child, at: new Date().toISOString() });
    atomicWrite(files.lock, state.lock);
  });
}

export async function settleChild(files, session, child) {
  return withGuard(files, () => {
    const state = readState(files);
    if (state?.lock.id !== session) return replaced(session, state);
    state.lock.children = (state.lock.children ?? []).filter(item => item.nonce !== child.nonce || item.pid !== child.pid);
    atomicWrite(files.lock, state.lock);
    return { event: "settled", session };
  });
}

const confirmedMacosSettlements = new WeakMap();
export function macosCommandSettlementRecovered(result, child, monitorError) {
  const confirmation = confirmedMacosSettlements.get(result);
  if (!confirmation || confirmation.child !== child) return false;
  if (confirmation.retried) return true;
  const write = exhaustedLockWrites.get(monitorError);
  return !!write && write.file === confirmation.file && write.session === confirmation.session && matchesBinding(write.binding, confirmation.binding);
}

export async function settleMacosCommandChild(files, session, binding, child, onWriteFailure = () => {}) {
  for (const wait of [0, 250, 500, 1000]) {
    if (wait) await delay(wait);
    let writeFailure;
    try {
      const result = await withGuard(files, () => {
        const state = readState(files);
        if (state?.lock.id !== session || state.lock.client !== "codex" || !matchesBinding(state.lock.binding, binding)) return replaced(session, state);
        const children = state.lock.children ?? [];
        const matches = children.filter(record => record.pid === child.pid && record.nonce === child.nonce);
        if (matches.length !== 1 || child.sandbox?.kind !== "macos-seatbelt-v1" || !isDeepStrictEqual(matches[0].sandbox, child.sandbox)) return replaced(session, state);
        state.lock.children = children.filter(record => record !== matches[0]);
        try { atomicWrite(files.lock, state.lock); }
        catch (error) { writeFailure = error; throw error; }
        return { event: "settled", session };
      });
      if (result.event === "settled") confirmedMacosSettlements.set(result, { child, file: files.lock, session, binding, retried: wait !== 0 });
      return result;
    } catch (error) {
      if (writeFailure) { try { onWriteFailure(writeFailure); } catch { } }
      const diagnostic = writeFailure?.diagnostic;
      if (error !== writeFailure || !(writeFailure instanceof WatchFailure) || writeFailure.code !== "corrupt-state"
        || diagnostic?.phase !== "state-write" || diagnostic.target !== "lock" || diagnostic.systemCode !== "ENOSPC" || wait === 1000) throw error;
    }
  }
}
