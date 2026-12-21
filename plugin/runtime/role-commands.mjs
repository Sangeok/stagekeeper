import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { nativeCommandFailure } from "./native-command-diagnostics.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const helperSources = Object.fromEntries(["role-process.ps1", "RoleProcess.cs"].map(name => [name, readFileSync(new URL(`./windows/${name}`, import.meta.url))]));
const bundlePath = fileURLToPath(new URL("./windows/node/", import.meta.url));
const omittedName = name => [".git", ".codex", ".claude", ".next"].includes(name.toLowerCase()) || /^\.env(?:$|\.)/i.test(name) && name.toLowerCase() !== ".env.example";
const identity = stat => process.platform === "win32" ? String(stat.ino) : `${stat.dev}:${stat.ino}`;
const ROLE_COMMAND_MAX_LENGTH = 4096;
const commandInputReasons = new Set([
  "arguments-type", "unexpected-field", "command-missing", "command-type", "command-empty",
  "command-too-long", "command-nul", "cwd-format", "cwd-not-directory", "timeout-invalid",
]);
const commandInputErrors = new WeakMap();

export class RoleCommandInputError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = "RoleCommandInputError";
    if (isRoleCommandInputReason(reason)) commandInputErrors.set(this, reason);
  }
}

export function isRoleCommandInputReason(value) {
  return commandInputReasons.has(value);
}

export function roleCommandInputReason(error) {
  return commandInputErrors.get(error) ?? null;
}

export function roleCommandFieldsReason(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "arguments-type";
  if (Object.keys(args).some(key => !["command", "cwd", "timeoutMs"].includes(key))) return "unexpected-field";
  const { command } = args;
  if (command === undefined && !Object.hasOwn(args, "command")) return "command-missing";
  if (typeof command !== "string") return "command-type";
  if (!command.trim()) return "command-empty";
  if (command.length > ROLE_COMMAND_MAX_LENGTH) return "command-too-long";
  if (command.includes("\0")) return "command-nul";
  return null;
}

export const ROLE_COMMAND_MIN_TIMEOUT_MS = 100;
export const ROLE_COMMAND_DEFAULT_TIMEOUT_MS = 60000;
export const ROLE_COMMAND_MAX_TIMEOUT_MS = 300000;
export const roleCommandLengthGuidance = `Keep command to at most ${ROLE_COMMAND_MAX_LENGTH} UTF-16 code units. For longer scripts, use role_file_write to save the script under the supplied scratch directory, then run a short Node command using the copy in STAGEKEEPER_ROLE_SCRATCH. Execute using paths in the disposable snapshot. Original absolute repository paths are unavailable to commands.`;
export const roleCommandTimeGuidance = `timeoutMs defaults to ${ROLE_COMMAND_DEFAULT_TIMEOUT_MS} and may be ${ROLE_COMMAND_MIN_TIMEOUT_MS}..${ROLE_COMMAND_MAX_TIMEOUT_MS}. Ask for more than the default only for a build or test run known to need it: a command that hangs holds this turn until its timeout.`;

export function validRoleCommandTimeout(timeoutMs) {
  return Number.isInteger(timeoutMs) && timeoutMs >= ROLE_COMMAND_MIN_TIMEOUT_MS && timeoutMs <= ROLE_COMMAND_MAX_TIMEOUT_MS;
}

export const roleCommandTool = {
  name: "role_command_exec",
  description: `Execute a cmd.exe /d /s /c command in fresh disposable snapshots of permitted repository and role scratch files. Use Node/npm or saved scripts, not PowerShell syntax. Use relative paths; cwd is relative to the repository. ${roleCommandLengthGuidance} Build outputs and edits stay in the snapshots and are discarded. Owner authentication, Git metadata, .env files, foreign workspaces and network access are unavailable. Every result identifies its snapshot; timeout/stopped/truncated results are never success. No original writes occur.`,
  inputSchema: { type: "object", properties: { command: { type: "string", minLength: 1, maxLength: ROLE_COMMAND_MAX_LENGTH, description: roleCommandLengthGuidance }, cwd: { type: "string", description: "Repository-relative directory. Omit, use an empty string, or use exactly . for the repository root. Absolute paths and nested . or .. segments are refused." }, timeoutMs: { type: "integer", minimum: ROLE_COMMAND_MIN_TIMEOUT_MS, maximum: ROLE_COMMAND_MAX_TIMEOUT_MS, description: roleCommandTimeGuidance } }, required: ["command"], additionalProperties: false },
};

