import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { it } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { installedMacosRuntime } from "./macos-runtime.mjs";
import { createMacosCommands, runMacosCommand } from "./macos-commands.mjs";
import { createRoleFiles } from "./role-files.mjs";
import * as sessions from "./local-session.mjs";

let runtime;
try {
  if (process.platform === "darwin") runtime = installedMacosRuntime(process.env.STAGEKEEPER_MANAGED_TEST_RUNTIME);
} catch (error) {
  if (process.env.STAGEKEEPER_MACOS_RUNTIME_REQUIRED === "1") throw error;
}
const native = { skip: !runtime && "Packaged macOS runtime required", timeout: 60000 };
const local = { timeout: 5000 };

function fixture(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(tmpdir()), "harness-command-"));
  const root = path.join(base, "repo"), scratch = path.join(base, "scratch"), directory = path.join(base, "state");
  for (const target of [root, scratch, directory]) fs.mkdirSync(target);
  t.after(() => fs.rmSync(base, { recursive: true }));
  const files = sessions.stateFiles(directory), session = "settlement-fixture";
  const binding = { root, server: "fixture", project: "settlement", configHash: "a".repeat(64), tokenHash: "b".repeat(64) };
  sessions.atomicWrite(files.policy, { schemaVersion: 1, session, commit: false, propose: false });
  sessions.atomicWrite(files.lock, sessions.residentLock({ session, binding, client: "codex", host: "fixture", at: new Date().toISOString() }));
  return { base, root, scratch, files, session, binding, state: () => sessions.readState(files).lock };
}

function armLockFault(t, files, error, count) {
  let attempts = 0;
  const open = fs.openSync;
  let armed = false;
  fs.openSync = function (file, flags, mode) {
    if (armed && file === files.lock + ".tmp" && flags === "wx") {
      if (++attempts <= count) throw error;
    }
    return open(file, flags, mode);
  };
  syncBuiltinESMExports();
  t.after(() => { fs.openSync = open; syncBuiltinESMExports(); });
  return { arm() { armed = true; }, disarm() { armed = false; }, get attempts() { return attempts; } };
}

function mockBackoff(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  syncBuiltinESMExports();
  t.after(() => { t.mock.timers.reset(); syncBuiltinESMExports(); });
}

function lifecycle(f, diagnostics = []) {
  return {
    onSpawn: child => sessions.registerChild(f.files, f.session, f.binding, child),
    onSettled: child => sessions.settleChild(f.files, f.session, child),
    onMacosCommandSettled: (child, onWriteFailure) => sessions.settleMacosCommandChild(f.files, f.session, f.binding, child, onWriteFailure),
    onMacosCommandDiagnostic: row => diagnostics.push(row),
  };
}

it("recovers the registered native child after transient lock ENOSPC while preserving the first failure", native, async t => {
  const f = fixture(t), diagnostics = [];
  const fault = armLockFault(t, f.files, Object.assign(new Error("private-path-raw-error"), { code: "ENOSPC" }), 2);
  const command = "printf 'launched\n' >> ../scratch/executions";
  await assert.rejects(runMacosCommand({ root: f.base, runtime: runtime.directory, command, cwd: "", timeoutMs: 10000 },
    { ...lifecycle(f, diagnostics), onStarted: fault.arm }), error => {
    assert.equal(error.code, "corrupt-state");
    assert.equal(error.diagnostic?.systemCode, "ENOSPC");
    return true;
  });
  assert.equal(fs.readFileSync(path.join(f.scratch, "executions"), "utf8"), "launched\n");
  assert.equal(sessions.recordedChildren(f.state()).length, 0);
  assert.equal(f.state().lifecycle, "active");
  assert.equal(fault.attempts, 3);
  assert.deepEqual(diagnostics, [{ event: "macos-command-settlement", phase: "settlement", systemCode: "ENOSPC", outcome: "settled" }]);
  assert.equal(fs.existsSync(f.base), true);
});

