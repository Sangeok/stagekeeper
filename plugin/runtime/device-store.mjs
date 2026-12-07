import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseBearer } from "../lib/tokens/format.mjs";

const STORE_NAMES = Object.freeze({ token: "HARNESS_TOKEN", server: "HARNESS_SERVER" });
export const PROFILE_LINE = '[ -f "$HOME/.stagekeeper/env" ] && . "$HOME/.stagekeeper/env"';

const SCANNED_PROFILES = [".zshrc", ".zprofile", ".zshenv", ".bashrc", ".bash_profile", ".profile"];
const VARIABLE_NAME = /^[A-Z_][A-Z0-9_]*$/;
const POWERSHELL_TIMEOUT_MS = 60_000;

const storeDirectory = home => path.join(home, ".stagekeeper");
const envFile = home => path.join(storeDirectory(home), "env");
const pendingFile = home => path.join(storeDirectory(home), "pending.json");
const nonempty = value => typeof value === "string" && value.length > 0;
const system32 = (...parts) => path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...parts);

const validToken = value => (typeof value === "string" && parseBearer(`Bearer ${value}`) === value ? value : null);

function validServer(value) {
  if (typeof value !== "string" || /['"\\?#\s\x00-\x1f\x7f]/.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
  return url.href.replace(/\/+$/, "");
}

function validNames(names) {
  if (!VARIABLE_NAME.test(names?.token ?? "") || !VARIABLE_NAME.test(names?.server ?? "") || names.token === names.server) throw new Error("Invalid connection variable names");
  return names;
}

function registryValue(name) {
  try {
    const output = execFileSync(system32("reg.exe"), ["query", "HKCU\\Environment", "/v", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 10_000 });
    const match = output.match(new RegExp(`^\\s*${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)$`, "mi"));
    return match ? match[1].trim() : null;
  } catch { return null; }
}

function readText(file) {
  try { return readFileSync(file, "utf8"); } catch { return null; }
}

function readEnvFile(home, names) {
  const values = {};
  for (const line of (readText(envFile(home)) ?? "").split(/\r?\n/)) {
    const match = /^export ([A-Z_][A-Z0-9_]*)='([^']*)'$/.exec(line);
    if (match) values[match[1]] = match[2];
  }
  return { token: values[names.token] ?? null, server: values[names.server] ?? null };
}

export function readStoredConnection({ platform = process.platform, home = os.homedir(), names = STORE_NAMES, readRegistry = registryValue } = {}) {
  validNames(names);
  const values = platform === "win32" ? { token: readRegistry(names.token), server: readRegistry(names.server) } : readEnvFile(home, names);
  return { token: validToken(values.token), server: validServer(values.server) };
}

function privateDirectory(home) {
  const directory = storeDirectory(home);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw new Error("~/.stagekeeper must be a directory");
  chmodSync(directory, 0o700);
  return directory;
}

function writePrivate(target, body) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, body, { mode: 0o600, flag: "wx" });
    chmodSync(temporary, 0o600);
    renameSync(temporary, target);
  } finally { rmSync(temporary, { force: true }); }
}

const assignment = name => new RegExp(`^\\s*(?:export\\s+)?${name}=`);

function plaintextAssignments(home, name) {
  const pattern = assignment(name), found = [];
  for (const profile of SCANNED_PROFILES) {
    const file = path.join(home, profile);
    (readText(file) ?? "").split(/\r?\n/).forEach((line, index) => { if (pattern.test(line)) found.push({ path: file, line: index + 1 }); });
  }
  return found;
}

export function plaintextTokenLines({ platform = process.platform, home = os.homedir(), names = STORE_NAMES } = {}) {
  validNames(names);
  return platform === "win32" ? [] : plaintextAssignments(home, names.token);
}

function shellProfile(shell, platform, home) {
  const name = path.basename(shell ?? "");
  if (name === "zsh") return path.join(home, ".zshrc");
  if (name !== "bash") return null;
  if (platform !== "darwin") return path.join(home, ".bashrc");
  const profile = path.join(home, ".bash_profile");
  return existsSync(profile) || ![".bash_login", ".profile"].some(other => existsSync(path.join(home, other))) ? profile : null;
}

function sourceFromProfile(file, name) {
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = text.split(/\r?\n/), plaintext = assignment(name);
  const source = lines.findLastIndex(line => line.trim() === PROFILE_LINE);
  if (source >= 0 && lines.findLastIndex(line => plaintext.test(line)) < source) return false;
  appendFileSync(file, `${text && !text.endsWith("\n") ? "\n" : ""}${PROFILE_LINE}\n`);
  return true;
}

function powerShell(args, input) {
  execFileSync(system32("WindowsPowerShell", "v1.0", "powershell.exe"), args, { input, stdio: ["pipe", "ignore", "ignore"], windowsHide: true, timeout: POWERSHELL_TIMEOUT_MS });
}

const windowsScript = names => [
  "$ErrorActionPreference = 'Stop'",
  "$token = [Console]::In.ReadLine()",
  "$server = [Console]::In.ReadLine()",
  "if (-not $token -or -not $server) { exit 3 }",
  `[Environment]::SetEnvironmentVariable('${names.token}', $token, 'User')`,
  `[Environment]::SetEnvironmentVariable('${names.server}', $server, 'User')`,
].join("; ");

export function storeConnection({ token, server } = {}, { platform = process.platform, home = os.homedir(), shell = process.env.SHELL, names = STORE_NAMES, runPowerShell = powerShell } = {}) {
  validNames(names);
  const value = { token: validToken(token), server: validServer(server) };
  if (!value.token) throw new Error("The connection must be a Stagekeeper user token (hu_…)");
  if (!value.server) throw new Error("The server must be an http(s) URL without credentials, query, fragment or quotes");
  if (platform === "win32") {
    try { runPowerShell(["-NoProfile", "-NonInteractive", "-Command", windowsScript(names)], `${value.token}\n${value.server}\n`); }
    catch { throw new Error("Windows did not save the connection in the user environment"); }
    return { stored: "registry", profile: null, manualLine: null, plaintextLines: [] };
  }
  writePrivate(path.join(privateDirectory(home), "env"), `export ${names.token}='${value.token}'\nexport ${names.server}='${value.server}'\n`);
  const plaintextLines = plaintextAssignments(home, names.token);
  const target = shellProfile(shell, platform, home);
  let profile = null;
  if (target) {
    try { profile = { path: target, added: sourceFromProfile(target, names.token) }; } catch { profile = null; }
  }
  return { stored: "file", profile, manualLine: profile ? null : PROFILE_LINE, plaintextLines };
}

function validPending(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { server, secret, code, expiresAt, interval } = value;
  if (![server, secret, code, expiresAt].every(nonempty) || !Number.isFinite(interval) || interval <= 0) return null;
  return { server, secret, code, expiresAt, interval };
}

export function readPending({ home = os.homedir() } = {}) {
  try { return validPending(JSON.parse(readFileSync(pendingFile(home), "utf8"))); } catch { return null; }
}

export function writePending(value, { home = os.homedir() } = {}) {
  const pending = validPending(value);
  if (!pending) throw new Error("Invalid pending connect request");
  writePrivate(path.join(privateDirectory(home), "pending.json"), JSON.stringify(pending) + "\n");
}

export function removePending({ home = os.homedir() } = {}) {
  rmSync(pendingFile(home), { force: true });
}