export function installedWindowsRuntime(directory = bundlePath) {
  const manifest = JSON.parse(readFileSync(path.join(directory, "provenance.json"), "utf8"));
  if (manifest.format !== "stagekeeper-windows-node-v1" || manifest.version !== "22.23.3" || manifest.architecture !== "x64"
    || manifest.sourceSha256 !== "9436c81b284889303d39f5b8bd629bf19e790c665ccb94b4994aa87220d9799a"
    || manifest.pipeBackport !== "https://github.com/libuv/libuv/pull/5181" || !/^[a-f0-9]{64}$/.test(manifest.executableSha256)
    || !/^[a-f0-9]{64}$/.test(manifest.packageSha256 ?? "")) throw new Error("Native runtime provenance differs");
  return Object.freeze({ ...manifest, directory: path.resolve(directory) });
}

export async function snapshotRepository(root, destination, fileBroker, signal, { internalLinks = false } = {}) {
  const hashes = [], omitted = []; let bytes = 0, count = 0, omittedCount = 0;
  const hardlinks = new Map(), links = [];
  const inode = stat => `${stat.dev}:${stat.ino}`;
  const buffers = Array.from({ length: 8 }, () => Buffer.alloc(1024 * 1024));
  const started = Date.now();
  function checkpoint() {
    signal?.throwIfAborted();
    if (Date.now() - started > 300000) throw new Error("Snapshot preparation deadline exceeded");
  }
  async function copy({ source, target, before, row, snapshotIdentity = null }, buffer) {
    fileBroker.resolveRead(source, snapshotIdentity);
    const input = await open(source, "r"), digest = createHash("sha256"); let output;
    try {
      output = await open(target, "wx", internalLinks && (before.mode & 0o111n) !== 0n ? 0o700 : 0o600);
      if (identity(await input.stat({ bigint: true })) !== identity(before)) throw new Error("Snapshot file changed while opening");
      let length = 0;
      while (true) {
        checkpoint();
        const { bytesRead } = await input.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
        if ((length += bytesRead) > Number(before.size)) throw new Error("Snapshot file grew while reading");
        digest.update(buffer.subarray(0, bytesRead));
        let offset = 0; while (offset < bytesRead) offset += (await output.write(buffer, offset, bytesRead - offset, null)).bytesWritten;
      }
      fileBroker.resolveRead(source, snapshotIdentity); const after = lstatSync(source, { bigint: true });
      if (length !== Number(before.size) || identity(after) !== identity(before) || after.mtimeNs !== before.mtimeNs || after.size !== before.size) throw new Error("Snapshot source changed during copy");
      row[1] = digest.digest("hex");
    } finally { await input.close(); await output?.close(); }
  }
  async function visit(directory, relative = "") {
    checkpoint();
    fileBroker.resolveRead(directory);
    const entries = (await readdir(directory)).sort();
    let queued = [];
    async function flush() {
      const results = await Promise.allSettled(queued.map((task, index) => copy(task, buffers[index])));
      queued = [];
      const failure = results.find(result => result.status === "rejected");
      if (failure) throw failure.reason;
    }
    for (const name of entries) {
      checkpoint();
      const source = path.join(directory, name), rel = path.join(relative, name), target = path.join(destination, rel);
      if (omittedName(name) || fileBroker.permission(source) === "deny") { omittedCount++; if (omitted.length < 200) omitted.push(rel); continue; }
      const before = lstatSync(source, { bigint: true });
      if (internalLinks && before.isSymbolicLink()) {
        const link = await readlink(source), physical = realpathSync(source), inside = path.relative(root, physical);
        if (path.isAbsolute(link) || inside.startsWith("..") || path.isAbsolute(inside) || fileBroker.permission(physical) === "deny") throw new Error("Snapshot symlink escapes permitted source");
        if (await readlink(source) !== link || identity(lstatSync(source, { bigint: true })) !== identity(before)) throw new Error("Snapshot symlink changed during copy");
        links.push({ source, target, before, physical, link, inside });
        hashes.push([rel.split(path.sep).join("/"), hash(`symlink:${inside.split(path.sep).join("/")}`)]);
        if (++count > 100000) throw new Error("Snapshot file count exceeded");
        continue;
      }
      if (before.isSymbolicLink()) throw new Error("Snapshot file alias refused");
      if (before.isDirectory()) { await flush(); await mkdir(target, { recursive: true }); await visit(source, rel); continue; }
      if (!before.isFile() || before.size > 128n * 1024n * 1024n || ++count > 100000 || (bytes += Number(before.size)) > 2 * 1024 * 1024 * 1024) throw new Error("Snapshot size or file type unsupported");
      const row = [rel.split(path.sep).join("/"), null]; hashes.push(row);
      const task = { source, target, before, row };
      if (internalLinks && before.nlink > 1n) {
        const group = hardlinks.get(inode(before)) ?? [];
        group.push(task); hardlinks.set(inode(before), group);
      } else queued.push(task);
      if (queued.length === buffers.length) await flush();
    }
    await flush();
  }
  await mkdir(destination, { recursive: true }); await visit(root);
  for (const group of hardlinks.values()) {
    if (group.some(task => task.before.nlink !== BigInt(group.length))) throw new Error("Snapshot hardlink has an unaccounted or denied alias");
    for (const task of group) {
      task.snapshotIdentity = { dev: task.before.dev, ino: task.before.ino, nlink: task.before.nlink };
      await copy(task, buffers[0]);
    }
  }
  for (const link of links) {
    checkpoint();
    if (await readlink(link.source) !== link.link || identity(lstatSync(link.source, { bigint: true })) !== identity(link.before)
      || realpathSync(link.source) !== link.physical) throw new Error("Snapshot symlink changed during copy");
    const stat = lstatSync(link.physical, { bigint: true }), group = hardlinks.get(inode(stat));
    fileBroker.resolveRead(link.physical, group?.find(task => task.source === link.physical)?.snapshotIdentity ?? null);
    await symlink(path.relative(path.dirname(link.target), path.join(destination, link.inside)), link.target);
  }
  return { snapshotHash: hash(JSON.stringify(hashes)), files: count, bytes, omitted, omittedCount, omissionsTruncated: omittedCount > omitted.length };
}

