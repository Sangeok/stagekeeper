import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { readPending, readStoredConnection, storeConnection, writePending } from "../runtime/device-store.mjs";
import { isolatedHome } from "../../tests/plugin/isolated-home.mjs";

const BIN = fileURLToPath(new URL("./harness-connect.mjs", import.meta.url));
const TOKEN = "hu_" + "c".repeat(43);
const STORED = "hu_" + "s".repeat(43);
const SECRET = "receive-secret-" + "x".repeat(40);
const CODE = "KXRT-4821";
const DEVICE = { name: "build-mac", os: "macos" };
const WINDOWS_STORE = process.platform === "win32" && "Windows keeps the connection in the real user environment";
const BASE_ENV = Object.fromEntries(Object.entries({ ...process.env, ...isolatedHome() })
  .filter(([name]) => !["HARNESS_TOKEN", "HARNESS_SERVER", "HARNESS_BINDING_TOKEN_HASH"].includes(name)));
const PENDING = { status: 200, body: { state: "pending" } };
const inMinutes = minutes => new Date(Date.now() + minutes * 60_000).toISOString();

function device(t) {
  const home = mkdtempSync(path.join(realpathSync.native(tmpdir()), "stagekeeper-connect-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { home, env: { ...BASE_ENV, HOME: home, USERPROFILE: home, SHELL: "/bin/zsh" } };
}

async function fakeServer(t, { start, receive = [PENDING], check = { status: 200, body: { device: DEVICE } } } = {}) {
  const requests = [], replies = [...receive];
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", chunk => { raw += chunk; });
    request.on("end", () => {
      requests.push({ at: Date.now(), method: request.method, path: request.url, authorization: request.headers.authorization ?? null, body: raw ? JSON.parse(raw) : null });
      const reply = request.url === "/api/connect" ? start
        : request.url === "/api/connect/receive" ? (replies.length > 1 ? replies.shift() : replies[0])
          : request.url === "/api/device" ? check : { status: 404, body: { error: "Not found." } };
      response.writeHead(reply.status, { "Content-Type": "application/json", ...reply.headers });
      response.end(JSON.stringify(reply.body));
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

const connect = (env, args, timeout = 30_000) => new Promise(resolve => {
  const started = Date.now();
  execFile(process.execPath, [BIN, ...args], { env, encoding: "utf8", windowsHide: true, timeout }, (error, stdout, stderr) => {
    const lines = stdout.split(/\r?\n/).filter(Boolean);
    let event = null;
    try { event = lines.length === 1 ? JSON.parse(lines[0]) : null; } catch { event = null; }
    resolve({ code: error ? error.code : 0, stdout, stderr, lines, event, elapsed: Date.now() - started });
  });
});

const ticket = (overrides = {}) => ({ code: CODE, secret: SECRET, expiresAt: inMinutes(10), interval: 0.05, ...overrides });
const pendingRequest = (home, server, overrides = {}) => writePending({ server, ...ticket(overrides) }, { home });

it("--check reports a missing connection without contacting the server", async t => {
  const { env } = device(t), server = await fakeServer(t);

  const result = await connect(env, ["--check", "--server", server.url]);

  assert.equal(result.code, 3, result.stderr) ;
  assert.deepEqual(result.event, { state: "disconnected", reason: "missing" });
  assert.deepEqual(server.requests, []);
});

it("--check reports the connected device, its server and where its credential came from", async t => {
  const { env } = device(t), server = await fakeServer(t);

  const result = await connect({ ...env, HARNESS_TOKEN: TOKEN }, ["--check", "--server", server.url]);

  assert.equal(result.code, 0, result.stderr) ;
  assert.deepEqual(result.event, { state: "connected", device: DEVICE, server: server.url, source: "env" });
  assert.deepEqual(server.requests.map(request => [request.method, request.path, request.authorization]), [["GET", "/api/device", `Bearer ${TOKEN}`]]);
  assert.ok(!(result.stdout + result.stderr).includes(TOKEN));
});

it("--check judges the stored connection before an older shell token and reports a revoked one as disconnected", { skip: WINDOWS_STORE }, async t => {
  const { home, env } = device(t), server = await fakeServer(t, { check: { status: 401, body: { error: "Invalid token." } } });
  storeConnection({ token: STORED, server: server.url }, { home, shell: "" });

  const result = await connect({ ...env, HARNESS_TOKEN: TOKEN }, ["--check", "--server", server.url]);

  assert.equal(result.code, 3, result.stderr);
  assert.deepEqual(result.event, { state: "disconnected", reason: "revoked" });
  assert.deepEqual(server.requests.map(request => request.authorization), [`Bearer ${STORED}`]);
});

for (const [label, check, message] of [
  ["a server error", { status: 500, body: { error: "Server error." } }, /^Device check failed \(HTTP 500\): Server error\.$/m],
  ["a request limit", { status: 429, body: { error: "Request limit reached.", code: "RATE_LIMITED", retryAfterSec: 7 } }, /Wait 7 seconds before retrying\./],
  ["a reason that echoes the credential", { status: 500, body: { error: `Bad Bearer ${TOKEN}` } }, /^Device check failed \(HTTP 500\): Internal Server Error$/m],
]) {
  it(`--check exits 1 with one sentence on stderr for ${label}`, async t => {
    const { env } = device(t), server = await fakeServer(t, { check });

    const result = await connect({ ...env, HARNESS_TOKEN: TOKEN }, ["--check", "--server", server.url]);

    assert.equal(result.code, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, message);
    assert.ok(!result.stderr.includes(TOKEN));
  });
}

it("--check names each plaintext HARNESS_TOKEN line left in a shell profile, connected or not, without its value", { skip: WINDOWS_STORE }, async t => {
  const { home, env } = device(t), server = await fakeServer(t);
  writeFileSync(path.join(home, ".zshrc"), `alias ll='ls -l'\nexport HARNESS_TOKEN=${TOKEN}\n`);
  writeFileSync(path.join(home, ".bash_profile"), `HARNESS_TOKEN="${TOKEN}"\n`);
  const plaintextLines = [{ path: path.join(home, ".zshrc"), line: 2 }, { path: path.join(home, ".bash_profile"), line: 1 }];

  const connected = await connect({ ...env, HARNESS_TOKEN: TOKEN }, ["--check", "--server", server.url]);
  const missing = await connect(env, ["--check", "--server", server.url]);

  assert.equal(connected.code, 0, connected.stderr);
  assert.deepEqual(connected.event, { state: "connected", device: DEVICE, server: server.url, source: "env", plaintextLines });
  assert.equal(missing.code, 3, missing.stderr);
  assert.deepEqual(missing.event, { state: "disconnected", reason: "missing", plaintextLines });
  assert.ok(![connected, missing].some(result => (result.stdout + result.stderr).includes(TOKEN)));
});

it("--check exits 1 when the server cannot be reached", async t => {
  const { env } = device(t), server = await fakeServer(t);
  const closed = server.url.replace(/:\d+$/, ":1");

  const result = await connect({ ...env, HARNESS_TOKEN: TOKEN }, ["--check", "--server", closed]);

  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^Cannot reach http:\/\/127\.0\.0\.1:1: /);
});

it("--start sends this computer's name and OS, keeps the receive secret in the pending file and prints a connect URL without the code", async t => {
  const { home, env } = device(t), expiresAt = inMinutes(10);
  const server = await fakeServer(t, { start: { status: 201, body: { code: CODE, secret: SECRET, expiresAt, interval: 2 } } });

  const result = await connect(env, ["--start", "--server", `${server.url}/api/mcp`, "--no-browser"]);

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.event, { state: "waiting", url: `${server.url}/connect`, code: CODE, expiresAt });
  const os = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform] ?? "other";
  assert.deepEqual(server.requests.map(request => [request.method, request.path, request.authorization, request.body]),
    [["POST", "/api/connect", null, { name: hostname().trim().slice(0, 64), os }]]);
  assert.deepEqual(readPending({ home }), { server: server.url, secret: SECRET, code: CODE, expiresAt, interval: 2 });
  assert.ok(!result.stdout.includes(SECRET));
  assert.ok(!result.event.url.includes(CODE) && !result.event.url.includes(CODE.replace("-", "")));
});

it("--start writes no pending request when the server refuses it", async t => {
  const { home, env } = device(t);
  const server = await fakeServer(t, { start: { status: 429, body: { error: "Request limit reached.", code: "RATE_LIMITED", retryAfterSec: 30 } } });

  const result = await connect(env, ["--start", "--server", server.url, "--no-browser"]);

  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^Connect request failed \(HTTP 429\): Request limit reached\. Wait 30 seconds before retrying\.$/m);
  assert.equal(readPending({ home }), null);
});

it("--wait without a started request reports not-started", async t => {
  const { env } = device(t);

  const result = await connect(env, ["--wait"]);

  assert.equal(result.code, 4, result.stderr);
  assert.deepEqual(result.event, { state: "not-started" });
});

it("--wait stores the received connection for the server the request started on, removes the request and reports the profile edit", { skip: WINDOWS_STORE }, async t => {
  const { home, env } = device(t);
  const server = await fakeServer(t, { receive: [PENDING, PENDING, { status: 200, body: { state: "connected", token: TOKEN, device: DEVICE } }] });
  writeFileSync(path.join(home, ".zshrc"), "export HARNESS_TOKEN=hu_old\n");
  pendingRequest(home, server.url);

  const result = await connect({ ...env, HARNESS_SERVER: "https://elsewhere.example" }, ["--wait"]);

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.event, { state: "connected", device: DEVICE, profile: { path: path.join(home, ".zshrc"), added: true }, manualLine: null,
    plaintextLines: [{ path: path.join(home, ".zshrc"), line: 1 }], restart: true });
  assert.deepEqual(readStoredConnection({ home }), { token: TOKEN, server: server.url });
  assert.equal(readPending({ home }), null);
  assert.deepEqual(server.requests.map(request => [request.path, request.body]), Array(3).fill(["/api/connect/receive", { secret: SECRET }]));
  assert.ok(!(result.stdout + result.stderr).includes(TOKEN));
});

