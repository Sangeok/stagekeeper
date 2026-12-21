import assert from "node:assert/strict";
import { it } from "node:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { gitRoot, stateFiles, startSession, checkSession, requestStop, releaseSession, registerChild, settleChild } from "./local-session.mjs";
import { createRoleFiles } from "./role-files.mjs";
import { managedVerifyInstructions } from "./managed-main-loop.mjs";
import { createRoleCommandBackend } from "./role-command-backend.mjs";
import { installedMacosRuntime } from "./macos-runtime.mjs";
import { snapshotRepository, runNativeCommand, prepareNativeRoot, createRoleCommands, installedWindowsRuntime, verifyNativeRuntime } from "./role-commands.mjs";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { roleBridge } from "./codex-thread.mjs";

const digest = value => createHash("sha256").update(value).digest("hex");
const temporaryRoot = realpathSync(tmpdir());
function fixture(t) {
  const base = mkdtempSync(path.join(temporaryRoot, "harness-command-test-")), root = path.join(base, "original"), destination = path.join(base, "snapshot");
  for (const dir of [root, path.join(root, "foreign"), path.join(root, ".git"), path.join(root, "src"), destination]) mkdirSync(dir);
  writeFileSync(path.join(base, "external.txt"), "EXTERNAL_CANARY");
  writeFileSync(path.join(root, "src/source.cjs"), "module.exports = 42;\n");
  writeFileSync(path.join(root, "foreign/private.txt"), "FOREIGN_CANARY");
  writeFileSync(path.join(root, ".git/config"), "GIT_CANARY");
  writeFileSync(path.join(root, ".env"), "ENV_CANARY");
  const files = createRoleFiles({ ":root": "deny", [root]: "write", [path.join(root, "foreign")]: "deny", [path.join(root, ".git")]: "read" }, "dev");
  t.after(async () => {
    const relative = path.relative(temporaryRoot, base);
    assert.ok(relative.startsWith("harness-command-test-") && !relative.includes(path.sep));
    await rm(base, { recursive: true });
  });
  return { base, root, destination, files };
}

it("exports a binary-capable snapshot without foreign paths, Git or environment files", async t => {
  const f = fixture(t), binary = Buffer.alloc(1024 * 1024 + 1, 255);
  writeFileSync(path.join(f.root, "src/binary.bin"), binary);
  const snapshot = await snapshotRepository(f.root, f.destination, f.files);
  assert.equal(snapshot.files, 2); assert.equal(snapshot.bytes, binary.length + 21);
  assert.deepEqual(readFileSync(path.join(f.destination, "src/binary.bin")), binary);
  for (const name of ["foreign", ".git", ".env"]) assert.equal(existsSync(path.join(f.destination, name)), false);
  assert.equal(snapshot.omitted.length, 3);
  assert.match(snapshot.snapshotHash, /^[a-f0-9]{64}$/);
});