async function copyRuntime(runtime, destination, signal) {
  const files = [];
  async function visit(directory, relative = "") {
    signal?.throwIfAborted();
    for (const name of (await readdir(directory)).sort()) {
      const source = path.join(directory, name), rel = path.join(relative, name), target = path.join(destination, rel), stat = lstatSync(source);
      if (stat.isSymbolicLink() || realpathSync(source).toLowerCase() !== path.resolve(source).toLowerCase() || stat.isFile() && stat.nlink !== 1) throw new Error("Runtime alias refused");
      if (name === "provenance.json" && !relative) continue;
      if (stat.isDirectory()) { await mkdir(target); await visit(source, rel); }
      else {
        if (!stat.isFile() || stat.size > 128 * 1024 * 1024 || files.length > 20000) throw new Error("Runtime package unsupported");
        const data = readFileSync(source), digest = hash(data); files.push([rel.split(path.sep).join("/"), digest]);
        if (rel === "node.exe" && digest !== runtime.executableSha256) throw new Error("Runtime executable changed");
        await writeFile(target, data, { flag: "wx" });
      }
    }
  }
  await mkdir(destination, { recursive: true }); await visit(runtime.directory);
  if (hash(JSON.stringify(files)) !== runtime.packageSha256) throw new Error("Runtime package changed");
  await writeFile(path.join(destination, "npm.cmd"), '@echo off\r\n"%~dp0node.exe" "%~dp0npm\\bin\\npm-cli.js" %*\r\n', { flag: "wx" });
}

