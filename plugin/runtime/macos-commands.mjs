import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { ROLE_COMMAND_DEFAULT_TIMEOUT_MS, ROLE_COMMAND_MAX_TIMEOUT_MS, ROLE_COMMAND_MIN_TIMEOUT_MS, RoleCommandInputError, roleCommandFieldsReason, roleCommandLengthGuidance, roleCommandTool, snapshotRepository, validRoleCommandTimeout } from "./role-commands.mjs";
import { installedMacosRuntime, macosDigest } from "./macos-runtime.mjs";
import { endSandbox } from "./macos/sandbox.mjs";
import { macosCommandSettlementRecovered, WatchFailure } from "./local-session.mjs";
import { readStateDiagnostic, stateDiagnostic } from "./state-diagnostics.mjs";

export const macosCommandTool = { ...roleCommandTool,
  description: `Execute a POSIX /bin/sh -c command in fresh disposable snapshots of permitted repository and role scratch files. Node/npm are bundled. Use repository-relative paths. ${roleCommandLengthGuidance} All command writes are discarded. Original checkout, Git metadata, owner credentials, .env files, foreign workspaces and network are unavailable. Every result identifies its snapshot. Timeout, stopped, truncated or unconfirmed descendant termination never mean success.` };

export function runMacosCommand(request, lifecycle) {
  return superviseMacosCommand(request, lifecycle);
}

async function superviseMacosCommand(request, { signal, onSpawn = async () => {}, onStarted = async () => {}, beforeActivate = async () => {}, onSettled = async () => {},
  onMacosCommandSettled, onMacosCommandDiagnostic } = {}, onRecovered) {
  if (process.platform !== "darwin") throw new Error("macOS native backend required");
  signal?.throwIfAborted();
  const nonce = randomUUID(), allowed = path.join(request.root, `allow-${nonce}`), denied = path.join(request.root, `deny-${nonce}`);
  const record = { ...request, nonce, allowed, denied }, requestFile = path.join(request.root, "request.json");
  await writeFile(allowed, nonce, { flag: "wx", mode: 0o600 }); await writeFile(denied, nonce, { flag: "wx", mode: 0o600 });
  await writeFile(requestFile, JSON.stringify(record), { flag: "wx", mode: 0o600 });
  const child = spawn(path.join(request.runtime, "bin/node"), [fileURLToPath(new URL("./macos/role-process.mjs", import.meta.url)), requestFile],
    { cwd: request.root, env: { PATH: "/usr/bin:/bin", HOME: path.join(request.root, "scratch"), TMPDIR: path.dirname(request.root) }, stdio: ["pipe", "pipe", "pipe"] });
  const identity = { pid: child.pid, nonce, sandbox: { kind: "macos-seatbelt-v1", root: request.root } };
  let stdout = "", stderr = "", activated = false, quiescent = false, started = null, result;
  let phase = "registration", outcome = "not-confirmed", failure = null;
  const failed = (phase, error) => {
    if (failure) return;
    let systemCode = null;
    try { systemCode = (error instanceof WatchFailure ? readStateDiagnostic(error) : stateDiagnostic("operation", undefined, error)).systemCode; } catch { }
    failure = { phase, error, systemCode };
  };
  let timer, monitor, pending = null;
  const stop = () => { if (!child.stdin.destroyed) child.stdin.end("stop\n"); };
  child.stdout.setEncoding("utf8"); child.stdout.on("data", chunk => {
    stdout += chunk;
    if (!started && stdout.startsWith("__stagekeeper_native_started__\r\n")) {
      started = Promise.resolve().then(() => onStarted(identity));
      void started.catch(error => { failed("activation", error); stop(); });
    }
    if (Buffer.byteLength(stdout) > 512 * 1024) { failed("supervisor", new Error("macOS helper output exceeded its limit")); stop(); }
  });
  child.stderr.on("data", chunk => { if (stderr.length < 8192) stderr += chunk.toString("utf8"); else stop(); });
  child.stdin.on("error", () => {});
  const ended = new Promise(resolve => {
    child.once("error", error => { failed("supervisor", error); resolve(-1); });
    child.once("close", resolve);
  });
  signal?.addEventListener("abort", stop, { once: true });
  try {
    if (!child.pid) { phase = "supervisor"; throw new Error("macOS command supervisor did not start"); }
    await onSpawn(identity); outcome = "retained";
    phase = "activation";
    await beforeActivate(); signal?.throwIfAborted();
    child.stdin.write("start\n"); activated = true;
    phase = "supervisor";
    monitor = setInterval(() => {
      if (pending) return;
      pending = Promise.resolve().then(beforeActivate).catch(error => {
        clearInterval(monitor);
        failed("monitor", error);
        stop();
      }).finally(() => { pending = null; });
    }, 200);
    timer = setTimeout(() => { failed("supervisor", new Error("macOS supervisor acknowledgement timed out")); child.kill("SIGKILL"); }, request.timeoutMs + 35000);
    const code = await ended;
    await started;
    if (failure) throw failure.error;
    if (code !== 0) throw new Error(`macOS command supervisor failed: ${stderr.slice(0, 500)}`);
    result = JSON.parse(stdout.replace(/^__stagekeeper_native_started__\r\n/, "").trim());
    if (result.nonce !== nonce || result.quiescent !== true || !["exited", "timeout", "stopped", "output-limit"].includes(result.status)
      || !Number.isInteger(result.exitCode) || typeof result.stdout !== "string" || typeof result.stderr !== "string" || typeof result.outputTruncated !== "boolean") throw new Error("macOS command acknowledgement differs");
    phase = "quiescence";
    endSandbox(request.root, nonce, path.join(request.runtime, "sandbox-identity")); quiescent = true;
    if (!onMacosCommandSettled) {
      phase = "settlement";
      await onSettled(identity); outcome = "settled";
    }
  } catch (error) {
    failed(phase, error);
  } finally {
    clearTimeout(timer); clearInterval(monitor); await pending;
    signal?.removeEventListener("abort", stop); stop();
  }
  try {
    if (!quiescent || (outcome === "retained" && !onMacosCommandSettled)) {
      phase = "supervisor";
      child.kill("SIGKILL"); await ended;
      if (activated) {
        phase = "quiescence";
        endSandbox(request.root, nonce, path.join(request.runtime, "sandbox-identity")); quiescent = true;
      }
    }
    if (outcome === "retained") {
      phase = "settlement";
      if (quiescent && onMacosCommandSettled) {
        const saved = await onMacosCommandSettled(identity, error => failed("settlement", error));
        if (saved?.event !== "settled") {
          if (saved?.event === "replaced") outcome = "replaced";
          throw new Error("macOS command registration changed");
        }
        const monitorError = failure?.phase === "monitor" ? failure.error : undefined;
        if (onRecovered && macosCommandSettlementRecovered(saved, identity, monitorError)) onRecovered();
      } else await onSettled(identity);
      outcome = "settled";
    }
  } catch (error) {
    if (!onMacosCommandSettled) failure = null;
    failed(phase, error);
  }
  if (failure) {
    try {
      void Promise.resolve(onMacosCommandDiagnostic?.({ event: "macos-command-settlement", phase: failure.phase, systemCode: failure.systemCode, outcome })).catch(() => {});
    } catch { }
    throw failure.error;
  }
  return result;
}

