import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const LAUNCHER = fileURLToPath(new URL("./harness.ps1", import.meta.url));
const SYSTEM32 = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const POWERSHELL = path.join(SYSTEM32, "WindowsPowerShell", "v1.0", "powershell.exe");
const NODE_DIRECTORY = path.dirname(process.execPath);
const PACKAGING = /^Stagekeeper Windows package is missing or invalid\. Report a packaging failure; do not install Node or WSL as a workaround\./;
const skip = process.platform !== "win32" && "Windows only";
const samePath = (actual, expected) => assert.equal(realpathSync.native(actual).toLowerCase(), realpathSync.native(expected).toLowerCase());
const ENTRY = `import { writeFileSync } from "node:fs";
writeFileSync(process.env.STAGEKEEPER_TEST_LAUNCH, JSON.stringify({ execPath: process.execPath, argv: process.argv.slice(2) }));
process.exitCode = 3;
`;
const GUARD_ENTRY = `import { writeFileSync } from "node:fs";
let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;
writeFileSync(process.env.STAGEKEEPER_TEST_LAUNCH, JSON.stringify({ execPath: process.execPath, argv: process.argv.slice(2), input }));
process.stdout.write(JSON.stringify({ guard: process.argv[1].split(/[\\\\/]/).pop(), echoed: JSON.parse(input) }) + "\\n");
`;

function plugin(t) {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), "stagekeeper-launcher-")));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  copyFileSync(LAUNCHER, path.join(bin, "harness.ps1"));
  for (const name of ["harness-init.mjs", "harness-connect.mjs", "harness-codex.mjs", "harness-session.mjs", "harness-watch.mjs", "harness-background.mjs"]) {
    writeFileSync(path.join(bin, name), ENTRY);
  }
  for (const name of ["harness-template-guard.mjs", "harness-commit-guard.mjs"]) writeFileSync(path.join(bin, name), GUARD_ENTRY);
  return { root, launcher: path.join(bin, "harness.ps1"), launch: path.join(root, "launch.json") };
}

function bundle(root, executable) {
  const runtime = path.join(root, "runtime", "windows", "node");
  mkdirSync(runtime, { recursive: true });
  const node = path.join(runtime, "node.exe");
  if (executable) copyFileSync(executable, node);
  else writeFileSync(node, "not node");
  writeFileSync(path.join(runtime, "provenance.json"), JSON.stringify({ format: "stagekeeper-windows-node-v1", version: "22.23.3", architecture: "x64",
    sourceSha256: "9436c81b284889303d39f5b8bd629bf19e790c665ccb94b4994aa87220d9799a",
    executableSha256: executable ? createHash("sha256").update(readFileSync(node)).digest("hex") : "0".repeat(64) }));
  return node;
}

function powershell7Modules(root) {
  const directory = path.join(root, "pwsh-modules", "Microsoft.PowerShell.Utility");
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, "Microsoft.PowerShell.Utility.psd1"),
    "@{ ModuleVersion = '7.0.0.0'; CompatiblePSEditions = @('Core'); CmdletsToExport = @('ConvertFrom-Json', 'Get-FileHash'); FunctionsToExport = @() }\r\n");
  return path.dirname(directory);
}

function run(fixture, args, searchPath, modulePath = process.env.PSModulePath, input) {
  rmSync(fixture.launch, { force: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !["path", "psmodulepath"].includes(key.toLowerCase())));
  const result = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", fixture.launcher, ...args],
    { encoding: "utf8", windowsHide: true, input, env: { ...env, Path: searchPath, PSModulePath: modulePath, STAGEKEEPER_TEST_LAUNCH: fixture.launch } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr.trim(), launch: existsSync(fixture.launch) ? JSON.parse(readFileSync(fixture.launch, "utf8")) : null };
}

const withNode = `${NODE_DIRECTORY};${SYSTEM32}`;

it("runs Claude helpers from a source install on the Node.js in PATH", { skip }, t => {
  assert.equal(path.basename(process.execPath).toLowerCase(), "node.exe") ;
  const fixture = plugin(t);
  for (const [task, args] of [["watch", ["--root", "C:\\work\\repo", "--session", "s 1"]], ["session", ["--check", "--client", "claude"]],
    ["background", ["--status"]], ["init", ["--dry-run"]], ["connect", ["--check", "--server", "https://h.example"]]]) {
    const result = run(fixture, [task, ...args], withNode);
    assert.equal(result.status, 3, result.stderr);
    samePath(result.launch.execPath, process.execPath);
    assert.deepEqual(result.launch.argv, args);
  }
});

it("hands hook input to the template and commit guards as UTF-8 and returns each guard's answer", { skip }, t => {
  const fixture = plugin(t), call = { tool_name: "Bash", tool_input: { command: "git commit -m \"커밋 — 확인\"" } };
  const bundled = bundle(fixture.root, process.execPath);
  for (const [task, guard] of [["template-guard", "harness-template-guard.mjs"], ["commit-guard", "harness-commit-guard.mjs"]]) {
    const result = run(fixture, [task], withNode, undefined, JSON.stringify(call));
    assert.equal(result.status, 0, result.stderr) ;
    samePath(result.launch.execPath, bundled);
    assert.deepEqual(JSON.parse(result.launch.input), call);
    assert.deepEqual(JSON.parse(result.stdout), { guard, echoed: call });
  }
});

it("refuses Codex calls from a source install with the packaging failure", { skip }, t => {
  const fixture = plugin(t);
  for (const args of [["codex", "next"], ["init", "--client", "codex", "--dry-run"], ["background", "--start", "--client", "codex"]]) {
    const result = run(fixture, args, withNode);
    assert.equal(result.status, 1);
    assert.match(result.stderr, PACKAGING);
    assert.equal(result.launch, null);
  }
});

it("names the missing Node.js when a source install has none on PATH", { skip }, t => {
  const fixture = plugin(t);
  const result = run(fixture, ["watch", "--session", "s"], SYSTEM32);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^Node\.js was not found on PATH\./);
  assert.equal(result.launch, null);
});

it("prefers a valid bundled runtime over the Node.js in PATH for both clients", { skip }, t => {
  const fixture = plugin(t);
  const bundled = bundle(fixture.root, process.execPath);
  for (const args of [["watch", "--session", "s"], ["codex", "next"], ["init", "--client", "codex", "--dry-run"]]) {
    const result = run(fixture, args, withNode);
    assert.equal(result.status, 3, result.stderr);
    samePath(result.launch.execPath, bundled);
  }
});

it("validates a bundled runtime when the host module path lists PowerShell 7 modules first", { skip }, t => {
  const fixture = plugin(t);
  const bundled = bundle(fixture.root, process.execPath);
  const result = run(fixture, ["watch", "--session", "s"], withNode, `${powershell7Modules(fixture.root)};${process.env.PSModulePath}`);
  assert.equal(result.status, 3, result.stderr);
  samePath(result.launch.execPath, bundled);
});

it("refuses an invalid bundled runtime without falling back to PATH", { skip }, t => {
  const fixture = plugin(t);
  bundle(fixture.root, null);
  for (const args of [["watch", "--session", "s"], ["codex", "next"]]) {
    const result = run(fixture, args, withNode);
    assert.equal(result.status, 1);
    assert.match(result.stderr, PACKAGING);
    assert.equal(result.launch, null);
  }
});