it("refuses snapshot aliases and honors cancellation before copying source bytes", async t => {
  const f = fixture(t);
  symlinkSync(f.base, path.join(f.root, "alias"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(snapshotRepository(f.root, f.destination, f.files), /alias/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(snapshotRepository(f.root, f.destination, f.files, controller.signal), { name: "AbortError" });
});

it("keeps concurrent binary copies independent and snapshot hashes deterministic", async t => {
  const f = fixture(t);
  const expected = Array.from({ length: 19 }, (_, index) => Buffer.alloc(65536 + index, index));
  for (const [index, bytes] of expected.entries()) writeFileSync(path.join(f.root, `src/data-${index}.bin`), bytes);
  const first = await snapshotRepository(f.root, f.destination, f.files);
  for (const [index, bytes] of expected.entries()) assert.deepEqual(readFileSync(path.join(f.destination, `src/data-${index}.bin`)), bytes);
  const second = await snapshotRepository(f.root, path.join(f.base, "second"), f.files);
  assert.equal(first.snapshotHash, second.snapshotHash); assert.equal(first.files, 20);
});

it("refuses malformed runtime provenance and PM execution", async t => {
  const f = fixture(t);
  writeFileSync(path.join(f.base, "provenance.json"), JSON.stringify({ format: "stagekeeper-windows-node-v1", version: "22.23.3", architecture: "x64", executableSha256: "fake" }));
  assert.throws(() => installedWindowsRuntime(f.base), /provenance/);
  await assert.rejects(createRoleCommands({ root: f.root, agent: "pm", fileBroker: f.files, runtime: {} }), /PM/);
});

async function nativeFixture(t) {
  const f = fixture(t), directory = path.join(f.base, "command");
  await mkdir(directory); const prepared = await prepareNativeRoot(directory);
  writeFileSync(path.join(directory, "repo/read.txt"), "READ_CANARY");
  return { ...f, directory, prepared };
}
const native = { skip: process.platform !== "win32" || process.env.STAGEKEEPER_ROLE_SNAPSHOT === "1", timeout: 120000 };

it("retains ownership and redacts injected helper exit, spawn and acknowledgement failures", native, async t => {
  const f = fixture(t), originalSpawn = childProcess.spawn;
  for (const mode of ["spawn", "helper-exit", "ack-json", "ack-shape"]) {
    const directory = path.join(f.base, mode); await mkdir(directory); let registered = 0, settled = 0, launched;
    childProcess.spawn = (executable, args, options) => {
      if (!String(executable).endsWith("powershell.exe") || !args.some(arg => String(arg).endsWith("role-process.ps1"))) return originalSpawn(executable, args, options);
      if (mode === "spawn") return originalSpawn(path.join(directory, "SECRET_HELPER_CANARY.exe"), [], options);
      const stdout = mode === "ack-shape" ? "null" : mode === "ack-json" ? "SECRET_HELPER_CANARY" : "";
      const stderr = mode === "helper-exit" ? "SECRET_HELPER_CANARY" : "";
      const source = `process.stdin.once('data',()=>{process.stdout.write(${JSON.stringify(stdout)},()=>process.stderr.write(${JSON.stringify(stderr)},()=>process.exit(${mode === "helper-exit" ? 7 : 0})))})`;
      launched = originalSpawn(process.execPath, ["-e", source], options); return launched;
    };
    syncBuiltinESMExports();
    try {
      await assert.rejects(runNativeCommand({ root: directory, command: "unused", timeoutMs: 100 }, {
        onSpawn: async () => registered++, onSettled: async () => settled++,
      }), error => {
        assert.equal(error.code, "native-helper-unacknowledged"); assert.equal(error.diagnostic.boundary, mode);
        assert.equal(error.message.includes("SECRET_HELPER_CANARY"), false); assert.equal(JSON.stringify(error).includes("SECRET_HELPER_CANARY"), false);
        assert.match(error.message, /ownership retained/); return true;
      });
      assert.equal(registered, mode === "spawn" ? 0 : 1); assert.equal(settled, 0);
      if (mode === "spawn") assert.equal(launched, undefined);
      else assert.notEqual(launched.exitCode, null);
    } finally { childProcess.spawn = originalSpawn; syncBuiltinESMExports(); if (launched?.exitCode === null) launched.kill(); }
  }
});

it("reports an acknowledgement deadline without claiming child settlement", native, async t => {
  const f = fixture(t), originalSpawn = childProcess.spawn;
  const directory = path.join(f.base, "ack-deadline"); await mkdir(directory); let settled = 0, launched, activated;
  const activation = new Promise(resolve => { activated = resolve; });
  childProcess.spawn = (executable, args, options) => {
    if (!String(executable).endsWith("powershell.exe") || !args.some(arg => String(arg).endsWith("role-process.ps1"))) return originalSpawn(executable, args, options);
    launched = originalSpawn(process.execPath, ["-e", "process.stdin.resume();setInterval(()=>{},1000)"], options);
    const write = launched.stdin.write.bind(launched.stdin);
    launched.stdin.write = (chunk, ...rest) => { if (String(chunk) === "start\n") activated(); return write(chunk, ...rest); };
    return launched;
  };
  syncBuiltinESMExports();
  try {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const rejected = assert.rejects(runNativeCommand({ root: directory, command: "unused", timeoutMs: 100 }, { onSettled: async () => settled++ }), error => error.diagnostic?.boundary === "ack-timeout");
    await Promise.race([activation, rejected]);
    t.mock.timers.runAll();
    await rejected;
    t.mock.timers.reset();
    assert.equal(settled, 0);
    for (let attempt = 0; attempt < 30 && launched.exitCode === null && launched.signalCode === null; attempt++) await delay(100);
    assert.ok(launched.exitCode !== null || launched.signalCode !== null);
  } finally { childProcess.spawn = originalSpawn; syncBuiltinESMExports(); if (launched?.exitCode === null && launched.signalCode === null) launched.kill(); }
});

it("uses actual LPAC file denial and leaves the original repository unchanged", native, async t => {
  const f = await nativeFixture(t), outside = path.join(f.base, "external.txt"), source = path.join(f.root, "src/source.cjs");
  let registered = 0, settled = 0;
  const result = await runNativeCommand({ root: f.directory, ...f.prepared, command: `type read.txt & echo SCRATCH_WRITE> ..\\scratch\\written.txt & type "${outside}" & echo FORBIDDEN> "${source}" & type ..\\boundary\\aap-only.txt`, cwd: "", timeoutMs: 2000 },
    { onSpawn: async () => registered++, onSettled: async () => settled++ });
  assert.equal(result.quiescent, true); assert.equal(result.status, "exited"); assert.notEqual(result.exitCode, 0);
  assert.equal(registered, 1); assert.equal(settled, 1);
  assert.equal(result.stdout, "READ_CANARY");
  assert.equal(readFileSync(source, "utf8"), "module.exports = 42;\n");
  assert.equal(readFileSync(outside, "utf8"), "EXTERNAL_CANARY");
  assert.match(readFileSync(path.join(f.directory, "scratch/written.txt"), "utf8"), /SCRATCH_WRITE/);
});

it("bounds output and terminates all Job Object children on timeout", native, async t => {
  const f = await nativeFixture(t);
  const result = await runNativeCommand({ root: f.directory, ...f.prepared, command: 'start /b cmd /d /c "for /l %n in (1,1,100000000) do @rem waiting" & for /l %n in (1,1,100000000) do @rem waiting', cwd: "", timeoutMs: 300 });
  assert.equal(result.status, "timeout"); assert.equal(result.quiescent, true);
  assert.ok(result.maxActiveProcesses >= 2, "A real descendant must have entered the job before cancellation");
  const out = await nativeFixture(t);
  const capped = await runNativeCommand({ root: out.directory, ...out.prepared, command: 'for /l %n in (1,1,100000) do @echo OUTPUT_CANARY_012345678901234567890123456789', cwd: "", timeoutMs: 5000 });
  assert.equal(capped.status, "output-limit"); assert.equal(capped.outputTruncated, true); assert.equal(capped.quiescent, true);
  assert.ok(Buffer.byteLength(capped.stdout + capped.stderr) <= 49152);
});

it("refuses an external junction and safely cleans a later junction without changing original ACLs", native, async t => {
  const f = await nativeFixture(t), aclScript = path.join(f.base, "read-acl.ps1");
  writeFileSync(aclScript, 'param([string]$Target)\n$ErrorActionPreference = "Stop"\n(Get-Acl -LiteralPath $Target).Sddl\n');
  const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
  const originalAcl = () => execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", aclScript, f.root], { encoding: "utf8", windowsHide: true, env }).trim();
  const before = originalAcl(); assert.match(before, /^O:.+D:/);
  const result = await runNativeCommand({ root: f.directory, ...f.prepared, command: `mklink /J alias "${f.root}" & type alias\\src\\source.cjs`, cwd: "", timeoutMs: 2000 });
  assert.equal(result.quiescent, true); assert.notEqual(result.exitCode, 0); assert.equal(existsSync(path.join(f.directory, "repo/alias")), false);
  assert.equal(result.stdout.includes("module.exports"), false); assert.equal(originalAcl(), before);
  symlinkSync(f.root, path.join(f.directory, "repo/alias"), "junction");
  assert.ok(path.relative(f.base, f.directory) === "command"); await rm(f.directory, { recursive: true });
  assert.equal(readFileSync(path.join(f.root, "src/source.cjs"), "utf8"), "module.exports = 42;\n"); assert.equal(originalAcl(), before);
});

it("retains the real session lock until a stopped command helper acknowledges all child termination", native, async t => {
  const f = await nativeFixture(t), sessionRoot = path.join(f.base, "session");
  execFileSync("git", ["init", sessionRoot], { stdio: "ignore" });
  const location = gitRoot(sessionRoot), files = stateFiles(location.directory);
  const binding = { root: location.root, server: "http://127.0.0.1:1", project: "native-command", configHash: "1".repeat(64), tokenHash: "2".repeat(64) };
  const started = await startSession(files, binding, { client: "codex", commit: false, propose: false });
  let stopTimer, stopTask;
  try {
    const result = await runNativeCommand({ root: f.directory, ...f.prepared, command: 'start /b cmd /d /c "for /l %n in (1,1,100000000) do @rem waiting" & for /l %n in (1,1,100000000) do @rem waiting', cwd: "", timeoutMs: 10000 }, {
      onSpawn: async child => {
        await registerChild(files, started.session, binding, child);
      },
      onStarted: async () => {
        stopTimer = setTimeout(() => { stopTask = (async () => {
          await requestStop(files, started.session);
          assert.equal((await releaseSession(files, started.session)).code, "quiescence-required");
          assert.equal((await startSession(files, binding, { client: "claude", commit: false, propose: false })).event, "locked");
        })(); void stopTask.catch(() => {}); }, 2000);
      },
      beforeActivate: async () => { assert.equal((await checkSession(files, started.session, binding)).lifecycle, "active"); },
      onSettled: child => settleChild(files, started.session, child),
    });
    await stopTask;
    assert.equal(result.status, "stopped"); assert.equal(result.quiescent, true); assert.ok(result.maxActiveProcesses >= 2);
    assert.equal((await releaseSession(files, started.session)).event, "released");
  } finally { clearTimeout(stopTimer); }
});

it("lets the Windows helper run a command at the 300000 ms maximum and refuse one millisecond more", native, async t => {
  const f = await nativeFixture(t);
  const result = await runNativeCommand({ root: f.directory, ...f.prepared, command: "type read.txt", cwd: "", timeoutMs: 300000 });
  assert.equal(result.status, "exited"); assert.equal(result.quiescent, true); assert.equal(result.stdout, "READ_CANARY");

  const refused = await nativeFixture(t);
  await assert.rejects(runNativeCommand({ root: refused.directory, ...refused.prepared, command: "type read.txt", cwd: "", timeoutMs: 300001 }), /validation-bounds/);
});

it("stops a command started with the 300000 ms maximum, waits for actual job termination and never activates after an owner refusal", native, async t => {
  const f = await nativeFixture(t), controller = new AbortController(); let settled = 0;
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const result = await runNativeCommand({ root: f.directory, ...f.prepared, command: 'for /l %n in (1,1,100000000) do @rem waiting', cwd: "", timeoutMs: 300000 }, { signal: controller.signal, onSettled: async () => settled++ });
    assert.equal(result.status, "stopped"); assert.equal(result.quiescent, true); assert.equal(settled, 1);
  } finally { clearTimeout(timer); }
  const refused = await nativeFixture(t); let refusedSettled = 0;
  await assert.rejects(runNativeCommand({ root: refused.directory, ...refused.prepared, command: 'echo FORBIDDEN> write.txt', cwd: "", timeoutMs: 500 }, { beforeActivate: async () => { throw new Error("owner stopped"); }, onSettled: async () => refusedSettled++ }), /owner stopped/);
  assert.equal(refusedSettled, 1); assert.equal(existsSync(path.join(refused.directory, "repo/write.txt")), false);
});

it("never resumes an untrusted command when stop is queued during helper compilation", native, async t => {
  const f = await nativeFixture(t), controller = new AbortController(); let started = 0, timer;
  try {
    const result = await runNativeCommand({ root: f.directory, ...f.prepared, command: "echo FORBIDDEN> write.txt", cwd: "", timeoutMs: 5000 }, {
      signal: controller.signal,
      onSpawn: async () => { timer = setTimeout(() => controller.abort(), 150); },
      onStarted: async () => started++,
    });
    assert.equal(result.status, "stopped"); assert.equal(result.quiescent, true); assert.equal(started, 0);
    assert.equal(existsSync(path.join(f.directory, "repo/write.txt")), false);
  } finally { clearTimeout(timer); }
});

it("grants the role SID only on empty roots and refuses a launch whose prepared SID, grants or profile differ", native, async t => {
  const f = fixture(t), named = name => path.join(f.base, name);
  const [mismatched, accepted, populated, unprepared, invalid] = ["mismatched", "accepted", "populated", "unprepared", "invalid"].map(named);
  for (const directory of [mismatched, accepted]) await mkdir(directory);
  const first = await prepareNativeRoot(mismatched), second = await prepareNativeRoot(accepted);
  assert.match(first.sid, /^S-1-15-2(?:-\d+){7}$/); assert.notEqual(first.sid, second.sid);
  for (const directory of [mismatched, accepted]) writeFileSync(path.join(directory, "repo/read.txt"), "READ_CANARY");
  await assert.rejects(runNativeCommand({ root: mismatched, ...first, sid: second.sid, command: "type read.txt", cwd: "", timeoutMs: 2000 }), /profile-sid/);
  const result = await runNativeCommand({ root: accepted, ...second, command: "type read.txt", cwd: "", timeoutMs: 2000 });
  assert.equal(result.stdout, "READ_CANARY");
  for (const directory of [populated, unprepared, invalid]) for (const name of ["repo", "scratch", "runtime"]) await mkdir(path.join(directory, name), { recursive: true });
  writeFileSync(path.join(populated, "repo/early.txt"), "EARLY");
  await assert.rejects(runNativeCommand({ mode: "prepare", root: populated, profile: first.profile, command: "prepare", cwd: "", timeoutMs: 10000 }), /prepare-empty/);
  await assert.rejects(runNativeCommand({ root: unprepared, ...first, command: "type read.txt", cwd: "", timeoutMs: 2000 }), /snapshot-acl/);
  await assert.rejects(runNativeCommand({ root: invalid, profile: "stagekeeper.role.invalid", sid: first.sid, command: "type read.txt", cwd: "", timeoutMs: 2000 }), /validation-profile/);
});

it("rejects malformed command arguments before preparing or executing a snapshot", async t => {
  const f = fixture(t), broker = await createRoleCommands({ root: f.root, agent: "dev", fileBroker: f.files, runtime: {} });
  try {
    for (const args of [{ command: "echo ready", cwd: "../foreign" }, { command: "echo ready", cwd: "C:\\" }, { command: "echo ready", cwd: "src/./nested" }, { command: "echo ready", cwd: "./src" }, { command: "echo ready", cwd: "src\\..\\foreign" }, { command: "echo ready", cwd: "src " }, { command: "echo ready", cwd: "src:stream" }, { command: "echo ready", timeoutMs: 300001 }, { command: "echo ready", token: "secret" }, { command: "\0" }]) await assert.rejects(broker.call("role_command_exec", args), { name: "RoleCommandInputError" });
  } finally { await broker.close(); }
});

const runtimePath = process.env.STAGEKEEPER_TEST_WINDOWS_RUNTIME;
const hasReviewRuntime = process.platform === "win32" && runtimePath ||
  process.platform === "darwin" && (process.env.STAGEKEEPER_MACOS_RUNTIME_REQUIRED === "1" || existsSync(new URL("./macos/node/provenance.json", import.meta.url)));

it("reports scoped command input refusals and runs a long saved script through the same native HTTP role bridge", {
  skip: !hasReviewRuntime || process.env.STAGEKEEPER_ROLE_SNAPSHOT === "1", timeout: 180000,
}, async t => {
  const { base, root } = fixture(t), windows = process.platform === "win32";
  const scratch = path.join(base, "role scratch"), snapshots = path.join(base, "command snapshots");
  mkdirSync(scratch, { mode: 0o700 }); mkdirSync(snapshots, { mode: 0o700 });
  const tempKeys = windows ? ["TEMP", "TMP"] : ["TMPDIR"];
  const oldTemp = tempKeys.map(key => process.env[key]);
  for (const key of tempKeys) process.env[key] = snapshots;
  t.after(() => tempKeys.forEach((key, index) => {
    if (oldTemp[index] === undefined) delete process.env[key];
    else process.env[key] = oldTemp[index];
  }));
  const runtime = windows ? installedWindowsRuntime(runtimePath) : installedMacosRuntime();
  const agent = "plan-verifier", project = "fixture-project", events = [];
  let helpers = 0, payloads = 0, owned = true, authorized = true;
  const broker = createRoleFiles({ ":root": "deny", [root]: "read", [path.join(root, "foreign")]: "deny", [scratch]: "write" }, agent);
  const backend = await createRoleCommandBackend({ root, scratch, agent, fileBroker: broker, runtime }, {
    onSpawn: () => { helpers++; }, onStarted: () => { payloads++; },
  });
  const bridge = await roleBridge({ binding: { root } }, {}, "PRIVATE_SESSION", { agent, project }, {
    listTools: async () => ROLE_TOOLS[agent].map(name => ({ name })),
    checkSession: async () => ({ event: "owned", lifecycle: owned ? "active" : "stopping", client: "codex" }),
    authorizeTool: async () => { if (!authorized) throw new Error("PRIVATE_APPROVAL_FAILURE"); },
    callTool: async (_input, name) => {
      assert.equal(name, "agent_next");
      return { done: false, step: "verify", receipt: { runId: "fixture-run", revision: 1, stepId: "verify" } };
    },
    record: event => events.push(event),
  }, backend);
  const call = (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({
    jsonrpc: "2.0", id: "PRIVATE_REQUEST", method: "tools/call", params: { name, arguments: args },
  }) }).then(response => response.json());
  const run = args => call("role_command_exec", args);
  const command = windows ? "echo FIXTURE_CHECK" : "printf FIXTURE_CHECK";
  const assertRefusal = async (args, code, reason) => {
    const response = await run(args);
    assert.equal(response.error?.code, code);
    assert.equal(events.at(-1).commandInputReason, reason);
    assert.doesNotMatch(response.error.message, /PRIVATE_/);
    return response.error.message;
  };

  try {
    const script = "/*".padEnd(4500, "x") + `*/
const fs = require('node:fs');
const path = require('node:path');
fs.writeFileSync('src/source.cjs', 'CHANGED_COPY');
fs.writeFileSync(path.join(process.env.STAGEKEEPER_ROLE_SCRATCH, 'attempt.txt'), 'COPY_ONLY');
console.log('SCRIPT_OK');
`;
    await assertRefusal({ command }, -32000, undefined);
    assert.ok((await call("agent_next", {})).result);
    await assertRefusal({ command, project: "PRIVATE_WRONG_PROJECT" }, -32000, undefined);
    authorized = false;
    await assertRefusal({ command }, -32000, undefined);
    authorized = true;
    owned = false;
    await assertRefusal({ command }, -32000, undefined);
    owned = true;
    const badRequests = [
      [null, "arguments-type"], [[], "arguments-type"], [{ command, PRIVATE_EXTRA_FIELD: "PRIVATE_VALUE" }, "unexpected-field"],
      [{}, "command-missing"], [{ command: 123 }, "command-type"], [{ command: "  " }, "command-empty"],
      [{ command: command + "🙂".repeat(2049) }, "command-too-long"], [{ command: "node -e " + JSON.stringify(script) }, "command-too-long"],
      [{ command: command + "\0" }, "command-nul"], [{ command, cwd: "../PRIVATE_DIRECTORY", timeoutMs: 99 }, "cwd-format"],
      [{ command, timeoutMs: 300001 }, "timeout-invalid"],
    ];
    for (const [args, reason] of badRequests) await assertRefusal(args, -32602, reason);
    assert.equal(helpers, 0);
    assert.deepEqual(readdirSync(snapshots), []);

    const cwdCode = windows ? -32000 : -32602;
    const cwdMessage = await assertRefusal({ command, cwd: "src/source.cjs" }, cwdCode, "cwd-not-directory");
    assert.equal(cwdMessage, windows ? "Role request refused; stop without bypassing permissions or ownership." : "cwd must name a permitted directory");
    await assertRefusal({ command, cwd: "foreign" }, -32000, undefined);
    assert.equal(payloads, 0);

    const prefix = windows ? `${command} & rem ` : `${command} #`;
    const withinLimit = prefix + "한".repeat(4096 - prefix.length);
    assert.equal(withinLimit.length, 4096);
    const boundary = JSON.parse((await run({ command: withinLimit, project, cwd: null, timeoutMs: null })).result.content[0].text);
    assert.equal(boundary.exitCode, 0, boundary.stderr);
    assert.equal(boundary.stdout.trim(), "FIXTURE_CHECK");

    const source = path.join(scratch, "PRIVATE_CHECK.cjs");
    const write = await call("role_file_write", { path: source, content: script, expectedHash: null });
    assert.equal(write.result?.isError, false);
    const runScratch = `node -e "require(require('node:path').join(process.env.STAGEKEEPER_ROLE_SCRATCH,'PRIVATE_CHECK.cjs'))"`;
    const result = JSON.parse((await run({ command: runScratch, cwd: "." })).result.content[0].text);
    assert.equal(result.status, "exited");
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stdout.trim(), "SCRIPT_OK");
    assert.equal(result.snapshotWrites, "discarded");
    assert.equal(result.originalRepositoryWrites, false);
    assert.equal(readFileSync(path.join(root, "src/source.cjs"), "utf8"), "module.exports = 42;\n");
    assert.equal(readFileSync(source, "utf8"), script);
    assert.equal(existsSync(path.join(scratch, "attempt.txt")), false);
    assert.equal(payloads, 2);

    symlinkSync(windows ? path.join(root, "src") : "src", path.join(root, "PRIVATE_ALIAS"), windows ? "junction" : "dir");
    await assertRefusal({ command, cwd: "PRIVATE_ALIAS" }, -32000, undefined);
    assert.equal(payloads, 2);
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|FIXTURE_CHECK|SCRIPT_OK/);
  } finally { await bridge.close(); }
});

