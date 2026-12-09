import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { mkdirSync, renameSync } from "node:fs";
import { it, mock } from "node:test";
import { probeWorktreeUsage as inspectWorktreeUsage } from "./process-usage-probe.mjs";
import { decodeLsofName, parseProcessInventory, parseLsofCwds, reconcileProcessInventory } from "./process-usage-protocol.mjs";

const nativePlatform = process.platform === "darwin";

it("decodes lsof names without losing UTF-8 or conflating literal backslashes", () => {
  assert.equal(decodeLsofName("/tmp/한글"), "/tmp/한글") ;
  assert.equal(decodeLsofName("/tmp/\\xed\\x95\\x9c"), "/tmp/한");
  assert.equal(decodeLsofName("/tmp/literal\\\\path"), "/tmp/literal\\path");
  assert.equal(decodeLsofName("/tmp/line\\nbreak"), "/tmp/line\nbreak");
  for (const name of ["/tmp/caret^A", "/tmp/\\q", "/tmp/\\xff"]) assert.throws(() => decodeLsofName(name));
});

it("parses NUL fields and NL sets and refuses incomplete cwd records", () => {
  const rows = parseLsofCwds(Buffer.from("p12\0\nfcwd\0n/tmp/a\0\np13\0\nfcwd\0n/tmp/b\0\n"));
  assert.equal(rows.get(12), "/tmp/a") ;
  assert.equal(rows.get(13), "/tmp/b");
  for (const body of ["p12\0\nfcwd\0", "p12\0\nn/tmp/a\0\n", "p12\0\nf1\0n/tmp/a\0\n", "p12\0\nfcwd\0n/tmp/a"]) {
    assert.throws(() => parseLsofCwds(Buffer.from(body)));
  }
});

it("requires stable independent population and every required cwd", () => {
  const inventory = parseProcessInventory(Buffer.from("501 12 S Mon Nov 17 10:00:00 2026\n0 3 S Mon Nov 17 10:00:00 2026\n501 14 Z Mon Nov 17 10:00:00 2026\n"), 501);
  assert.deepEqual([...inventory.keys()], [12]);
  assert.deepEqual(reconcileProcessInventory(inventory, inventory, new Map([[12, "/tmp/a"]])).reasons, []);
  assert.deepEqual(reconcileProcessInventory(inventory, inventory, new Map()).reasons, ["incomplete-coverage"]);
  assert.deepEqual(reconcileProcessInventory(inventory, new Map([[12, "new-start"]]), new Map([[12, "/tmp/a"]])).reasons, ["population-changed"]);
  assert.throws(() => parseProcessInventory(Buffer.from("missing fields"), 501));
});

it("rejects invalid inputs and pre-cancellation before spawning", async () => {
  const spawn = mock.method(childProcess, "spawn", () => { throw new Error("unexpected spawn"); });
  const fork = mock.method(childProcess, "fork", () => { throw new Error("unexpected canary"); });
  try {
    for (const options of [null, {}, { worktreePath: "relative" }, { worktreePath: os.tmpdir(), observationTimeoutMs: 0 },
      { worktreePath: os.tmpdir(), observationTimeoutMs: 20001 }, { worktreePath: os.tmpdir(), signal: {} }]) {
      const result = await inspectWorktreeUsage(options);
      assert.deepEqual(result.reasons, ["invalid-input"]);
      assert.equal(result.observer.state, "not-started");
    }
    const result = await inspectWorktreeUsage({ worktreePath: os.tmpdir(), signal: AbortSignal.abort() });
    assert.deepEqual(result.reasons, ["cancelled"]);
    assert.equal(spawn.mock.callCount() + fork.mock.callCount(), 0);
  } finally { spawn.mock.restore(); fork.mock.restore(); }
});

it("reports an unsupported OS without an observer", { skip: nativePlatform }, async () => {
  const result = await inspectWorktreeUsage({ worktreePath: os.tmpdir() });
  assert.deepEqual(result.reasons, ["unsupported-platform"]);
});

function observerDouble(mode, onStarted) {
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.pid = 1900000000; child.exitCode = null; child.signalCode = null;
  child.kill = signal => {
    if (mode === "unsettled") return false;
    child.signalCode = signal;
    queueMicrotask(() => child.emit("close", null, signal));
    return true;
  };
  queueMicrotask(() => {
    onStarted?.();
    if (mode === "large") child.stdout.write(Buffer.alloc(16 * 1024 * 1024 + 1));
    if (mode === "large-stderr") child.stderr.write(Buffer.alloc(16 * 1024 * 1024 + 1));
    if (mode === "unavailable") { child.emit("error", Object.assign(new Error("private-data"), { code: "ENOENT" })); child.emit("close", -1, null); }
  });
  return child;
}

for (const [mode, expected] of [["unavailable", "observer-unavailable"], ["large", "output-limit"], ["large-stderr", "output-limit"], ["hang", "observation-timeout"]]) {
  it("bounds observer failure: " + mode, { skip: !nativePlatform }, async () => {
    const spawn = mock.method(childProcess, "spawn", () => observerDouble(mode));
    try {
      const result = await inspectWorktreeUsage({ worktreePath: await realpath(os.tmpdir()), observationTimeoutMs: 100 });
      assert.equal(result.status, "unknown");
      assert.deepEqual(result.reasons, [expected]);
      assert.equal(result.observer.state, "settled");
      assert.equal(JSON.stringify(result).includes("private-data"), false);
    } finally { spawn.mock.restore(); }
  });
}

