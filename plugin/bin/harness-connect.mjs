#!/usr/bin/env node
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { resolveConnection, serverUrl } from "../runtime/connection.mjs";
import { plaintextTokenLines, readPending, removePending, storeConnection, writePending } from "../runtime/device-store.mjs";

const USAGE = "Usage: harness-connect --check [--server <url>] | --start [--server <url>] [--no-browser] | --wait [--timeout <seconds>]";
const OPTIONS = { "--check": ["--server"], "--start": ["--server", "--no-browser"], "--wait": ["--timeout"] };
const DEVICE_OS = { darwin: "macos", win32: "windows", linux: "linux" };
const ENDED = new Set(["denied", "expired", "used"]);
const REQUEST_DEADLINE_MS = 20_000;
const DEFAULT_WAIT_SEC = 90;
const DEVICE_NAME_MAX = 64;

const nonempty = value => typeof value === "string" && value.length > 0;
const positive = value => Number.isFinite(value) && value > 0;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function parseArguments([operation, ...rest]) {
  const accepted = Object.hasOwn(OPTIONS, operation ?? "") ? OPTIONS[operation] : null;
  if (!accepted) throw new Error(USAGE);
  const values = {};
  for (let index = 0; index < rest.length; index++) {
    const name = rest[index];
    if (!accepted.includes(name) || Object.hasOwn(values, name)) throw new Error(USAGE);
    if (name === "--no-browser") { values[name] = true; continue; }
    const value = rest[++index];
    if (!nonempty(value) || value.startsWith("--")) throw new Error(USAGE);
    values[name] = value;
  }
  const timeout = values["--timeout"] === undefined ? DEFAULT_WAIT_SEC : Number(values["--timeout"]);
  if (!positive(timeout)) throw new Error(USAGE);
  return { operation: operation.slice(2), server: values["--server"], browser: !values["--no-browser"], timeout };
}

function finish(code, event) {
  console.log(JSON.stringify(event));
  process.exitCode = code;
}

async function call(server, route, init = {}) {
  try {
    const response = await fetch(`${server}${route}`, { ...init, redirect: "manual", signal: AbortSignal.timeout(REQUEST_DEADLINE_MS) });
    return { response, body: await response.json().catch(() => null) };
  } catch (error) { throw new Error(`Cannot reach ${server}: ${error.cause?.message ?? error.message}`); }
}

function refused(label, { response, body }, sensitive) {
  const reason = typeof body?.error === "string" && !/hu_|Bearer/i.test(body.error) && !(sensitive && body.error.includes(sensitive)) ? body.error : response.statusText;
  const wait = Number.isInteger(body?.retryAfterSec) && body.retryAfterSec > 0 ? body.retryAfterSec : Number(response.headers.get("Retry-After"));
  const retry = response.status !== 429 ? "" : ` Wait ${Number.isInteger(wait) && wait > 0 ? `${wait} seconds` : "a moment"} before retrying.`;
  return new Error(`${label} failed (HTTP ${response.status}): ${reason}${retry}`);
}

const outOfStep = route => new Error(`Unexpected ${route} response: plugin and server are out of step — update the harness plugin.`);
const deviceOf = value => (nonempty(value?.name) && nonempty(value?.os) ? { name: value.name, os: value.os } : null);
const withPlaintext = (event, plaintextLines) => (plaintextLines.length > 0 ? { ...event, plaintextLines } : event);

async function check({ server }) {
  const connection = resolveConnection({ server }), base = serverUrl(connection.server), plaintextLines = plaintextTokenLines();
  if (!connection.token) return finish(3, withPlaintext({ state: "disconnected", reason: "missing" }, plaintextLines));
  const result = await call(base, "/api/device", { headers: { Authorization: `Bearer ${connection.token}` } });
  if (result.response.status === 401) return finish(3, withPlaintext({ state: "disconnected", reason: "revoked" }, plaintextLines));
  if (!result.response.ok) throw refused("Device check", result, connection.token);
  const device = deviceOf(result.body?.device);
  if (!device) throw outOfStep("/api/device");
  return finish(0, withPlaintext({ state: "connected", device, server: base, source: connection.tokenSource }, plaintextLines));
}

function openBrowser(url) {
  const [command, args, options] = process.platform === "darwin" ? ["open", [url], {}]
    : process.platform === "win32" ? [path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), ["/d", "/s", "/c", `"start "" "${url}""`], { windowsVerbatimArguments: true }]
      : ["xdg-open", [url], {}];
  try { spawn(command, args, { ...options, detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref(); }
  catch { return; }
}

async function start({ server, browser }) {
  const base = serverUrl(resolveConnection({ server }).server);
  const name = os.hostname().trim().slice(0, DEVICE_NAME_MAX).trim();
  const result = await call(base, "/api/connect", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, os: DEVICE_OS[process.platform] ?? "other" }) });
  if (!result.response.ok) throw refused("Connect request", result);
  const { code, secret, expiresAt, interval } = result.body ?? {};
  if (![code, secret, expiresAt].every(nonempty) || !positive(interval)) throw outOfStep("/api/connect");
  writePending({ server: base, secret, code, expiresAt, interval });
  const url = `${base}/connect`;
  if (browser) openBrowser(url);
  return finish(0, { state: "waiting", url, code, expiresAt });
}

function ended(state) {
  removePending();
  return finish(4, { state });
}

function connected(pending, body) {
  const saved = storeConnection({ token: body.token, server: pending.server });
  removePending();
  return finish(0, { state: "connected", device: deviceOf(body.device), profile: saved.profile, manualLine: saved.manualLine, plaintextLines: saved.plaintextLines, restart: true });
}

async function wait({ timeout }) {
  const pending = readPending();
  if (!pending) return finish(4, { state: "not-started" });
  const deadline = Date.now() + timeout * 1000, expiry = Date.parse(pending.expiresAt);
  for (let last = false; ; ) {
    const result = await call(pending.server, "/api/connect/receive", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: pending.secret }) });
    const { response, body } = result;
    let delay;
    if (response.status === 429 && body?.code === "SLOW_DOWN") delay = Math.max(positive(body.retryAfterSec) ? body.retryAfterSec : 0, pending.interval);
    else if (response.status === 404) return ended("unknown");
    else if (!response.ok) throw refused("Connect result", result, pending.secret);
    else if (body?.state === "connected") return connected(pending, body);
    else if (ENDED.has(body?.state)) return ended(body.state);
    else if (body?.state === "pending") delay = pending.interval;
    else throw outOfStep("/api/connect/receive");
    const next = Date.now() + delay * 1000;
    if (last || next > deadline) return finish(2, { state: "waiting", code: pending.code, expiresAt: pending.expiresAt });
    last = next >= expiry;
    await sleep(delay * 1000);
  }
}

try {
  const options = parseArguments(process.argv.slice(2));
  await { check, start, wait }[options.operation](options);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