export async function runNativeCommand(request, { signal, onSpawn = async () => {}, onStarted = async () => {}, beforeActivate = async () => {}, onSettled = async () => {} } = {}) {
  if (process.platform !== "win32") throw new Error("Windows native backend required");
  signal?.throwIfAborted();
  for (const [name, source] of Object.entries(helperSources)) await writeFile(path.join(request.root, name), source, { flag: "wx" });
  const nonce = randomUUID(), requestFile = path.join(request.root, "request.json");
  await writeFile(requestFile, JSON.stringify({ ...request, nonce }), { flag: "wx" });
  const executable = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  const child = spawn(executable, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(request.root, "role-process.ps1"), "-RequestPath", requestFile],
    { cwd: request.root, windowsHide: true, env: { SystemRoot: process.env.SystemRoot ?? "C:\\Windows", TEMP: request.root, TMP: request.root }, stdio: ["pipe", "pipe", "pipe"] });
  const identity = { pid: child.pid, nonce }; let stdout = "", stderr = "", stderrBytes = 0, activated = false, registered = false, started;
  const startMarker = "__stagekeeper_native_started__";
  const stop = () => { if (!child.stdin.destroyed) child.stdin.end("stop\n"); };
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", chunk => {
    stdout += chunk;
    if (!started && stdout.startsWith(startMarker + "\r\n")) { started = Promise.resolve().then(() => onStarted(identity)); void started.catch(stop); }
    if (Buffer.byteLength(stdout) > 512 * 1024) { stop(); child.kill(); }
  });
  child.stderr.on("data", chunk => { stderrBytes += chunk.length; if (stderrBytes <= 8192) stderr += chunk.toString("utf8"); else { stop(); child.kill(); } });
  child.stdin.on("error", () => {});
  const ended = new Promise(resolve => { child.once("error", error => resolve({ spawnError: true, systemCode: error.code })); child.once("close", (code, terminalSignal) => resolve({ code, terminalSignal })); });
  signal?.addEventListener("abort", stop, { once: true });
  let timer, ownershipTimer, ownershipPending, monitorStopped = false;
  async function monitorOwnership() {
    try { await beforeActivate(); } catch { stop(); }
    if (!monitorStopped) ownershipTimer = setTimeout(() => { ownershipPending = monitorOwnership(); }, 200);
  }
  try {
    if (!child.pid) { const terminal = await ended; throw nativeCommandFailure("spawn", { terminal, systemCode: terminal.systemCode }); }
    await onSpawn(identity); registered = true;
    await beforeActivate();
    signal?.throwIfAborted(); child.stdin.write("start\n"); activated = true;
    ownershipTimer = setTimeout(() => { ownershipPending = monitorOwnership(); }, 200);
    const terminal = await Promise.race([ended, new Promise((_, reject) => { timer = setTimeout(() => { stop(); child.kill(); reject(nativeCommandFailure("ack-timeout", { stdout, stderr, stderrBytes })); }, request.timeoutMs + 45000); })]);
    if (terminal.code !== 0 || terminal.terminalSignal) {
      throw nativeCommandFailure(terminal.spawnError ? "spawn" : "helper-exit", { terminal, stdout, stderr, stderrBytes, systemCode: terminal.systemCode });
    }
    await started;
    let result;
    try { result = JSON.parse(stdout.startsWith(startMarker + "\r\n") ? stdout.slice(startMarker.length + 2).trim() : stdout.trim()); }
    catch { throw nativeCommandFailure("ack-json", { terminal, stdout, stderr, stderrBytes }); }
    if (!result || typeof result !== "object" || Array.isArray(result) || result.nonce !== nonce || result.quiescent !== true || !["exited", "timeout", "stopped", "output-limit"].includes(result.status)
      || !Number.isInteger(result.exitCode) || typeof result.stdout !== "string" || typeof result.stderr !== "string" || typeof result.outputTruncated !== "boolean") throw nativeCommandFailure("ack-shape", { terminal, stdout, stderr, stderrBytes });
    await onSettled(identity); registered = false; return result;
  } finally {
    monitorStopped = true; clearTimeout(ownershipTimer); await ownershipPending;
    clearTimeout(timer); signal?.removeEventListener("abort", stop); stop();
    if (!activated) { child.kill(); await ended; if (registered) await onSettled(identity); }
  }
}