it("--wait waits the request's interval between polls and the server's slow-down delay", async t => {
  const { home, env } = device(t);
  const slowDown = { status: 429, headers: { "Retry-After": "1" }, body: { error: "Polling too fast. Retry later.", code: "SLOW_DOWN", retryAfterSec: 1 } };
  const server = await fakeServer(t, { receive: [PENDING, slowDown, { status: 200, body: { state: "denied" } }] });
  pendingRequest(home, server.url, { interval: 0.3 });

  const result = await connect(env, ["--wait"]);

  assert.equal(result.code, 4, result.stderr);
  assert.deepEqual(result.event, { state: "denied" });
  const [first, second, third] = server.requests.map(request => request.at);
  assert.ok(second - first >= 280, `interval: ${second - first} ms`);
  assert.ok(third - second >= 980, `slow-down: ${third - second} ms`);
});

it("--wait reports waiting at its time limit and keeps the request for the next run", async t => {
  const { home, env } = device(t), server = await fakeServer(t);
  pendingRequest(home, server.url);
  const before = readPending({ home });

  const result = await connect(env, ["--wait", "--timeout", "0.4"], 10_000);

  assert.equal(result.code, 2, result.stderr);
  assert.deepEqual(result.event, { state: "waiting", code: CODE, expiresAt: before.expiresAt });
  assert.deepEqual(readPending({ home }), before);
  assert.ok(server.requests.length >= 2, `${server.requests.length} polls`);
});