const diskError = code => Object.assign(new Error("private-path-raw-error"), { code });
const command = "printf launched >> ../scratch/executions";
const request = (f, source = command) => ({ root: f.base, runtime: runtime.directory, command: source, cwd: "", timeoutMs: 10000 });
const row = (phase, systemCode, outcome) => ({ event: "macos-command-settlement", phase, systemCode, outcome });

it("stops renewing ownership after monitor refusal while the native supervisor is still closing",
  { ...local, skip: process.platform !== "darwin" && "macOS supervisor required" }, async t => {
    const f = fixture(t), diagnostics = [];
    const fault = armLockFault(t, f.files, diskError("ENOSPC"), 1);
    const child = Object.assign(new EventEmitter(), { pid: 99401, stdin: new PassThrough(), stdout: new PassThrough(),
      stderr: new PassThrough(), kill() {} });
    const originalSpawn = childProcess.spawn, originalScan = childProcess.execFileSync;
    let reportStarted, reportStop, monitorFailure, scans = 0, closing = false;
    const started = new Promise(resolve => { reportStarted = resolve; });
    const stopped = new Promise(resolve => { reportStop = resolve; });
    child.stdin.on("data", chunk => {
      if (chunk.toString() === "start\n") child.stdout.write("__stagekeeper_native_started__\r\n");
      if (chunk.toString() === "stop\n") reportStop();
    });
    childProcess.spawn = executable => {
      assert.equal(executable, path.join(f.base, "bin/node"));
      return child;
    };
    childProcess.execFileSync = executable => {
      assert.equal(executable, path.join(f.base, "sandbox-identity"));
      assert.equal(closing, true);
      scans++;
      return JSON.stringify({ selfSandboxed: 0, quiescent: true,
        rounds: Array.from({ length: 3 }, () => ({ errors: 0, overflow: 0, untimed: 0, matches: [] })) });
    };
    t.mock.timers.enable({ apis: ["setInterval"] });
    syncBuiltinESMExports();
    t.after(() => {
      t.mock.timers.reset();
      childProcess.spawn = originalSpawn;
      childProcess.execFileSync = originalScan;
      syncBuiltinESMExports();
    });
    let activated = false;
    const originalSeenAt = f.state().seenAt;
    const rejected = assert.rejects(runMacosCommand({ root: f.base, runtime: f.base, command, cwd: "", timeoutMs: 10000 }, {
      ...lifecycle(f, diagnostics), onStarted() { activated = true; reportStarted(); },
      async beforeActivate() {
        if (!activated) return;
        fault.arm();
        try {
          await sessions.withGuard(f.files, () => {
            const lock = f.state();
            lock.seenAt = "2026-01-01T00:00:00.000Z";
            sessions.atomicWrite(f.files.lock, lock);
          });
        } catch (error) { monitorFailure ??= error; throw error; }
        finally { fault.disarm(); }
      },
    }), error => error === monitorFailure && error.diagnostic?.systemCode === "ENOSPC");
    try {
      await started;
      t.mock.timers.tick(200);
      await stopped;
      await nextTurn();
      t.mock.timers.tick(200);
      await nextTurn();
      assert.equal(scans, 0);
      assert.equal(sessions.recordedChildren(f.state()).length, 1);
      assert.equal(fault.attempts, 1);
      assert.equal(f.state().seenAt, originalSeenAt);
    } finally {
      closing = true;
      child.emit("close", 0);
      child.stdout.end();
      child.stderr.end();
      await rejected;
    }
    assert.equal(scans, 1);
    assert.equal(sessions.recordedChildren(f.state()).length, 0);
    assert.deepEqual(diagnostics, [row("monitor", "ENOSPC", "settled")]);
  });