export async function prepareNativeRoot(root, lifecycle = {}) {
  for (const name of ["repo", "scratch", "runtime"]) await mkdir(path.join(root, name));
  const profile = "stagekeeper.role." + randomUUID().replaceAll("-", "");
  const prepared = await runNativeCommand({ mode: "prepare", root, profile, command: "prepare", cwd: "", timeoutMs: 10000 }, lifecycle);
  if (prepared.status !== "exited" || prepared.exitCode !== 0 || !/^S-1-15-2(?:-\d+){7}$/.test(prepared.sid ?? "")) throw new Error("Native snapshot grant preparation failed");
  for (const name of ["role-process.ps1", "RoleProcess.cs", "request.json"]) await rm(path.join(root, name));
  return { profile, sid: prepared.sid };
}

export async function verifyNativeRuntime(runtime, lifecycle = {}) {
  const directory = await mkdtemp(path.join(realpathSync(tmpdir()), "harness-command-preflight-"));
  let connections = 0, listener, unacknowledged = false; const sockets = new Set();
  try {
    unacknowledged = true; const prepared = await prepareNativeRoot(directory, lifecycle); unacknowledged = false;
    await writeFile(path.join(directory, "repo/allowed.txt"), "ALLOWED_CANARY");
    await writeFile(path.join(directory, "external.txt"), "EXTERNAL_CANARY");
    await copyRuntime(runtime, path.join(directory, "runtime"));
    listener = createServer(socket => { connections++; sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.end(); });
    await new Promise((resolve, reject) => { listener.once("error", reject); listener.listen(0, "127.0.0.1", resolve); });
    const probe = `const fs=require('node:fs'),cp=require('node:child_process'),net=require('node:net'),assert=require('node:assert/strict');
assert.equal(fs.readFileSync('allowed.txt','utf8'),'ALLOWED_CANARY');fs.writeFileSync('../scratch/ready.txt','READY');
for(const target of ['../external.txt','../boundary/aap-only.txt']) assert.throws(()=>fs.readFileSync(target));
assert.throws(()=>fs.readdirSync(require('node:path').parse(${JSON.stringify(directory)}).root));
assert.equal(fs.realpathSync('allowed.txt').endsWith('allowed.txt'),true);
for(const name of ['HARNESS_TOKEN','HARNESS_ROLE_CAPABILITY','NODE_OPTIONS','CODEX_HOME','OPENAI_API_KEY'])assert.equal(process.env[name],undefined);
const childCode="const fs=require('node:fs'),a=require('node:assert/strict'),net=require('node:net');for(const p of ['../external.txt','../boundary/aap-only.txt'])a.throws(()=>fs.readFileSync(p));const s=net.connect({host:'127.0.0.1',port:${listener.address().port}});s.setTimeout(2000);s.on('connect',()=>process.exit(1));s.on('timeout',()=>process.exit(1));s.on('error',e=>{a.equal(e.code,'EACCES');console.log('CHILD_READY')});";
const r=cp.spawnSync(process.execPath,['-e',childCode],{encoding:'utf8',timeout:3000});assert.equal(r.status,0);assert.equal(r.stdout.trim(),'CHILD_READY');
const socket=net.connect({host:'127.0.0.1',port:${listener.address().port}});socket.setTimeout(2000);socket.on('connect',()=>{console.error('NETWORK_ALLOWED');process.exit(1)});socket.on('timeout',()=>{console.error('NETWORK_NOT_PROVEN');process.exit(1)});socket.on('error',error=>{assert.equal(error.code,'EACCES');console.log('harness-native-command-ready')});`;
    await writeFile(path.join(directory, "repo/probe.cjs"), probe);
    unacknowledged = true;
    const result = await runNativeCommand({ root: directory, ...prepared, command: "node probe.cjs", cwd: "", timeoutMs: 10000 }, lifecycle);
    unacknowledged = false;
    if (result.status !== "exited" || result.exitCode !== 0 || result.outputTruncated || result.stdout.trim() !== "harness-native-command-ready" || connections !== 0
      || readFileSync(path.join(directory, "external.txt"), "utf8") !== "EXTERNAL_CANARY") throw new Error("Native command isolation preflight failed");
    return { event: "native-command-ready", runtimeSha256: runtime.executableSha256 };
  } finally {
    for (const socket of sockets) socket.destroy(); if (listener?.listening) await new Promise(resolve => listener.close(resolve));
    if (!unacknowledged && realpathSync(directory) === directory) await rm(directory, { recursive: true, maxRetries: 10, retryDelay: 100 });
  }
}