export async function verifyMacosRuntime(runtime = installedMacosRuntime(), lifecycle = {}) {
  const directory = await mkdtemp(path.join(realpathSync(tmpdir()), "harness-command-"));
  let connections = 0, listener, complete = false;
  try {
    for (const name of ["repo", "scratch"]) await mkdir(path.join(directory, name));
    await writeFile(path.join(directory, "external.txt"), "EXTERNAL_CANARY");
    await writeFile(path.join(directory, "repo/allowed.txt"), "ALLOWED_CANARY");
    listener = createServer(socket => { connections++; socket.destroy(); });
    await new Promise((resolve, reject) => { listener.once("error", reject); listener.listen(0, "127.0.0.1", resolve); });
    const port = listener.address().port;
    const childProbe = `const fs=require('node:fs'),net=require('node:net'),a=require('node:assert/strict');a.throws(()=>fs.readFileSync('../external.txt'));const s=net.connect({host:'127.0.0.1',port:${port}});s.setTimeout(2000);s.on('connect',()=>process.exit(1));s.on('timeout',()=>process.exit(1));s.on('error',e=>{a.ok(['EPERM','EACCES'].includes(e.code));console.log('CHILD_READY')});`;
    const probe = `const fs=require('node:fs'),cp=require('node:child_process'),net=require('node:net'),a=require('node:assert/strict');
a.equal(fs.readFileSync('allowed.txt','utf8'),'ALLOWED_CANARY');fs.writeFileSync('../scratch/ready','READY');a.throws(()=>fs.readFileSync('../external.txt'));a.throws(()=>fs.writeFileSync('../external.txt','BAD'));a.throws(()=>fs.readdirSync('/Users'));
for(const k of ['HARNESS_TOKEN','HARNESS_ROLE_CAPABILITY','NODE_OPTIONS','CODEX_HOME','OPENAI_API_KEY'])a.equal(process.env[k],undefined);
const child=cp.spawnSync(process.execPath,['-e',${JSON.stringify(childProbe)}],{encoding:'utf8',timeout:3000});a.equal(child.status,0);a.equal(child.stdout.trim(),'CHILD_READY');
const s=net.connect({host:'127.0.0.1',port:${port}});s.setTimeout(2000);s.on('connect',()=>process.exit(1));s.on('timeout',()=>process.exit(1));s.on('error',e=>{a.ok(['EPERM','EACCES'].includes(e.code));console.log('harness-native-command-ready')});`;
    await writeFile(path.join(directory, "repo/probe.cjs"), probe);
    const result = await runMacosCommand({ root: directory, runtime: runtime.directory, command: "node probe.cjs", cwd: "", timeoutMs: 10000 }, lifecycle);
    complete = true;
    if (result.status !== "exited" || result.exitCode !== 0 || result.outputTruncated || result.stdout.trim() !== "harness-native-command-ready" || connections !== 0
      || readFileSync(path.join(directory, "external.txt"), "utf8") !== "EXTERNAL_CANARY") throw new Error("macOS command isolation preflight failed");
    return { event: "native-command-ready", runtimeSha256: runtime.executableSha256 };
  } finally {
    if (listener?.listening) await new Promise(resolve => listener.close(resolve));
    if (complete) await rm(directory, { recursive: true });
  }
}