it("runs the review guide's saved script in fresh command snapshots without losing the original scratch input", {
  skip: !hasReviewRuntime || process.env.STAGEKEEPER_ROLE_SNAPSHOT === "1", timeout: 180000,
}, async t => {
  const { base, root } = fixture(t);
  const scratch = path.join(base, "review scratch");
  mkdirSync(scratch);
  const runtime = process.platform === "win32" ? installedWindowsRuntime(runtimePath) : installedMacosRuntime();
  const fileBroker = createRoleFiles({ ":root": "deny", [root]: "read", [scratch]: "write" }, "main-loop");
  const backend = await createRoleCommandBackend({ root, scratch, agent: "main-loop", fileBroker, runtime });
  t.after(() => backend.close());

  const source = path.join(scratch, "check.cjs");
  const script = [
    'const fs = require("node:fs"), assert = require("node:assert/strict");',
    'const result = require("node:path").join(process.env.STAGEKEEPER_ROLE_SCRATCH, "result.txt");',
    'fs.writeFileSync(result, "verified", { flag: "wx" });',
    'assert.equal(fs.readFileSync(result, "utf8"), "verified");',
    'console.log("review check passed");',
  ].join("\n");
  await backend.call("role_file_write", { path: source, content: script, expectedHash: null });
  for (const client of ["codex", "claude"]) {
    const guide = managedVerifyInstructions(client, "ITEM-01");
    const example = guide.match(/`(node -e [^`]+)`/);
    assert.ok(example, `Missing runnable scratch example for ${client}`);
    const result = await backend.call("role_command_exec", { command: example[1], cwd: "." });
    assert.equal(result.status, "exited");
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.stdout, /review check passed/);
    assert.equal(existsSync(path.join(scratch, "result.txt")), false);
  }
  assert.equal(readFileSync(source, "utf8"), script);
});

it("passes real pipe/network/path preflight and runs npm test/build on a fresh source snapshot", { skip: process.platform !== "win32" || !runtimePath, timeout: 180000 }, async t => {
  const runtime = installedWindowsRuntime(runtimePath); assert.equal((await verifyNativeRuntime(runtime)).event, "native-command-ready");
  const f = fixture(t);
  writeFileSync(path.join(f.root, "package.json"), JSON.stringify({ scripts: { test: "node --test source.test.cjs", build: "node build.cjs" } }));
  writeFileSync(path.join(f.root, "source.test.cjs"), 'require("node:test")("source",()=>require("node:assert/strict").equal(require("./src/source.cjs"),42));');
  writeFileSync(path.join(f.root, "build.cjs"), 'require("node:fs").writeFileSync("built.txt",String(require("./src/source.cjs"))); console.log("BUILD_READY");');
  const broker = await createRoleCommands({ root: f.root, agent: "dev", fileBroker: f.files, runtime });
  try {
    const first = await broker.call("role_command_exec", { command: "npm run test && npm run build", cwd: "." });
    assert.equal(first.exitCode, 0); assert.equal(first.status, "exited"); assert.match(first.stdout, /BUILD_READY/);
    assert.equal(first.originalRepositoryWrites, false); assert.equal(first.snapshotWrites, "discarded"); assert.equal(existsSync(path.join(f.root, "built.txt")), false);
    for (const name of ["grantMs", "snapshotMs", "scratchMs", "runtimeMs", "commandMs"]) assert.ok(Number.isInteger(first.timings[name]) && first.timings[name] >= 0, name);
    assert.ok(Number.isInteger(first.aclMs) && first.aclMs >= 0, "aclMs");
    const source = path.join(f.root, "src/source.cjs"); f.files.call("role_file_write", { path: source, expectedHash: digest(readFileSync(source)), content: "module.exports = 41;\n" });
    const failed = await broker.call("role_command_exec", { command: "npm run test" });
    assert.notEqual(failed.exitCode, 0); assert.notEqual(first.snapshotHash, failed.snapshotHash);
  } finally { await broker.close(); }
});
