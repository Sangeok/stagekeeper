import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { quoteWindowsArgument } from "./windows/arguments.mjs";

const launcher = fileURLToPath(new URL("./windows/job-launch.ps1", import.meta.url));

export function claudeExecutable(environment = process.env, platform = process.platform) {
  if (platform !== "win32") return "claude";
  const search = Object.entries(environment).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "";
  for (const entry of search.split(";")) {
    const directory = entry.replace(/^"(.*)"$/, "$1");
    if (!path.isAbsolute(directory)) continue;
    const candidate = path.join(directory, "claude.exe");
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
  }
  throw Object.assign(new Error("Native Claude Code (claude.exe) is missing from PATH."), { code: "ENOENT" });
}

export function openModelProcess(executable, args, { cwd, env, systemPrompt }) {
  const options = { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true };
  if (process.platform !== "win32") {
    const argv = systemPrompt === undefined ? args : [...args, "--system-prompt", systemPrompt];
    return { child: spawn(executable, argv, options), cleanup() {} };
  }
  if (!path.isAbsolute(executable)) throw new Error("An absolute native model executable is required.");
  const directory = mkdtempSync(path.join(realpathSync(tmpdir()), "stagekeeper-model-process-"));
  const cleanup = () => rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  try {
    let argv = args;
    if (systemPrompt !== undefined) {
      const promptFile = path.join(directory, "instructions.txt");
      writeFileSync(promptFile, systemPrompt, { flag: "wx", mode: 0o600 });
      argv = [...args, "--system-prompt-file", promptFile];
    }
    const requestFile = path.join(directory, "launch.json");
    writeFileSync(requestFile, JSON.stringify({ resident: process.pid, cwd, executable,
      arguments: argv.map(quoteWindowsArgument).join(" ") }), { flag: "wx", mode: 0o600 });
    const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
      launcher, "-RequestPath", requestFile, "-ForwardInput"], options);
    return { child, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