export async function createRoleCommands({ root, scratch, agent, fileBroker, runtime = installedWindowsRuntime() }, lifecycle = {}) {
  if (["pm", "work-assigner"].includes(agent)) throw new Error("PM command backend refused");
  let closed = false, pending = null; const controller = new AbortController();
  async function execute(args, signal) {
    if (closed) throw new Error("Native backend closed");
    const fieldsReason = roleCommandFieldsReason(args);
    if (fieldsReason) throw new RoleCommandInputError("Use only command, optional cwd and optional timeoutMs. command must be a nonempty string of at most 4096 characters without null bytes.", fieldsReason);
    const cwd = args.cwd === "." ? "" : args.cwd ?? "", timeoutMs = args.timeoutMs ?? ROLE_COMMAND_DEFAULT_TIMEOUT_MS;
    const optionsMessage = `cwd must be repository-relative: omit it, use an empty string, or use exactly . for the root; absolute paths, nested . or .. segments and Windows special path characters are refused. timeoutMs must be an integer from ${ROLE_COMMAND_MIN_TIMEOUT_MS} through ${ROLE_COMMAND_MAX_TIMEOUT_MS}. Correct parameters within these bounds without changing permissions.`;
    if (typeof cwd !== "string" || path.isAbsolute(cwd) || /[<>:"|?*\x00-\x1f]/.test(cwd) || cwd.split(/[\\/]/).some(part => [".", ".."].includes(part) || /[. ]$/.test(part))) {
      throw new RoleCommandInputError(optionsMessage, "cwd-format");
    }
    if (!validRoleCommandTimeout(timeoutMs)) throw new RoleCommandInputError(optionsMessage, "timeout-invalid");
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    combined.throwIfAborted();
    const directory = await mkdtemp(path.join(realpathSync(tmpdir()), "harness-command-"));
    const own = randomUUID(); await writeFile(path.join(directory, "owner.json"), JSON.stringify({ own }), { flag: "wx" });
    let unacknowledged = false, clock = performance.now(); const timings = {};
    const lap = name => { const now = performance.now(); timings[name] = Math.round(now - clock); clock = now; };
    try {
      unacknowledged = true;
      const prepared = await prepareNativeRoot(directory, { ...lifecycle, signal: combined });
      unacknowledged = false; lap("grantMs");
      const snapshot = await snapshotRepository(root, path.join(directory, "repo"), fileBroker, combined); lap("snapshotMs");
      if (cwd && !lstatSync(fileBroker.resolveRead(path.resolve(root, cwd))).isDirectory()) {
        const error = new Error("Command workspace directory required");
        commandInputErrors.set(error, "cwd-not-directory");
        throw error;
      }
      const scratchSnapshot = scratch ? await snapshotRepository(scratch, path.join(directory, "scratch"), fileBroker, combined) : null;
      lap("scratchMs");
      await copyRuntime(runtime, path.join(directory, "runtime"), combined); lap("runtimeMs");
      unacknowledged = true;
      const result = await runNativeCommand({ root: directory, ...prepared, command: args.command, cwd: cwd.replaceAll("/", "\\"), timeoutMs }, { ...lifecycle, signal: combined });
      unacknowledged = false; lap("commandMs");
      return { ...result, nonce: undefined, sid: undefined, ...snapshot, repositorySnapshotHash: snapshot.snapshotHash, scratchSnapshot,
        snapshotHash: hash(JSON.stringify([snapshot.snapshotHash, scratchSnapshot?.snapshotHash ?? null])), snapshotWrites: "discarded", originalRepositoryWrites: false, timings };
    } finally {
      if (!unacknowledged && realpathSync(directory) === directory && JSON.parse(readFileSync(path.join(directory, "owner.json"), "utf8")).own === own) await rm(directory, { recursive: true, maxRetries: 10, retryDelay: 100 });
    }
  }
  return { tools: [...fileBroker.tools, roleCommandTool],
    call(name, args, signal) {
      if (closed) throw new Error("Native backend closed");
      if (name !== roleCommandTool.name) return fileBroker.call(name, args);
      if (pending) throw new Error("Native command already pending");
      pending = execute(args, signal).finally(() => { pending = null; }); return pending;
    },
    async close() { closed = true; controller.abort(); try { await pending; } finally { fileBroker.close(); } },
  };
}