for (const [code, faults, expectedAttempts] of [["ENOSPC", 4, 4], ["EIO", 1, 1]]) {
  it(`preserves the registered sandbox after ${code} makes its permitted settlement attempts fail`, native, async t => {
    const f = fixture(t), diagnostics = [];
    const other = { pid: 99400, nonce: "separate-registration" };
    await sessions.registerChild(f.files, f.session, f.binding, other);
    const fault = armLockFault(t, f.files, diskError(code), faults);
    let child;
    await assert.rejects(runMacosCommand(request(f), { ...lifecycle(f, diagnostics), onStarted(identity) { child = identity; fault.arm(); } }), error => {
      assert.equal(error.diagnostic?.systemCode, code);
      return true;
    });
    const identity = ({ pid, nonce, sandbox }) => [pid, nonce, sandbox];
    assert.deepEqual(sessions.recordedChildren(f.state()).map(identity), [identity(other), identity(child)]);
    assert.equal(f.state().lifecycle, "active");
    assert.equal(fs.existsSync(f.files.stop), false);
    assert.equal(fs.existsSync(f.files.lock + ".tmp"), false);
    assert.equal(fs.readFileSync(path.join(f.scratch, "executions"), "utf8"), "launched");
    assert.equal(fault.attempts, expectedAttempts);
    assert.deepEqual(diagnostics, [row("settlement", code, "retained")]);
  });
}

it("waits 250, 500 and 1000 ms outside the guard before the three possible ENOSPC retries", local, async t => {
  const f = fixture(t), child = { pid: 99300, nonce: "fixture-command", sandbox: { kind: "macos-seatbelt-v1", root: f.base } };
  await sessions.registerChild(f.files, f.session, f.binding, child);
  const fault = armLockFault(t, f.files, diskError("ENOSPC"), 4);
  mockBackoff(t);
  fault.arm();
  const saved = sessions.settleMacosCommandChild(f.files, f.session, f.binding, child);
  const rejection = assert.rejects(saved, error => error.diagnostic?.systemCode === "ENOSPC");
  await nextTurn();
  for (const [attempt, wait] of [[1, 250], [2, 500], [3, 1000]]) {
    assert.equal(fault.attempts, attempt);
    assert.equal(fs.existsSync(f.files.guard), false);
    t.mock.timers.tick(wait - 1);
    await nextTurn();
    assert.equal(fault.attempts, attempt);
    t.mock.timers.tick(1);
    await nextTurn();
    assert.equal(fault.attempts, attempt + 1);
  }
  await rejection;
  t.mock.timers.tick(5000);
  assert.equal(fault.attempts, 4);
  assert.equal(sessions.recordedChildren(f.state()).length, 1);
});

for (const replacement of ["session", "binding", "pid", "nonce", "sandbox", "absent", "ambiguous"]) {
  it(`rechecks a changed ${replacement} while the guard is free during ENOSPC backoff`, local, async t => {
    const f = fixture(t);
    const child = { pid: 99300, nonce: "fixture-command", sandbox: { kind: "macos-seatbelt-v1", root: f.base } };
    await sessions.registerChild(f.files, f.session, f.binding, child);
    const fault = armLockFault(t, f.files, diskError("ENOSPC"), 1);
    mockBackoff(t);
    let onFailure;
    const failed = new Promise(resolve => { onFailure = resolve; });
    fault.arm();
    const pending = sessions.settleMacosCommandChild(f.files, f.session, f.binding, child, onFailure);
    const failure = await Promise.race([failed, pending]);
    assert.equal(failure.diagnostic?.systemCode, "ENOSPC");
    assert.equal(fs.existsSync(f.files.guard), false);
    fault.disarm();
    await sessions.withGuard(f.files, () => {
      const lock = f.state(), registered = sessions.recordedChildren(lock)[0];
      if (replacement === "session") {
        lock.id = "other-session";
        sessions.atomicWrite(f.files.policy, { schemaVersion: 1, session: lock.id, commit: false, propose: false });
      } else if (replacement === "binding") lock.binding.project = "other-project";
      else if (replacement === "pid") registered.pid++;
      else if (replacement === "nonce") registered.nonce = "other-nonce";
      else if (replacement === "sandbox") registered.sandbox.root = f.scratch;
      else if (replacement === "absent") lock.children = lock.children.filter(record => record !== registered);
      else if (replacement === "ambiguous") lock.children.push({ ...registered });
      sessions.atomicWrite(f.files.lock, lock);
    });
    const expected = fs.readFileSync(f.files.lock, "utf8");
    fault.arm();
    t.mock.timers.tick(250);
    assert.equal((await pending).event, "replaced");
    assert.equal(fs.readFileSync(f.files.lock, "utf8"), expected);
    assert.equal(fault.attempts, 1);
    assert.equal(fs.existsSync(f.files.guard), false);
  });
}

