import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { it, mock } from "node:test";
import { checkMoveRefusal } from "./move-check.mjs";
import { MAC_PROFILE } from "./process-usage-probe.mjs";
import { WINDOWS_MOVE_PROFILE, inspectWorktreeUsage } from "./process-usage.mjs";

const nativeMac = process.platform === "darwin" && process.getuid?.() > 0 && process.getuid() === process.geteuid?.();

async function onPlatform(platform, run) {
  const original = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...original, value: platform });
  try { return await run(); } finally { Object.defineProperty(process, "platform", original); }
}

async function scratch(t) {
  const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), "usage-runtime-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function completedObserver(stdout) {
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.pid = 1900000000; child.exitCode = null; child.signalCode = null; child.kill = () => true;
  queueMicrotask(() => { child.stdout.end(stdout); child.stderr.end(""); child.exitCode = 0; child.emit("close", 0, null); });
  return child;
}

it("keeps an unsupported platform unknown without filesystem access or an observer", async () => {
  const refused = () => { throw new Error("unexpected I/O"); };
  const guards = [mock.method(childProcess, "spawn", refused), mock.method(childProcess, "fork", refused), mock.method(fs, "lstat", refused),
    mock.method(fs, "realpath", refused), mock.method(fs, "stat", refused), mock.method(fs, "mkdir", refused)];
  try {
    const result = await onPlatform("linux", () => inspectWorktreeUsage({ worktreePath: os.tmpdir() }));
    assert.equal(result.status, "unknown") ;
    assert.equal(result.capability.status, "unqualified");
    assert.equal(result.capability.profile, null);
    assert.equal(result.observationPerformed, false);
    assert.equal(result.observation.coverageComplete, false);
    assert.equal(result.observer.state, "not-started");
    assert.deepEqual(result.reasons, ["unsupported-platform"]);
    for (const guard of guards) assert.equal(guard.mock.callCount(), 0);
  } finally { for (const guard of guards) guard.mock.restore(); }
});

it("rejects caller qualification, mode, and unknown-bypass options", async () => {
  for (const extra of [{ qualified: true }, { mode: "qualification" }, { profile: MAC_PROFILE }, { allowUnknown: true }]) {
    const result = await inspectWorktreeUsage({ worktreePath: os.tmpdir(), ...extra });
    assert.deepEqual(result.reasons, ["invalid-input"]);
    assert.equal(result.capability.status, "unqualified") ;
    assert.equal(result.observationPerformed, false);
  }
});

it("validates inputs and cancellation before any observation", async () => {
  for (const options of [null, {}, { worktreePath: "relative" }, { worktreePath: os.tmpdir(), observationTimeoutMs: 0 }, { worktreePath: os.tmpdir(), signal: {} }]) {
    assert.deepEqual((await inspectWorktreeUsage(options)).reasons, ["invalid-input"]);
  }
  const result = await inspectWorktreeUsage({ worktreePath: os.tmpdir(), signal: AbortSignal.abort() });
  assert.deepEqual(result.reasons, ["cancelled"]);
  assert.equal(result.observationPerformed, false);
});

it("does not extend qualification to an elevated macOS identity", { skip: process.platform !== "darwin" && "macOS identity rule" }, async () => {
  const identity = mock.method(process, "getuid", () => 0);
  const spawn = mock.method(childProcess, "spawn", () => { throw new Error("unexpected observer"); });
  const fork = mock.method(childProcess, "fork", () => { throw new Error("unexpected canary"); });
  try {
    const result = await inspectWorktreeUsage({ worktreePath: os.tmpdir() });
    assert.equal(result.capability.status, "unqualified");
    assert.deepEqual(result.reasons, ["unqualified-profile"]);
    assert.equal(result.observationPerformed, false);
    assert.equal(spawn.mock.callCount() + fork.mock.callCount(), 0);
  } finally { identity.mock.restore(); spawn.mock.restore(); fork.mock.restore(); }
});

it("leaves macOS unqualified when the observation misses the canary", { skip: !nativeMac && "native macOS canary" }, async t => {
  const target = path.join(await scratch(t), "work");
  await fs.mkdir(target);
  const spawn = mock.method(childProcess, "spawn", file => completedObserver(file === "/bin/ps"
    ? String(process.getuid()) + " 123 S Mon Nov 17 10:00:00 2026\n" : "p123\0\nfcwd\0n" + target + "\0\n"));
  try {
    const result = await inspectWorktreeUsage({ worktreePath: target });
    assert.equal(result.status, "unknown");
    assert.equal(result.capability.status, "unqualified");
    assert.equal(result.capability.reason, "self-check-failed");
    assert.deepEqual(result.reasons, ["self-check-failed"]);
  } finally { spawn.mock.restore(); }
});

it("qualifies Windows only when the OS refuses to move a folder in use", { skip: process.platform !== "win32" && "native Windows move refusal" }, async t => {
  const parent = await scratch(t), target = path.join(parent, "work");
  await fs.mkdir(target);
  const result = await inspectWorktreeUsage({ worktreePath: target });
  assert.equal(result.capability.status, "qualified", JSON.stringify(result));
  assert.equal(result.capability.profile, WINDOWS_MOVE_PROFILE);
  assert.equal(result.status, "unknown");
  assert.equal(result.observer.state, "settled");
  assert.deepEqual(result.reasons, ["decided-by-move"]);
  assert.deepEqual(await fs.readdir(parent), ["work"]);
});

it("reports a move that the filesystem does not refuse and leaves no scratch folder", { skip: process.platform === "win32" && "Windows refuses the move" }, async t => {
  const parent = await scratch(t);
  const result = await checkMoveRefusal(parent);
  assert.deepEqual(result, { reason: "move-not-refused", settled: true });
  assert.deepEqual(await fs.readdir(parent), []);
});

it("refuses the move self-check when the parent folder cannot hold a scratch folder", async t => {
  const missing = path.join(await scratch(t), "missing");
  assert.deepEqual(await checkMoveRefusal(missing), { reason: "self-check-failed", settled: true });
});
