import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { AppServer } from "../../plugin/runtime/codex-thread.mjs";
import { storeConnection } from "../../plugin/runtime/device-store.mjs";

const SERVERS = ["harness", "harness_owner"];
const SETTLED = new Set(["ready", "failed", "cancelled"]);
const READY = { harness: "ready", harness_owner: "ready" };
const REFUSED = { harness: "failed", harness_owner: "failed" };
const ROLE_WARNING = "Ignoring malformed agent role definition";

function startupWatcher() {
  const statuses = {}, roleWarnings = [];
  let resolve;
  const settled = new Promise(done => { resolve = done; });
  const timer = setTimeout(() => resolve({ ...statuses, timedOut: true }), 60000);
  return {
    settled: settled.then(result => {
      assert.deepEqual(roleWarnings, [], "Codex read a Stagekeeper role file as a malformed agent role");
      return result;
    }),
    observe(message) {
      if (message?.method && JSON.stringify(message).includes(ROLE_WARNING)) roleWarnings.push(message.method);
      if (message?.method !== "mcpServer/startupStatus/updated" || !SERVERS.includes(message.params?.name)) return;
      statuses[message.params.name] = message.params.status;
      if (SERVERS.every(name => SETTLED.has(statuses[name]))) { clearTimeout(timer); resolve({ ...statuses }); }
    },
  };
}

async function stdioStartup({ cli, env, cwd }) {
  const child = spawn(cli, ["app-server", "--stdio"], { cwd, env, windowsHide: true, stdio: "pipe" });
  const server = new AppServer(child), watcher = startupWatcher();
  server.listeners.add(message => watcher.observe(message));
  try {
    await server.request("initialize", { clientInfo: { name: "stagekeeper_distribution", version: "1" } });
    child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n");
    await server.request("thread/start", { cwd });
    return await watcher.settled;
  } finally { await server.close(); }
}

function frame(text, opcode = 1) {
  const payload = Buffer.from(text), mask = randomBytes(4);
  const extended = payload.length < 126 ? Buffer.alloc(0) : Buffer.alloc(payload.length < 65536 ? 2 : 8);
  if (extended.length === 2) extended.writeUInt16BE(payload.length);
  if (extended.length === 8) extended.writeBigUInt64BE(BigInt(payload.length));
  const marker = extended.length === 0 ? payload.length : extended.length === 2 ? 126 : 127;
  return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | marker]), extended, mask, payload.map((byte, index) => byte ^ mask[index % 4])]);
}

async function daemonStartup({ cli, env, cwd }) {
  const child = spawn(cli, ["app-server", "proxy"], { cwd, env, stdio: "pipe" });
  const watcher = startupWatcher(), pending = new Map();
  let buffer = Buffer.alloc(0), opened, nextId = 0;
  const upgraded = new Promise((resolve, reject) => {
    opened = resolve;
    setTimeout(() => reject(new Error("Codex daemon did not accept the control connection")), 20000);
  });
  child.stdout.on("data", chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    if (opened) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0 || !buffer.subarray(0, end).toString().startsWith("HTTP/1.1 101")) return;
      buffer = buffer.subarray(end + 4); opened(); opened = null;
    }
    for (;;) {
      if (buffer.length < 2) return;
      let length = buffer[1] & 0x7f, offset = 2;
      if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
      else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
      if (buffer.length < offset + length) return;
      const opcode = buffer[0] & 0x0f, payload = buffer.subarray(offset, offset + length);
      buffer = buffer.subarray(offset + length);
      if (opcode === 9) child.stdin.write(frame(payload.toString(), 10));
      if (opcode !== 1) continue;
      const message = JSON.parse(payload.toString());
      if (message.method === undefined && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
      else watcher.observe(message);
    }
  });
  child.stderr.resume();
  const send = message => child.stdin.write(frame(JSON.stringify(message)));
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId, timer = setTimeout(() => { pending.delete(id); reject(new Error(`Codex daemon did not answer ${method}`)); }, 20000);
    pending.set(id, message => { clearTimeout(timer); if (message.error) reject(new Error(`Codex daemon refused ${method}`)); else resolve(message.result); });
    send({ id, method, params });
  });
  child.stdin.write(`GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
  try {
    await upgraded;
    await request("initialize", { clientInfo: { name: "stagekeeper_distribution", version: "1" } });
    send({ method: "initialized", params: {} });
    await request("thread/start", { cwd });
    return await watcher.settled;
  } finally { child.kill(); }
}

function managedDaemonProcesses(profile) {
  const managed = path.join(profile, "packages") + path.sep;
  return execFileSync("/bin/ps", ["-ww", "-A", "-o", "pid=,command="], { encoding: "utf8" }).split("\n")
    .filter(line => line.trim().split(/\s+/)[1]?.startsWith(managed)).map(line => Number(line.trim().split(/\s+/)[0]));
}

async function withDaemon({ cli, env }, action) {
  execFileSync(cli, ["app-server", "daemon", "start"], { env, encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"] });
  try { return await action(); }
  finally {
    execFileSync(cli, ["app-server", "daemon", "stop"], { env, encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"] });
    for (const pid of managedDaemonProcesses(env.CODEX_HOME)) { try { process.kill(pid); } catch { continue; } }
  }
}

function clearWindowsConnection() {
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "[Environment]::SetEnvironmentVariable('HARNESS_TOKEN',$null,'User');[Environment]::SetEnvironmentVariable('HARNESS_SERVER',$null,'User')"], { windowsHide: true, stdio: "ignore" });
}

export async function verifyStoredConnectionMcp({ cli, env, repo, token, origin, home }) {
  const config = readFileSync(path.join(env.CODEX_HOME, "config.toml"), "utf8");
  assert.ok(!config.includes(token), "Codex config holds the token");
  assert.doesNotMatch(config, /bearer_token_env_var/, "Codex config still reads a token variable");
  assert.equal(config.match(/^http_headers_helper\s*=/gm)?.length, 2, "Both Stagekeeper servers need the stored-connection helper");
  assert.equal(env.HARNESS_TOKEN, undefined);
  const windows = process.platform === "win32";
  const deviceEnv = windows ? env : { ...env, HOME: home };
  if (!windows) mkdirSync(home, { recursive: true, mode: 0o700 });
  const store = server => storeConnection({ token, server }, windows ? {} : { platform: process.platform, home, shell: "/bin/zsh" });
  try {
    store(origin);
    const stored = await stdioStartup({ cli, env: deviceEnv, cwd: repo });
    assert.deepEqual(stored, READY, "Codex MCP did not connect with the stored connection");
    const daemon = process.platform === "darwin" ? await withDaemon({ cli, env: deviceEnv }, () => daemonStartup({ cli, env: deviceEnv, cwd: repo })) : null;
    if (daemon) assert.deepEqual(daemon, READY, "The Codex daemon did not connect with the stored connection");
    store("http://127.0.0.1:9");
    const otherServer = await stdioStartup({ cli, env: deviceEnv, cwd: repo });
    assert.deepEqual(otherServer, REFUSED, "Codex sent the stored token to another server");
    return { stored, daemon, otherServer };
  } finally {
    if (windows) clearWindowsConnection();
  }
}