it("does not reattempt or rewrite the lock after a guard ENOSPC", local, async t => {
  const f = fixture(t);
  const child = { pid: 99300, nonce: "fixture-command", sandbox: { kind: "macos-seatbelt-v1", root: f.base } };
  await sessions.registerChild(f.files, f.session, f.binding, child);
  const expected = fs.readFileSync(f.files.lock, "utf8"), mkdir = fs.mkdirSync;
  let guardAttempts = 0;
  fs.mkdirSync = function (directory, options) {
    if (directory === f.files.guard) { guardAttempts++; throw diskError("ENOSPC"); }
    return mkdir(directory, options);
  };
  syncBuiltinESMExports();
  t.after(() => { fs.mkdirSync = mkdir; syncBuiltinESMExports(); });
  await assert.rejects(sessions.settleMacosCommandChild(f.files, f.session, f.binding, child), error => {
    assert.deepEqual(error.diagnostic, { phase: "guard-create", target: "guard", errorKind: "Error", systemCode: "ENOSPC" });
    return true;
  });
  assert.equal(guardAttempts, 1);
  assert.equal(fs.readFileSync(f.files.lock, "utf8"), expected);
});

it("preserves the actual monitor failure after the final settlement recovers from its first ENOSPC", native, async t => {
  const f = fixture(t), diagnostics = [];
  const monitor = new Error("private monitor text");
  const fault = armLockFault(t, f.files, diskError("ENOSPC"), 1);
  let started = false;
  await assert.rejects(runMacosCommand(request(f, command + "; exec /bin/sleep 5"), {
    ...lifecycle(f, diagnostics), onStarted() { started = true; }, beforeActivate() {
      if (started && fs.existsSync(path.join(f.scratch, "executions"))) { fault.arm(); throw monitor; }
    },
  }), error => error === monitor);
  assert.equal(sessions.recordedChildren(f.state()).length, 0);
  assert.equal(fault.attempts, 2);
  assert.equal(fs.readFileSync(path.join(f.scratch, "executions"), "utf8"), "launched");
  assert.deepEqual(diagnostics, [row("monitor", null, "settled")]);
});

it("keeps the earlier native failure when the verified settlement returns a replaced registration", native, async t => {
  const f = fixture(t), diagnostics = [], first = new Error("native failure before cleanup");
  let confirmed = 0;
  await assert.rejects(runMacosCommand(request(f, "exec /bin/sleep 2"), { ...lifecycle(f, diagnostics),
    onStarted() { throw first; }, onMacosCommandSettled() { confirmed++; return { event: "replaced" }; },
  }), error => error === first);
  assert.equal(confirmed, 1);
  assert.equal(sessions.recordedChildren(f.state()).length, 1);
  assert.deepEqual(diagnostics, [row("activation", null, "replaced")]);
});

it("does not start or retry the native command when ownership fails before activation", native, async t => {
  const f = fixture(t), diagnostics = [];
  const inactive = new Error("not active");
  const fault = armLockFault(t, f.files, diskError("ENOSPC"), 1);
  await assert.rejects(runMacosCommand(request(f), { ...lifecycle(f, diagnostics), beforeActivate() { fault.arm(); throw inactive; },
    onMacosCommandSettled() { assert.fail("No active command has proven quiescence"); } }), error => error === inactive);
  assert.equal(sessions.recordedChildren(f.state()).length, 1);
  assert.equal(fault.attempts, 1);
  assert.equal(fs.existsSync(path.join(f.scratch, "executions")), false);
  assert.deepEqual(diagnostics, [row("activation", null, "retained")]);
});

