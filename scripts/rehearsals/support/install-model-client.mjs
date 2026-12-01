import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export function installFixtureClient(directory, scenario = null) {
  const source = new URL("./model-client-fixture.mjs", import.meta.url).href;
  const wrapper = `#!/usr/bin/env node
if (process.argv.includes("--version")) { console.log("codex-cli 1.0.0"); }
else { process.argv.splice(2, 0, "codex", ${JSON.stringify(scenario ?? "standard")}); import(${JSON.stringify(source)}); }
`;
  mkdirSync(directory);
  if (process.platform === "win32") {
    const packageRoot = path.join(directory, "node_modules/@openai/codex");
    mkdirSync(path.join(packageRoot, "bin"), { recursive: true });
    writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({ name: "@openai/codex", bin: { codex: "bin/codex.js" } }));
    writeFileSync(path.join(packageRoot, "bin/codex.js"), wrapper);
    writeFileSync(path.join(directory, "codex.cmd"), '@node "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  } else {
    const entry = path.join(directory, "fixture.mjs");
    writeFileSync(entry, wrapper);
    const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
    writeFileSync(path.join(directory, "codex"), "#!/bin/sh\nexec " + quote(process.execPath) + " " + quote(entry) + ' "$@"\n', { mode: 0o755 });
  }
}

export function installFixtureVerifier(directory) {
  const source = new URL("./model-client-fixture.mjs", import.meta.url).href;
  const entry = path.join(directory, "fixture-verifier.mjs");
  writeFileSync(entry, `const encoded = process.env.STAGEKEEPER_FIXTURE_ARGV;
const args = encoded === undefined ? process.argv.slice(2) : Buffer.from(encoded, "base64").toString().split("\\0");
if (args.includes("--version")) console.log("2.1.332 (fixture)");
else { process.argv = [process.execPath, process.argv[1], "claude", "verify-fixture", ...args]; await import(${JSON.stringify(source)}); }
`);
  if (process.platform === "win32") {
    const cs = path.join(directory, "FixtureVerifier.cs");
    const literal = value => '@"' + value.replaceAll('"', '""') + '"';
    writeFileSync(cs, `using System;
using System.Diagnostics;
using System.Text;
class FixtureVerifier {
  static int Main(string[] args) {
    var start = new ProcessStartInfo(${literal(process.execPath)}, ${literal('"' + entry + '"')});
    start.UseShellExecute = false;
    start.EnvironmentVariables["STAGEKEEPER_FIXTURE_ARGV"] = Convert.ToBase64String(Encoding.UTF8.GetBytes(string.Join("\\0", args)));
    using (var child = Process.Start(start)) { child.WaitForExit(); return child.ExitCode; }
  }
}`);
    const compiler = path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    execFileSync(compiler, ["/nologo", "/target:exe", "/out:" + path.join(directory, "claude.exe"), cs], { windowsHide: true, stdio: "pipe", timeout: 30000 });
  } else {
    const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
    writeFileSync(path.join(directory, "claude"), "#!/bin/sh\nexec " + quote(process.execPath) + " " + quote(entry) + ' "$@"\n', { mode: 0o755 });
  }
}