it("--wait stops at the request's expiry before its default time limit", async t => {
  const { home, env } = device(t), server = await fakeServer(t);
  const expiresAt = new Date(Date.now() + 600).toISOString();
  pendingRequest(home, server.url, { expiresAt });

  const result = await connect(env, ["--wait"], 10_000);

  assert.equal(result.code, 2, result.stderr);
  assert.deepEqual(result.event, { state: "waiting", code: CODE, expiresAt });
  assert.ok(result.elapsed < 5_000, `${result.elapsed} ms`);
});

it("a --wait rerun after the request's expiry polls past a slow-down and reports expired", async t => {
  const { home, env } = device(t);
  const slowDown = { status: 429, body: { error: "Polling too fast. Retry later.", code: "SLOW_DOWN", retryAfterSec: 1 } };
  const server = await fakeServer(t, { receive: [slowDown, { status: 200, body: { state: "expired" } }] });
  pendingRequest(home, server.url, { expiresAt: new Date(Date.now() - 1000).toISOString() });

  const result = await connect(env, ["--wait"], 10_000);

  assert.equal(result.code, 4, result.stderr);
  assert.deepEqual(result.event, { state: "expired" });
  assert.equal(readPending({ home }), null);
  assert.equal(server.requests.length, 2);
});

for (const [state, reply] of [
  ["denied", { status: 200, body: { state: "denied" } }],
  ["expired", { status: 200, body: { state: "expired" } }],
  ["used", { status: 200, body: { state: "used" } }],
  ["unknown", { status: 404, body: { error: "Unknown connect request." } }],
]) {
  it(`--wait ends on ${state}, removes the request and stores nothing`, async t => {
    const { home, env } = device(t), server = await fakeServer(t, { receive: [reply] });
    pendingRequest(home, server.url);

    const result = await connect(env, ["--wait"]);

    assert.equal(result.code, 4, result.stderr);
    assert.deepEqual(result.event, { state });
    assert.equal(readPending({ home }), null);
    assert.equal(existsSync(path.join(home, ".stagekeeper", "env")), false);
  });
}