it("does not attempt any registration removal if the parent's quiescence proof fails", native, async t => {
  const f = fixture(t), diagnostics = [];
  const scanner = path.join(runtime.directory, "sandbox-identity"), execFileSync = childProcess.execFileSync;
  let checks = 0, settlements = 0;
  const refused = diskError("ENOSPC");
  childProcess.execFileSync = function (file, args, options) {
    if (file === scanner && path.dirname(args[0]) === f.base) { checks++; throw refused; }
    return execFileSync(file, args, options);
  };
  syncBuiltinESMExports();
  t.after(() => { childProcess.execFileSync = execFileSync; syncBuiltinESMExports(); });
  await assert.rejects(runMacosCommand(request(f), { ...lifecycle(f, diagnostics), onMacosCommandSettled() { settlements++; },
    onSettled() { settlements++; } }), error => error === refused);
  assert.equal(sessions.recordedChildren(f.state()).length, 1);
  assert.equal(settlements, 0);
  assert.equal(checks, 2);
  assert.deepEqual(diagnostics, [row("quiescence", "ENOSPC", "retained")]);
});

it("keeps the legacy immediate settlement fallback when the Codex lifecycle hook is absent", native, async t => {
  const f = fixture(t), fault = armLockFault(t, f.files, diskError("EIO"), 1);
  const hooks = lifecycle(f);
  delete hooks.onMacosCommandSettled;
  await assert.rejects(runMacosCommand(request(f), { ...hooks, onStarted: fault.arm }), error => error.diagnostic?.systemCode === "EIO");
  assert.equal(fault.attempts, 2);
  assert.equal(sessions.recordedChildren(f.state()).length, 0);
  assert.equal(fs.readFileSync(path.join(f.scratch, "executions"), "utf8"), "launched");
});

it("settles an ordinary timed-out command without reporting a storage failure", native, async t => {
  const f = fixture(t), diagnostics = [];
  const result = await runMacosCommand({ ...request(f, "exec /bin/sleep 3"), timeoutMs: 300 }, lifecycle(f, diagnostics));
  assert.deepEqual([result.status, result.quiescent, result.exitCode], ["timeout", true, -1]);
  assert.equal(sessions.recordedChildren(f.state()).length, 0);
  assert.deepEqual(diagnostics, []);
});

it("does not retry a forged storage failure or let diagnostic output change the first failure", native, async t => {
  const f = fixture(t), diagnostics = [];
  const hostile = Object.assign(new Error("private diagnostic text"), { diagnostic: { phase: "state-write", target: "lock", systemCode: "ENOSPC" } });
  let attempts = 0;
  await assert.rejects(runMacosCommand(request(f), { ...lifecycle(f), onMacosCommandSettled() { attempts++; throw hostile; },
    onMacosCommandDiagnostic(value) { diagnostics.push(value); throw new Error("Diagnostic sink unavailable"); } }), error => error === hostile);
  assert.equal(attempts, 1);
  assert.equal(sessions.recordedChildren(f.state()).length, 1);
  assert.deepEqual(diagnostics, [row("settlement", null, "retained")]);
});