it("cancels its observer and retains unknown even after partial output", { skip: !nativePlatform }, async () => {
  const controller = new AbortController();
  const spawn = mock.method(childProcess, "spawn", () => observerDouble("hang", () => controller.abort()));
  try {
    const result = await inspectWorktreeUsage({ worktreePath: await realpath(os.tmpdir()), signal: controller.signal });
    assert.deepEqual(result.reasons, ["cancelled"]);
    assert.equal(result.observer.state, "settled");
  } finally { spawn.mock.restore(); }
});

it("N10: preserves an unsettled observer instead of waiting without a bound", { skip: !nativePlatform }, async () => {
  const spawn = mock.method(childProcess, "spawn", () => observerDouble("unsettled"));
  try {
    const result = await inspectWorktreeUsage({ worktreePath: await realpath(os.tmpdir()), observationTimeoutMs: 10 });
    assert.deepEqual(result.reasons, ["observer-unsettled"]);
    assert.equal(result.observer.state, "unsettled");
    assert.equal(result.observation.coverageComplete, false);
  } finally { spawn.mock.restore(); }
});

it("does not disguise programming errors as an ordinary unknown result", { skip: !nativePlatform }, async () => {
  const spawn = mock.method(childProcess, "spawn", () => { throw new TypeError("broken adapter"); });
  try {
    await assert.rejects(inspectWorktreeUsage({ worktreePath: await realpath(os.tmpdir()) }), /broken adapter/);
  } finally { spawn.mock.restore(); }
});

function completedObserver(stdout, stderr = "") {
  const child = observerDouble("complete");
  queueMicrotask(() => {
    child.stdout.end(stdout); child.stderr.end(stderr); child.exitCode = 0; child.emit("close", 0, null);
  });
  return child;
}

function protocolResponse(file, rows) {
  if (file === "/bin/ps") return rows.map(([pid]) => String(process.getuid()) + " " + pid + " S Mon Nov 17 10:00:00 2026\n").join("");
  return rows.map(([pid, cwd]) => "p" + pid + "\0\nfcwd\0n" + cwd + "\0\n").join("");
}

function canaryDouble() {
  const recorded = { cwd: null };
  const fork = mock.method(childProcess, "fork", (script, args, options) => {
    const child = new EventEmitter();
    child.pid = 123; child.exitCode = null; child.signalCode = null; child.connected = true;
    child.disconnect = () => { child.connected = false; child.exitCode = 0; queueMicrotask(() => child.emit("exit", 0, null)); };
    child.kill = signal => { child.signalCode = signal; queueMicrotask(() => child.emit("exit", null, signal)); return true; };
    recorded.cwd = options.cwd;
    queueMicrotask(() => child.emit("message", { pid: 123, cwd: options.cwd }));
    return child;
  });
  return { recorded, restore: () => fork.mock.restore() };
}

it("N09/N19: does not turn successful partial output and a diagnostic into clear", { skip: !nativePlatform }, async () => {
  const cwd = await realpath(os.tmpdir());
  const spawn = mock.method(childProcess, "spawn", file => completedObserver(protocolResponse(file, [[123, cwd]]), "PRIVATE-DIAGNOSTIC"));
  try {
    const result = await inspectWorktreeUsage({ worktreePath: cwd });
    assert.deepEqual(result.reasons, ["observer-diagnostic"]);
    assert.equal(result.observation.coverageComplete, false);
    assert.equal(JSON.stringify(result).includes("PRIVATE-DIAGNOSTIC"), false);
  } finally { spawn.mock.restore(); }
});

it("N15: refuses a target directory replaced during an observation", { skip: !nativePlatform }, async () => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "usage-replacement-"));
  const target = path.join(root, "target"), retained = path.join(root, "retained");
  await mkdir(target);
  let changed = false;
  const canary = canaryDouble();
  const spawn = mock.method(childProcess, "spawn", file => {
    if (!changed) { renameSync(target, retained); mkdirSync(target); changed = true; }
    return completedObserver(protocolResponse(file, [[123, canary.recorded.cwd]]));
  });
  try {
    const result = await inspectWorktreeUsage({ worktreePath: target });
    assert.deepEqual(result.reasons, ["target-changed"]);
    assert.equal(result.observation.selfCheck, "passed");
    assert.equal(result.observation.coverageComplete, false);
  } finally { spawn.mock.restore(); canary.restore(); await rm(root, { recursive: true }); }
});

it("N20: refuses a clear result when the observation reports its canary in another directory", { skip: !nativePlatform }, async () => {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "usage-canary-"));
  const canary = canaryDouble();
  const spawn = mock.method(childProcess, "spawn", file => completedObserver(protocolResponse(file, [[123, root]])));
  try {
    const result = await inspectWorktreeUsage({ worktreePath: root });
    assert.equal(result.status, "unknown");
    assert.deepEqual(result.reasons, ["self-check-failed"]);
    assert.equal(result.observation.selfCheck, "not-run");
    assert.equal(result.observation.coverageComplete, false);
  } finally { spawn.mock.restore(); canary.restore(); await rm(root, { recursive: true }); }
});

it("N21: does not count its own canary as a holder of a target that contains it", { skip: !nativePlatform }, async () => {
  const target = await realpath(os.tmpdir());
  const canary = canaryDouble();
  const spawn = mock.method(childProcess, "spawn", file => completedObserver(protocolResponse(file, [[123, canary.recorded.cwd], [124, target]])));
  try {
    const result = await inspectWorktreeUsage({ worktreePath: target });
    assert.equal(result.observation.selfCheck, "passed");
    assert.deepEqual(result.holders.map(row => row.pid), [124]);
    assert.equal(result.status, "busy");
  } finally { spawn.mock.restore(); canary.restore(); }
});

