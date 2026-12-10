import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { failureDetail, isAlive, spawnOwned, stopOwnedProcess, waitFor } from "./processes.mjs";
import { RUN_MARKER } from "./run-files.mjs";

const PARENT = `const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
require("node:fs").writeFileSync(process.argv[2], String(child.pid));
setInterval(() => {}, 1000);`;

test("cleanup stops a marked process with its child and leaves a process without the marker running", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stagekeeper-verify-processes-"));
  const marker = `${RUN_MARKER}test${process.pid}`;
  const script = join(directory, "parent.cjs");
  const childFile = join(directory, "child.pid");
  writeFileSync(script, PARENT);
  const stranger = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  try {
    const owned = spawnOwned(script, [childFile, marker], { cwd: directory, env: process.env, log: join(directory, "parent.log") });
    const child = Number(await waitFor(() => { try { return readFileSync(childFile, "utf8"); } catch { return ""; } }, { timeoutMs: 20_000, alive: () => isAlive(owned), what: "The marked process" }));

    assert.equal(await stopOwnedProcess(stranger.pid, marker), "not-owned");
    assert.equal(isAlive(stranger.pid), true);
    assert.equal(await stopOwnedProcess(owned, marker), "stopped");
    await waitFor(() => !isAlive(child), { timeoutMs: 10_000, what: "The child of the marked process" });
    assert.equal(await stopOwnedProcess(owned, marker), "gone");
  } finally {
    stranger.kill();
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});

test("a launch failure detail keeps the cause that follows the first line of the error message", () => {
  const prisma = new Error("\nInvalid `tx.backlogItem.create()` invocation in\n/repo/scripts/verify/seed.ts:15:45\n\nUnknown argument `bogus`.");
  const migrate = Object.assign(new Error("Command failed: node prisma migrate deploy\nError: P3009 migrate found failed migrations\n"), { stderr: "Error: P3009 migrate found failed migrations\n" });
  const long = new Error(`Command failed: node scripts/build.mjs\n${"x".repeat(5000)}\nType error: the cause`);

  assert.equal(failureDetail(prisma), "Invalid `tx.backlogItem.create()` invocation in\n/repo/scripts/verify/seed.ts:15:45\n\nUnknown argument `bogus`.");
  assert.equal(failureDetail(migrate), "Command failed: node prisma migrate deploy\nError: P3009 migrate found failed migrations");
  assert.ok(failureDetail(long).startsWith("Command failed: node scripts/build.mjs\n"));
  assert.ok(failureDetail(long).endsWith("\nType error: the cause"));
  assert.ok(failureDetail(long).length <= 3100);
});