for (const replaceSnapshot of [false, true]) {
  it(`settlement recovery ${replaceSnapshot ? "preserves a replacement at" : "discards"} only the backend-owned command snapshot`, native, async t => {
    const f = fixture(t), diagnostics = [], fault = armLockFault(t, f.files, diskError("ENOSPC"), 1);
    const hooks = lifecycle(f, diagnostics);
    let snapshot;
    const fileBroker = createRoleFiles({ ":root": "deny", [f.root]: "read", [f.scratch]: "write" }, "main-loop");
    const backend = await createMacosCommands({ agent: "main-loop", root: f.root, scratch: f.scratch, runtime, fileBroker }, {
      ...hooks, onSpawn(identity) {
        snapshot = identity.sandbox.root;
        t.after(() => fs.rmSync(snapshot, { force: true, recursive: true }));
        return hooks.onSpawn(identity);
      }, onStarted: fault.arm, async onMacosCommandSettled(identity, onFailure) {
        const result = await hooks.onMacosCommandSettled(identity, onFailure);
        if (replaceSnapshot) {
          fs.renameSync(snapshot, path.join(f.base, "previous-command-snapshot"));
          fs.mkdirSync(snapshot);
          fs.writeFileSync(path.join(snapshot, "do-not-delete"), "replacement");
        }
        return result;
      },
    });
    t.after(() => backend.close());
    await assert.rejects(backend.call("role_command_exec", { command }), error => error.diagnostic?.systemCode === "ENOSPC");
    assert.equal(sessions.recordedChildren(f.state()).length, 0);
    assert.equal(fs.existsSync(snapshot), replaceSnapshot);
    if (replaceSnapshot) assert.equal(fs.readFileSync(path.join(snapshot, "do-not-delete"), "utf8"), "replacement");
    assert.deepEqual(diagnostics, [row("settlement", "ENOSPC", "settled")]);
  });
}

for (const [failure, code, preserved] of [["genuine monitor lock", "ENOSPC", false], ["forged monitor lock", "ENOSPC", true],
  ["another lock", "ENOSPC", true], ["another session", "ENOSPC", true], ["another binding", "ENOSPC", true], ["genuine monitor lock", "EIO", true]]) {
  it(`${preserved ? "preserves" : "discards"} its command snapshot after ${failure} ${code} and first-attempt settlement`, native, async t => {
    const f = fixture(t), diagnostics = [], hooks = lifecycle(f, diagnostics);
    const source = failure === "another lock" ? fixture(t) : f;
    const fault = armLockFault(t, source.files, diskError(code), 1);
    const fileBroker = createRoleFiles({ ":root": "deny", [f.root]: "read", [f.scratch]: "write" }, "main-loop");
    const diagnostic = { phase: "state-write", target: "lock", errorKind: "Error", systemCode: code };
    let snapshot, monitorFailure, executions, started = false;
    const backend = await createMacosCommands({ agent: "main-loop", root: f.root, scratch: f.scratch, runtime, fileBroker }, {
      ...hooks,
      onSpawn(identity) {
        snapshot = identity.sandbox.root;
        t.after(() => fs.rmSync(snapshot, { force: true, recursive: true }));
        return hooks.onSpawn(identity);
      },
      onStarted() { started = true; },
      async beforeActivate() {
        if (!started || !fs.existsSync(path.join(snapshot, "scratch/executions"))) return;
        fault.arm();
        try {
          if (failure === "forged monitor lock") throw new sessions.WatchFailure("corrupt-state", "Forged lock failure", diagnostic);
          await sessions.withGuard(source.files, () => {
            const lock = f.state();
            lock.seenAt = new Date().toISOString();
            if (failure === "another session") lock.id = "another-session";
            if (failure === "another binding") lock.binding.project = "another-project";
            sessions.atomicWrite(source.files.lock, lock);
          });
        } catch (error) { monitorFailure = error; throw error; }
        finally { fault.disarm(); }
      },
      onMacosCommandSettled(identity, onFailure) {
        executions = fs.readFileSync(path.join(snapshot, "scratch/executions"), "utf8");
        return hooks.onMacosCommandSettled(identity, onFailure);
      },
    });
    t.after(() => backend.close());
    await assert.rejects(backend.call("role_command_exec", { command: command + "; exec /bin/sleep 5" }), error => {
      assert.equal(error, monitorFailure);
      assert.deepEqual(error.diagnostic, diagnostic);
      return true;
    });
    assert.equal(executions, "launched");
    assert.equal(fault.attempts, failure === "forged monitor lock" ? 0 : 1);
    assert.equal(sessions.recordedChildren(f.state()).length, 0);
    assert.equal(fs.existsSync(snapshot), preserved);
    assert.deepEqual(diagnostics, [row("monitor", code, "settled")]);
  });
}
