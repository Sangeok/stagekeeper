import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installedWindowsRuntime } from "../../plugin/runtime/role-commands.mjs";
import { verifierPackage } from "../../plugin/runtime/codex-agent.mjs";
import { isShippedPluginFile } from "../lib/plugin-payload.mjs";

import { validatePluginModulesForPackaging } from "../plugin-lib.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const VERIFIER = "skills/reconciling-proposals-with-codebase", CODEX_VERIFIER = "codex/skills/reconciling-proposals-with-codebase";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function regularTree(directory) {
  const files = [];
  function visit(current, relative = "") {
    if (lstatSync(current).isSymbolicLink()) throw new Error("Package directory alias refused");
    for (const name of readdirSync(current).sort()) {
      const source = path.join(current, name), rel = path.join(relative, name), stat = lstatSync(source);
      if (stat.isSymbolicLink() || !stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) throw new Error("Package file alias or type refused");
      if (stat.isDirectory()) visit(source, rel); else files.push([rel.split(path.sep).join("/"), digest(readFileSync(source))]);
    }
  }
  visit(directory); return files;
}

const WINDOWS_HOOKS = new Map([["harness-template-guard.mjs", { mode: "template-guard", onFailure: "block" }], ["harness-commit-guard.mjs", { mode: "commit-guard", onFailure: "continue" }]]);
export function windowsHooks(hooks) {
  const seen = new Set();
  for (const group of Object.values(hooks.hooks).flat()) {
    for (const handler of group.hooks) {
      const script = handler.command === "node" && handler.args?.length === 1 ? /^\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/([a-z-]+\.mjs)$/.exec(handler.args[0])?.[1] : undefined;
      const contract = WINDOWS_HOOKS.get(script);
      if (!contract || handler.onFailure !== contract.onFailure) throw new Error("Unexpected plugin hook contract");
      seen.add(script);
      handler.command = "powershell.exe";
      handler.args = ["-NoProfile", "-NonInteractive", "-File", "${CLAUDE_PLUGIN_ROOT}/bin/harness.ps1", contract.mode];
    }
  }
  if (seen.size !== WINDOWS_HOOKS.size) throw new Error("Unexpected plugin hook contract");
  return hooks;
}

export function packageWindowsPlugin({ output, runtimeDirectory }) {
  const relative = path.relative(repository, output);
  if (!path.isAbsolute(output) || existsSync(output) || !(path.isAbsolute(relative) || relative.split(path.sep)[0] === "..")) {
    throw new Error("A new output directory outside the repository is required");
  }
  const runtime = installedWindowsRuntime(runtimeDirectory), verifier = verifierPackage(path.join(repository, "plugin", VERIFIER));
  regularTree(path.dirname(verifier.path));
  const runtimeRows = regularTree(runtime.directory).filter(([name]) => name !== "provenance.json");
  if (digest(JSON.stringify(runtimeRows)) !== runtime.packageSha256 || digest(readFileSync(path.join(runtime.directory, "node.exe"))) !== runtime.executableSha256) throw new Error("Runtime build artifact changed");
  const source = execFileSync("git", ["ls-files", "--", "plugin"], { cwd: repository, encoding: "utf8" }).trim().split(/\r?\n/);
  const modules = validatePluginModulesForPackaging(repository, source.filter(isShippedPluginFile));
  mkdirSync(output, { recursive: true });
  for (const name of source) {
    if (!isShippedPluginFile(name)) continue;
    const sourceFile = path.join(repository, name), target = path.join(output, name.slice("plugin/".length));
    if (!lstatSync(sourceFile).isFile() || lstatSync(sourceFile).isSymbolicLink()) throw new Error("Plugin source type refused");
    mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, (modules.libModules.get(name) ?? modules.pluginModules.get(name))?.bytes ?? readFileSync(sourceFile), { flag: "wx" });
  }
  const hooksPath = path.join(output, "hooks/hooks.json");
  writeFileSync(hooksPath, JSON.stringify(windowsHooks(JSON.parse(readFileSync(hooksPath, "utf8"))), null, 2) + "\n");
  const packagedRuntime = path.join(output, "runtime/windows/node");
  cpSync(runtime.directory, packagedRuntime, { recursive: true, errorOnExist: true, force: false });
  cpSync(path.join(output, VERIFIER), path.join(output, CODEX_VERIFIER), { recursive: true, errorOnExist: true, force: false });
  for (const destination of [VERIFIER, CODEX_VERIFIER]) {
    const copied = verifierPackage(path.join(output, destination));
    if (copied.checksum !== verifier.checksum || copied.files !== verifier.files) throw new Error("Complete verifier copy differs");
  }
  if (verifierPackage(path.dirname(verifier.path)).checksum !== verifier.checksum) throw new Error("Plugin verifier changed while packaging");
  for (const needed of ["bin/harness.ps1", ...[...WINDOWS_HOOKS.keys()].map(script => `bin/${script}`), "runtime/windows/RoleProcess.cs", "runtime/windows/role-process.ps1", "runtime/windows/job-launch.ps1", "runtime/windows/notify.ps1", "runtime/windows/autostart.ps1"]) if (!existsSync(path.join(output, needed))) throw new Error("Native plugin source is incomplete; stage its new tracked files before packaging");
  const inventory = regularTree(output);
  const manifest = { format: "stagekeeper-windows-plugin-v1", sourceRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(),
    packageSha256: digest(JSON.stringify(inventory)), files: inventory.length, runtimeSha256: runtime.executableSha256,
    verifier: { checksum: verifier.checksum, files: verifier.files }, inventory };
  writeFileSync(path.join(output, "windows-package.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  return { path: realpathSync(output), files: manifest.files, packageSha256: manifest.packageSha256, runtimeSha256: manifest.runtimeSha256, verifier: manifest.verifier };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), values = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!["--output", "--runtime"].includes(args[i]) || !args[i + 1] || Object.hasOwn(values, args[i])) throw new Error("Expected --output and --runtime absolute directories");
    values[args[i]] = args[i + 1];
  }
  if (!values["--output"] || !values["--runtime"]) throw new Error("Output and built runtime are required");
  console.log(JSON.stringify(packageWindowsPlugin({ output: values["--output"], runtimeDirectory: values["--runtime"] })));
}