it("a second --wait after the connection was already received reports used, removes the request and keeps the stored connection", { skip: WINDOWS_STORE }, async t => {
  const { home, env } = device(t), server = await fakeServer(t, { receive: [{ status: 200, body: { state: "used" } }] });
  storeConnection({ token: STORED, server: server.url }, { home, shell: "" });
  const stored = readFileSync(path.join(home, ".stagekeeper", "env"), "utf8");
  pendingRequest(home, server.url);

  const result = await connect(env, ["--wait"]);

  assert.equal(result.code, 4, result.stderr);
  assert.deepEqual(result.event, { state: "used" });
  assert.equal(readPending({ home }), null);
  assert.equal(readFileSync(path.join(home, ".stagekeeper", "env"), "utf8"), stored);
});

it("--wait keeps the request when the server fails, so the next run can resume it", async t => {
  const { home, env } = device(t), server = await fakeServer(t, { receive: [{ status: 500, body: { error: "Server error." } }] });
  pendingRequest(home, server.url);
  const before = readPending({ home });

  const result = await connect(env, ["--wait"]);

  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^Connect result failed \(HTTP 500\): Server error\.$/m);
  assert.deepEqual(readPending({ home }), before);
});

it("refuses unknown, duplicate or misplaced arguments before any request", async t => {
  const { env } = device(t), server = await fakeServer(t);

  for (const args of [[], ["--check", "--start"], ["--check", "--server", server.url, "--server", server.url], ["--wait", "--server", server.url],
    ["--wait", "--timeout", "0"], ["--start", "--timeout", "5"], ["--check", "--token", TOKEN], ["constructor"], ["toString"], ["__proto__"], ["hasOwnProperty"]]) {
    const result = await connect({ ...env, HARNESS_TOKEN: TOKEN }, args);
    assert.equal(result.code, 1, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
    assert.match(result.stderr, /^Usage: harness-connect --check/m, args.join(" "));
  }
  assert.deepEqual(server.requests, []);
});

it("connects end to end: opens only the connect URL, stores the connection and never shows the credential or the receive secret", { skip: WINDOWS_STORE }, async t => {
  const { home, env } = device(t);
  const server = await fakeServer(t, { start: { status: 201, body: ticket() }, receive: [PENDING, { status: 200, body: { state: "connected", token: TOKEN, device: DEVICE } }] });
  const bin = path.join(home, "bin"), opened = path.join(home, "opened.txt");
  mkdirSync(bin);
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$@" > "$STAGEKEEPER_TEST_OPENED"\n`);
    chmodSync(path.join(bin, name), 0o755);
  }
  const shell = { ...env, PATH: `${bin}${path.delimiter}${env.PATH}`, STAGEKEEPER_TEST_OPENED: opened };

  const started = await connect(shell, ["--start", "--server", server.url]);
  const waited = await connect(shell, ["--wait"]);
  const checked = await connect(shell, ["--check"]);
  for (let attempt = 0; attempt < 50 && !existsSync(opened); attempt++) await new Promise(resolve => setTimeout(resolve, 100));

  assert.deepEqual([started.code, waited.code, checked.code], [0, 0, 0], started.stderr + waited.stderr + checked.stderr);
  assert.deepEqual(readFileSync(opened, "utf8").split("\n").filter(Boolean), [`${server.url}/connect`]);
  assert.deepEqual(checked.event, { state: "connected", device: DEVICE, server: server.url, source: "store" });
  assert.equal(server.requests.at(-1).authorization, `Bearer ${TOKEN}`);
  const shown = [started, waited, checked].map(result => result.stdout + result.stderr).join("\n") + readFileSync(opened, "utf8");
  assert.ok(!shown.includes(TOKEN) && !shown.includes(SECRET));
});