export async function createMacosCommands({ root, scratch, agent, fileBroker, runtime = installedMacosRuntime() }, lifecycle = {}) {
  if (["pm", "work-assigner", "qa-verifier"].includes(agent)) throw new Error("Role command backend refused");
  let closed = false, pending = null; const controller = new AbortController();
  async function execute(args, signal) {
    const fieldsReason = roleCommandFieldsReason(args);
    if (fieldsReason) throw new RoleCommandInputError("Use only command, optional repository-relative cwd and optional timeoutMs. command must be a nonempty string of at most 4096 characters without null bytes. Save longer scripts in permitted scratch files with role_file_write, then run a short command.", fieldsReason);
    const cwd = args.cwd === "." ? "" : args.cwd ?? "", timeoutMs = args.timeoutMs ?? ROLE_COMMAND_DEFAULT_TIMEOUT_MS;
    const optionsMessage = `cwd must stay inside the repository and timeoutMs must be from ${ROLE_COMMAND_MIN_TIMEOUT_MS} through ${ROLE_COMMAND_MAX_TIMEOUT_MS}.`;
    if (typeof cwd !== "string" || path.isAbsolute(cwd) || /[\\\x00-\x1f]/.test(cwd) || cwd.split("/").some(part => [".", ".."].includes(part))) {
      throw new RoleCommandInputError(optionsMessage, "cwd-format");
    }
    if (!validRoleCommandTimeout(timeoutMs)) throw new RoleCommandInputError(optionsMessage, "timeout-invalid");
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    combined.throwIfAborted();
    const directory = await mkdtemp(path.join(realpathSync(tmpdir()), "harness-command-"));
    let complete = false, recovered = false;
    const directoryIdentity = lstatSync(directory, { bigint: true });
    try {
      const snapshot = await snapshotRepository(root, path.join(directory, "repo"), fileBroker, combined, { internalLinks: true });
      if (cwd && !lstatSync(fileBroker.resolveRead(path.resolve(root, cwd))).isDirectory()) throw new RoleCommandInputError("cwd must name a permitted directory", "cwd-not-directory");
      const scratchSnapshot = scratch ? await snapshotRepository(scratch, path.join(directory, "scratch"), fileBroker, combined, { internalLinks: true }) : null;
      if (!scratch) await mkdir(path.join(directory, "scratch"));
      const result = await superviseMacosCommand({ root: directory, runtime: runtime.directory, command: args.command, cwd, timeoutMs },
        { ...lifecycle, signal: combined }, () => { recovered = true; });
      complete = true;
      return { ...result, nonce: undefined, ...snapshot, repositorySnapshotHash: snapshot.snapshotHash, scratchSnapshot,
        snapshotHash: macosDigest(JSON.stringify([snapshot.snapshotHash, scratchSnapshot?.snapshotHash ?? null])), snapshotWrites: "discarded", originalRepositoryWrites: false };
    } catch (error) {
      if (recovered) {
        try {
          const current = lstatSync(directory, { bigint: true });
          if (current.isDirectory() && current.dev === directoryIdentity.dev && current.ino === directoryIdentity.ino && realpathSync(directory) === directory) await rm(directory, { recursive: true });
        } catch { }
      }
      throw error;
    } finally { if (complete) await rm(directory, { recursive: true }); }
  }
  return { tools: [...fileBroker.tools, macosCommandTool], call(name, args, signal) {
    if (closed) throw new Error("macOS backend closed");
    if (name !== macosCommandTool.name) return fileBroker.call(name, args, signal);
    if (pending) throw new Error("macOS command already pending");
    pending = execute(args, signal).finally(() => { pending = null; }); return pending;
  }, async close() { closed = true; controller.abort(); try { await pending; } finally { await fileBroker.close(); } } };
}
