import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { childEnvironment } from "./codex-server.mjs";
import { claudeExecutable, openModelProcess } from "./model-process.mjs";

const windows = { skip: process.platform !== "win32" || process.env.STAGEKEEPER_ROLE_SNAPSHOT === "1", timeout: 60000 };

it("resolves the native Windows Claude binary from a quoted absolute PATH entry", windows, t => {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), "model path "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, "claude.cmd"), "");
  const env = { Path: `.;missing;"${dir}"` };
  assert.throws(() => claudeExecutable(env), { code: "ENOENT" });
  const executable = path.join(dir, "claude.exe");
  writeFileSync(executable, "");
  assert.equal(claudeExecutable(env), executable) ;
});

it("pipes Unicode and long instructions to a Windows model and stops its entire job", windows, async t => {
  const cwd = mkdtempSync(path.join(realpathSync(tmpdir()), "model job "));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const value = 'C:\\경로 "quoted"\\', systemPrompt = "한글".repeat(20000);
  const entry = path.join(cwd, "fixture.cjs");
  writeFileSync(entry, `
    const fs = require("node:fs");
    const { spawn } = require("node:child_process");
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    let input = "";
    process.stdin.setEncoding("utf8").on("data", part => input += part).on("end", () => {
      const [arg, flag, file] = process.argv.slice(2);
      console.log(JSON.stringify({ arg, input, flag, file, length: fs.readFileSync(file, "utf8").length, pid: child.pid }));
    });
  `);
  const { child, cleanup } = openModelProcess(process.execPath, [entry, value], { cwd, env: childEnvironment(), systemPrompt });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  const timer = setTimeout(() => child.kill(), 40000);
  let row;
  try {
    child.stdin.end("여러 줄\n둘째 줄\n");
    for await (const line of lines) { row = JSON.parse(line); break; }
    assert.ok(row, "Windows model returned no output");
    assert.equal(row.arg, value) ;
    assert.equal(row.input, "여러 줄\n둘째 줄\n");
    assert.equal(row.flag, "--system-prompt-file");
    assert.equal(row.length, systemPrompt.length);
    assert.ok(process.kill(row.pid, 0));
  } finally {
    clearTimeout(timer); lines.close(); child.kill(); await closed; cleanup();
  }
  const stopped = () => { try { process.kill(row.pid, 0); return false; } catch (error) { return error.code === "ESRCH"; } };
  for (let i = 0; i < 30 && !stopped(); ++i) await delay(100);
  assert.ok(stopped(), "The model's descendant survived the Windows job");
  assert.equal(existsSync(row.file), false);
});

it("exchanges two small Windows model messages while stdin stays open", windows, async () => {
  const cwd = mkdtempSync(path.join(realpathSync(tmpdir()), "model exchange "));
  const program = [
    'const stream = require("node:readline").createInterface({ input: process.stdin });',
    'stream.on("line", line => console.log("reply:" + line));',
    'console.log("ready");',
  ].join("\n");
  const { child, cleanup } = openModelProcess(process.execPath, ["-e", program], { cwd, env: childEnvironment() });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  const replies = lines[Symbol.asyncIterator]();
  async function expectLine(expected, timeout) {
    let timer;
    try {
      const result = await Promise.race([replies.next(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out waiting for " + expected)), timeout);
      })]);
      assert.deepEqual(result, { done: false, value: expected });
    } finally { clearTimeout(timer); }
  }
  try {
    await expectLine("ready", 30000);
    for (const message of ["initialize", "두 번째"]) {
      child.stdin.write(message + "\n");
      await expectLine("reply:" + message, 5000);
    }
    child.stdin.end();
    assert.equal((await closed)[0], 0);
  } finally {
    child.kill(); await closed; lines.close(); cleanup();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
