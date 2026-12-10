import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

export function listenOnLoopback(port = 0) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const bound = server.address().port;
      server.close(() => resolve(bound));
    });
  });
}

export async function loopbackRefusal() {
  try {
    await listenOnLoopback();
    return null;
  } catch (error) {
    return error?.code ?? String(error);
  }
}

export async function freePorts(count) {
  const ports = new Set();
  while (ports.size < count) ports.add(await listenOnLoopback());
  return [...ports];
}

export function spawnOwned(script, args, { cwd, env, log }) {
  const output = openSync(log, "a");
  try {
    const child = spawn(process.execPath, [script, ...args], { cwd, env, detached: true, stdio: ["ignore", output, output], windowsHide: true });
    child.unref();
    return child.pid;
  } finally {
    closeSync(output);
  }
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

export function commandLine(pid) {
  const result = process.platform === "win32"
    ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], { encoding: "utf8", windowsHide: true })
    : spawnSync("ps", ["-ww", "-o", "command=", "-p", String(Number(pid))], { encoding: "utf8" });
  if (result.error || result.status === null || /not permitted/i.test(result.stderr ?? "")) return null;
  return result.status === 0 ? result.stdout.trim() : "";
}

export const ownsProcess = (pid, marker) => Number.isInteger(pid) && isAlive(pid) && Boolean(commandLine(pid)?.includes(marker));

function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      return;
    }
  }
}

export async function stopOwnedProcess(pid, marker, timeoutMs = 15_000) {
  if (!Number.isInteger(pid) || !isAlive(pid)) return "gone";
  const command = commandLine(pid);
  if (command === null) return "unknown";
  if (!command.includes(marker)) return "not-owned";
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else signalGroup(pid, "SIGTERM");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return "stopped";
    await delay(200);
  }
  if (process.platform !== "win32") signalGroup(pid, "SIGKILL");
  await delay(500);
  return isAlive(pid) ? "still-running" : "stopped";
}

const DETAIL_LIMIT = 3000;

export function failureDetail(error) {
  const text = String(error instanceof Error ? error.message : error).trim();
  return text.length <= DETAIL_LIMIT ? text : `${text.split("\n")[0]}\n…\n${text.slice(-DETAIL_LIMIT)}`;
}

export async function waitFor(read, { timeoutMs, alive = () => true, what }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    if (!alive()) throw new Error(`${what} exited before it was ready`);
    await delay(500);
  }
  throw new Error(`${what} was not ready within ${Math.round(timeoutMs / 1000)} s`);
}
