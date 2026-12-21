import { installReadyFixture, fixtureInstallation } from "../../tests/plugin/template-fixture.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { releaseSession, startSession, stateFiles } from "../runtime/local-session.mjs";
import { runnerHost } from "../runtime/runner-client.mjs";
import { RUNTIME_PROTOCOL } from "../lib/execution/client-runtime.mjs";
import { storeConnection } from "../runtime/device-store.mjs";
import { isolatedHome } from "../../tests/plugin/isolated-home.mjs";

const BIN = fileURLToPath(new URL("./harness-watch.mjs", import.meta.url));
const TOKEN = "hu_" + "a".repeat(43);
const VERSION = "012345abcdef";
const COPY = readFileSync(new URL("../../docs/conventions/product-copy.md", import.meta.url), "utf8");
const CONFIG = { version: 1, project: { owner: "owner", repo: "repo", branch: "main", slug: "owner-repo" },
  workspaces: [{ id: "app", path: ".", agent: "dev", verify: ["npm test"] }] };
const IDENTITY = { owner: "OWNER", repo: "REPO", slug: "owner-repo", available: true };
const EMPTY = { templateProtocol: "template-release-v1", head: { action: "none", reason: "No work." }, items: [] };
const READY = { ...EMPTY, items: [{ key: "ITEM-01", node: "plan", version: 1, action: "dispatch", agent: "dev", hint: "Plan.", format: null }] };
const GENEROUS_REQUEST_TIMEOUT = "5";
const BASE_ENV = { ...process.env };
for (const key of Object.keys(BASE_ENV)) if (key.startsWith("HARNESS_") || key.startsWith("DOTENV_CONFIG_") || key === "NODE_OPTIONS" || key === "CLAUDE_PLUGIN_ROOT") delete BASE_ENV[key];
delete BASE_ENV.STAGEKEEPER_LOCAL_OPERATIONS;
Object.assign(BASE_ENV, isolatedHome());
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

it("managed Claude watch retains stopping ownership and requires the shared release operation", async t => {
  const f = await fixture(t), start = await f.start(["--managed"]);
  assert.equal(json(f.lockPath).client, "claude"); assert.equal(json(f.lockPath).mode, "watch");
  const stopped = await f.run(["--stop", "--session", start.event.session]).result;
  assert.equal(stopped.event.event, "stopping"); assert.equal(json(f.lockPath).lifecycle, "stopping");
  assert.equal((await f.start(["--force", "--managed"])).event.event, "locked");
  assert.equal((await releaseSession(stateFiles(f.directory), start.event.session)).event, "released");
  assert.equal(existsSync(f.lockPath), false);
});

async function waitFor(predicate) {
  const expires = performance.now() + 7000;
  while (!predicate()) { if (performance.now() > expires) assert.fail("Fixture barrier timed out."); await delay(10); }
}

async function fixture(t, { config = CONFIG, body, token = TOKEN } = {}) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "harness-watch-test-"));
  const children = new Set();
  const calls = [];
  const runnerCalls = [];
  let runnerHandler = (body, res) => { res.statusCode = 404; res.end(); };
  const pending = new Set();
  let handler = async (request, response) => {
    send(response, request, request.params.name === "project_get" ? IDENTITY : EMPTY);
  };
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url.startsWith("/api/templates?")) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ templateRelease: { ...fixtureInstallation, id: fixtureInstallation.releaseId, schemaVersion: 1 } })); return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw);
    if (req.url === "/api/runner") {
      runnerCalls.push({ body: request, headers: req.headers, at: performance.now() });
      await runnerHandler(request, res);
      return;
    }
    calls.push({ request, headers: req.headers, url: req.url, method: req.method, at: performance.now() });
    const task = Promise.resolve(handler(request, res));
    pending.add(task);
    try { await task; } finally { pending.delete(task); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q");
  writeFileSync(path.join(root, "harness.json"), JSON.stringify(config));
  writeFileSync(path.join(root, "CLAUDE.md"), body ?? `Owner hash abcdef123456\n<!-- harness:runbook:start -->\nThis document is runbook version \`${VERSION}\`.\ncall({runbook: "${VERSION}"})\ncall({runbook: "${VERSION}"})\n<!-- harness:runbook:end -->\n`);
  installReadyFixture(root);
  const directory = path.join(root, ".git", "harness");
  const lockPath = path.join(directory, "watch.lock.json");
  const policyPath = path.join(directory, "watch.json");
  const run = (args, env = {}, checkout = root) => {
    const child = spawn(process.execPath, [BIN, "--root", checkout, ...args], {
      env: { ...BASE_ENV, HARNESS_TOKEN: token, HARNESS_SERVER: url, ...env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    children.add(child);
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), 20000);
    const result = new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code, signal) => {
        children.delete(child); clearTimeout(timer);
        if (signal) { resolve({ code, signal, stdout, stderr }); return; }
        try {
          assert.equal(stderr, "");
          assert.equal(stdout.trim().split(/\r?\n/).length, 1);
          const event = JSON.parse(stdout);
          if (event.event === "error" && event.code !== "access-refused") {
            const row = COPY.split(/\r?\n/).find((line) => line.startsWith(`| ${event.code} |`));
            assert.ok(row, `Missing product-copy reason for ${event.code}`);
            assert.equal(event.reason, row.split("|")[2].trim());
          }
          resolve({ code, event, stdout, stderr });
        } catch (error) { reject(error); }
      });
    });
    return { child, result };
  };
  t.after(async () => {
    const active = [...children];
    const closed = active.map((child) => new Promise((resolve) => child.once("close", resolve)));
    active.forEach((child) => child.kill());
    await Promise.all(closed);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    assert.equal(path.dirname(path.resolve(root)), path.resolve(realpathSync(tmpdir())));
    assert.ok(path.basename(root).startsWith("harness-watch-test-"));
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const start = async (extra = [], env) => (await run(["--start", "--commit", "no", "--propose", "no", ...extra], env).result);
  const pollWithin = (deadline) => (session) => run(["--session", session, "--interval", "0.02", "--deadline", deadline, "--request-timeout", GENEROUS_REQUEST_TIMEOUT]);
  const poll = pollWithin("0.1"), pollBriefly = pollWithin("0.01");
  return { root, url, directory, lockPath, policyPath, calls, runnerCalls, git, run, start, poll, pollBriefly,
    setHandler: (value) => { handler = value; },
    setRunnerHandler: (value) => { runnerHandler = value; },
    snapshot: () => [lockPath, policyPath].map((file) => existsSync(file) ? readFileSync(file, "utf8") : null) };
}

function send(res, request, value, { sse = false, isError = false } = {}) {
  const envelope = { jsonrpc: "2.0", id: request.id, result: { content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) } };
  res.setHeader("content-type", sse ? "text/event-stream" : "application/json");
  res.end(sse ? `: keepalive\r\n\r\nevent: message\r\ndata: ${JSON.stringify(envelope)}\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/message"}\r\n\r\n` : JSON.stringify(envelope));
}

it("starts, checks, polls matching SSE and stops with one JSON event; sends the actual checkout version and project every time", async (t) => {
  const f = await fixture(t);
  const { event } = await f.start();
  assert.equal(event.event, "started");
  assert.deepEqual(event.policy, { commit: false, propose: false });
  const checked = await f.run(["--check", "--session", event.session]).result;
  assert.equal(checked.event.event, "owned");
  assert.deepEqual(checked.event.policy, event.policy);
  f.setHandler(async (request, res) => send(res, request, READY, { sse: true }));
  const work = await f.poll(event.session).result;
  assert.equal(work.event.event, "work");
  assert.deepEqual(work.event.items, [{ key: "ITEM-01", node: "plan", version: 1, action: "dispatch", agent: "dev", format: null, entry: null }]);
  assert.equal(json(f.lockPath).poller, null);
  for (const call of f.calls) {
    assert.equal(call.url, "/api/mcp"); assert.equal(call.method, "POST");
    assert.equal(call.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(call.headers.accept, "application/json, text/event-stream");
    assert.equal(call.request.jsonrpc, "2.0"); assert.equal(call.request.method, "tools/call");
    assert.deepEqual(call.request.params.arguments, call.request.params.name === "project_get" ? { project: "owner-repo" } : { project: "owner-repo", runbook: VERSION, client: "claude", installation: fixtureInstallation, modelControl: { protocol: "role-models-v1", action: "advice", client: "claude", mode: "foreground", session: event.session, host: runnerHost() } });
  }
  assert.equal(new Set(f.calls.map((call) => call.request.id)).size, f.calls.length);
  assert.equal((await f.run(["--stop", "--session", event.session]).result).event.event, "stopped");
  assert.equal(existsSync(f.lockPath), false);
  assert.equal((await f.run(["--stop", "--session", event.session]).result).event.event, "stopped");
});

it("rejects invalid arguments before requests or state writes", async (t) => {
  const f = await fixture(t);
  for (const args of [[], ["--start"], ["--start", "--commit", "yes", "--propose", "perhaps"], ["--unknown"],
    ["--session"], ["--session", ""], ["--session", "s", "--force"], ["--start", "--stop"],
    ["--session", "s", "--session", "s"], ...["NaN", "Infinity", "0", "-1"].map((value) => ["--session", "s", "--interval", value]),
    ["--session", "s", "--deadline", "111"], ["--session", "s", "--request-timeout", "21"]]) {
    const result = await f.run(args).result;
    assert.equal(result.code, 1); assert.equal(result.event.code, "invalid-arguments");
    assert.equal(result.event.reason, "Invalid watch arguments. Check the mode, required values, and positive timing limits.");
  }
  assert.equal(f.calls.length, 0); assert.equal(existsSync(f.directory), false);
});

it("rejects token shape, owner tokens, missing user slug and forbidden server URLs without writes", async (t) => {
  const f = await fixture(t);
  for (const token of ["", "hs_" + "a".repeat(43), "ho_" + "a".repeat(43), "hu_" + "a".repeat(40), "hu_" + "a".repeat(42), "hu_" + "a".repeat(44), "hu_" + "!".repeat(43)]) {
    assert.equal((await f.start([], { HARNESS_TOKEN: token })).event.code, "invalid-token");
  }
  for (const url of ["ftp://localhost", "http://u:p@localhost", "http://localhost?token=x", "http://localhost#x", "not-a-url"]) {
    assert.equal((await f.start(["--server", url])).event.code, "invalid-config");
  }
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify({ ...CONFIG, project: { owner: "owner", repo: "repo", branch: "main" } }));
  assert.equal((await f.start()).event.code, "missing-project");
  assert.equal(f.calls.length, 0); assert.equal(existsSync(f.directory), false);
});

it("watches with the stored connection ahead of the shell's token and server, and a delegated runner child with its own token", { skip: process.platform === "win32" ? "Windows keeps the store in the registry" : false }, async (t) => {
  const f = await fixture(t), home = mkdtempSync(path.join(realpathSync(tmpdir()), "harness-watch-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  storeConnection({ token: TOKEN, server: f.url }, { home, shell: "" });
  const delegated = "hu_" + "d".repeat(43);

  const started = await f.start([], { HOME: home, HARNESS_TOKEN: "hu_" + "o".repeat(43), HARNESS_SERVER: "" });
  const fromStore = f.calls.map((call) => call.headers.authorization);
  assert.equal((await f.run(["--stop", "--session", started.event.session]).result).event.event, "stopped");
  const child = await f.start([], { HOME: home, HARNESS_TOKEN: delegated, HARNESS_BINDING_TOKEN_HASH: createHash("sha256").update(TOKEN).digest("hex") });
  const fromChild = f.calls.slice(fromStore.length).map((call) => call.headers.authorization);

  assert.equal(started.event.event, "started");
  assert.ok(fromStore.length > 0 && fromStore.every((value) => value === `Bearer ${TOKEN}`), fromStore.join(", "));
  assert.equal(child.event.event, "started");
  assert.ok(fromChild.length > 0 && fromChild.every((value) => value === `Bearer ${delegated}`), fromChild.join(", "));
});

it("refuses an unmanaged legacy installation before network or session writes", async t => {
  const f = await fixture(t, { body: "Legacy runbook." });
  const { event } = await f.start(["--server", `${f.url}/api/mcp/owner/`], { HARNESS_SERVER: "https://invalid.example" });
  assert.equal(event.event, "error"); assert.equal(event.code, "invalid-config");
  assert.equal(f.calls.length, 0); assert.equal(existsSync(f.directory), false);
});

it("rejects inconsistent/damaged managed version declarations and markers before IO", async (t) => {
  const f = await fixture(t);
  for (const body of [
    '<!-- harness:runbook:start -->runbook: "012345abcdef"',
    '<!-- harness:runbook:end --><!-- harness:runbook:start -->',
    '<!-- harness:runbook:start --><!-- harness:runbook:start --><!-- harness:runbook:end -->',
    '<!-- harness:runbook:start -->runbook: "012345abcdef" runbook: "abcdef012345"<!-- harness:runbook:end -->',
    '<!-- harness:runbook:start -->This document is runbook version `WRONG`<!-- harness:runbook:end -->',
    '<!-- harness:runbook:start -->runbook: "broken<!-- harness:runbook:end -->',
  ]) {
    writeFileSync(path.join(f.root, "CLAUDE.md"), body);
    assert.equal((await f.start()).event.code, "invalid-config");
  }
  assert.equal(f.calls.length, 0); assert.equal(existsSync(f.directory), false);
});

it("refuses mismatched/unavailable/incomplete project_get bodies before lock or policy creation", async (t) => {
  const f = await fixture(t);
  for (const [body, code] of [[{ ...IDENTITY, repo: "foreign" }, "identity-mismatch"],
    [{ ...IDENTITY, slug: "foreign" }, "identity-mismatch"], [{ ...IDENTITY, available: false, reason: "Not selected." }, "access-refused"],
    [{ owner: "owner", repo: "repo", slug: "owner-repo" }, "protocol-error"]]) {
    f.setHandler(async (request, res) => send(res, request, body));
    assert.equal((await f.start()).event.code, code);
    assert.equal(existsSync(f.directory), false);
  }
});

it("serializes concurrent starts and rejects a live duplicate poller without network or releasing its lock", async (t) => {
  const f = await fixture(t);
  const starts = await Promise.all([f.start(), f.start()]);
  assert.deepEqual(starts.map((result) => result.event.event).sort(), ["locked", "started"]);
  const session = starts.find((result) => result.event.event === "started").event.session;
  const release = deferred();
  f.setHandler(async (request, res) => { await release.promise; send(res, request, READY); });
  t.after(() => release.resolve());
  const first = f.run(["--session", session, "--deadline", "0.1"]);
  await waitFor(() => f.calls.length === 3);
  const before = f.snapshot();
  assert.equal((await f.poll(session).result).event.code, "poller-active");
  assert.deepEqual(f.snapshot(), before); assert.equal(f.calls.length, 3);
  release.resolve();
  assert.equal((await first.result).event.event, "work");
});

it("discards delayed work after force; old response/cleanup/stop cannot change the successor's bytes", async (t) => {
  const f = await fixture(t);
  const session = (await f.start()).event.session;
  const release = deferred();
  f.setHandler(async (request, res) => {
    if (request.params.name === "pipeline_next") await release.promise;
    send(res, request, request.params.name === "project_get" ? IDENTITY : READY);
  });
  t.after(() => release.resolve());
  const old = f.run(["--session", session, "--deadline", "0.1"]);
  await waitFor(() => f.calls.length === 2);
  const successor = (await f.start(["--force"])).event;
  const before = f.snapshot();
  const result = await old.result;
  assert.equal(result.event.event, "replaced");
  release.resolve();
  assert.deepEqual(f.snapshot(), before);
  assert.equal((await f.run(["--stop", "--session", session]).result).event.event, "replaced");
  assert.deepEqual(f.snapshot(), before); assert.equal(json(f.lockPath).id, successor.session);
});

it("stops a hung poller and can stop its own session after all config/environment inputs disappear", async (t) => {
  const f = await fixture(t);
  const hung = (await f.start()).event.session;
  f.setHandler(async () => {});
  const poller = f.run(["--session", hung, "--deadline", "0.2"]);
  await waitFor(() => f.calls.length === 2);
  assert.equal((await f.run(["--stop", "--session", hung], { HARNESS_TOKEN: "", HARNESS_SERVER: "" }).result).event.event, "stopped");
  assert.equal((await poller.result).event.event, "replaced");
  f.setHandler(async (request, res) => send(res, request, IDENTITY));
  const session = (await f.start()).event.session;
  rmSync(path.join(f.root, "harness.json")); rmSync(path.join(f.root, "CLAUDE.md"));
  const stopped = await f.run(["--stop", "--session", session], { HARNESS_TOKEN: "", HARNESS_SERVER: "" }).result;
  assert.equal(stopped.event.event, "stopped");
  assert.equal(existsSync(f.lockPath), false); assert.equal(existsSync(f.policyPath), false);
});

it("checks binding without repeat changes, rejects changed config/token, and preserves corrupted state even on force/stop", async (t) => {
  const f = await fixture(t);
  const session = (await f.start()).event.session;
  const initialState = json(f.lockPath).state;
  assert.equal((await f.run(["--check", "--session", session]).result).event.event, "owned");
  assert.deepEqual(json(f.lockPath).state, initialState);
  const before = f.snapshot();
  assert.equal((await f.run(["--check", "--session", session], { HARNESS_TOKEN: "hu_" + "b".repeat(43) }).result).event.code, "binding-changed");
  assert.deepEqual(f.snapshot(), before);
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify(CONFIG) + "\n");
  assert.equal((await f.run(["--check", "--session", session]).result).event.code, "binding-changed");
  assert.deepEqual(f.snapshot(), before);
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify(CONFIG));
  writeFileSync(f.policyPath, JSON.stringify({ schemaVersion: 1, session, commit: "yes", propose: false }));
  const corrupt = f.snapshot();
  for (const args of [["--check", "--session", session], ["--stop", "--session", session]]) {
    assert.equal((await f.run(args).result).event.code, "corrupt-state"); assert.deepEqual(f.snapshot(), corrupt);
  }
  assert.equal((await f.start(["--force"])).event.code, "corrupt-state"); assert.deepEqual(f.snapshot(), corrupt);
});

it("preserves idle repeat state, resets on an observed empty set, and stops on the third returned work set", async (t) => {
  const f = await fixture(t);
  const session = (await f.start()).event.session;
  f.setHandler(async (request, res) => send(res, request, READY));
  assert.equal((await f.poll(session).result).event.event, "work");
  assert.equal((await f.poll(session).result).event.event, "work");
  f.setHandler(async (request, res) => send(res, request, EMPTY));
  assert.equal((await f.poll(session).result).event.event, "idle");
  assert.deepEqual(json(f.lockPath).state, { lastSignature: null, repeats: 0, stuck: false });
  f.setHandler(async (request, res) => send(res, request, READY));
  for (const expected of ["work", "work", "stuck"]) assert.equal((await f.poll(session).result).event.event, expected);
  assert.equal(existsSync(f.lockPath), false); assert.equal(existsSync(f.policyPath), false);
  assert.equal(readdirSync(f.directory).length, 0);
});

it("uses the shared common Git directory while refusing reuse from a linked checkout", async (t) => {
  const f = await fixture(t);
  f.git("-c", "user.name=Watch Fixture", "-c", "user.email=fixture@example.invalid", "add", "harness.json", "CLAUDE.md", "harness.lock.json", "docs", ".claude");
  f.git("-c", "user.name=Watch Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
  const linked = path.join(f.root, "linked checkout's space");
  f.git("worktree", "add", "--detach", linked, "HEAD");
  const session = (await f.start()).event.session;
  assert.equal((await f.run(["--start", "--commit", "no", "--propose", "no"], {}, linked).result).event.event, "locked");
  assert.equal((await f.run(["--check", "--session", session], {}, linked).result).event.code, "binding-changed");
  assert.equal((await f.run(["--stop", "--session", session], { HARNESS_TOKEN: "", HARNESS_SERVER: "" }, linked).result).event.event, "stopped");
});

it("bounds hung fetch/body and Retry-After by the deadline, aborts readers and leaves an idle session without a poller", async (t) => {
  for (const mode of ["fetch", "body", "retry-after"]) {
    const f = await fixture(t);
    const session = (await f.start()).event.session;
    f.setHandler(async (_request, res) => {
      if (mode === "body") { res.writeHead(200, { "content-type": "text/event-stream" }); res.write(": keepalive\n\n"); }
      if (mode === "retry-after") { res.writeHead(429, { "retry-after": "3600" }); res.end(); }
    });
    const started = performance.now();
    const result = await f.run(["--session", session, "--interval", "0.02", "--deadline", "0.003", "--request-timeout", "0.2"]).result;
    assert.equal(result.event.event, "idle");
    assert.ok(performance.now() - started < 1600, "180ms internal deadline plus process/OS overhead");
    assert.equal(json(f.lockPath).poller, null);
  }
});

it("counts five consecutive transient failures, resets after success, and spaces transient retries", async (t) => {
  const f = await fixture(t);
  const session = (await f.start()).event.session;
  const transientRequests = new Set();
  let number = 0;
  f.setHandler(async (request, res) => {
    number++;
    if (number === 3) send(res, request, EMPTY);
    else { transientRequests.add(request.id); res.writeHead(number % 2 === 0 ? 408 : 503); res.end(); }
  });
  const result = await f.run(["--session", session, "--interval", "0.03", "--deadline", "0.1", "--request-timeout", GENEROUS_REQUEST_TIMEOUT]).result;
  assert.equal(result.event.code, "request-failed"); assert.equal(number, 8);
  const calls = f.calls.slice(1);
  let retryGaps = 0;
  for (let i = 1; i < calls.length; i++) {
    if (!transientRequests.has(calls[i - 1].request.id)) continue;
    const gap = calls[i].at - calls[i - 1].at;
    assert.ok(gap >= 20, `Retry arrived after ${gap}ms`);
    retryGaps++;
  }
  assert.equal(retryGaps, 6);
  assert.equal(existsSync(f.lockPath), false);
});

it("fails closed on fatal HTTP/RPC/tool/schema/oversize responses without reflecting secrets or following redirects", async (t) => {
  const f = await fixture(t);
  for (const mode of ["401", "403", "404", "redirect", "rpc", "tool", "schema", "oversize"]) {
    f.setHandler(async (request, res) => send(res, request, IDENTITY));
    const session = (await f.start()).event.session;
    f.setHandler(async (request, res) => {
      if (mode === "401") await delay(300);
      if (/^\d+$/.test(mode)) { res.writeHead(Number(mode), { "content-type": "application/json" }); res.end(JSON.stringify({ error: `Bearer ${TOKEN}` })); }
      else if (mode === "redirect") { res.writeHead(302, { location: `${f.url}/stolen` }); res.end(); }
      else if (mode === "tool") send(res, request, { error: `Secret ${TOKEN}` }, { isError: true });
      else if (mode === "schema") send(res, request, { items: [] });
      else { res.setHeader("content-type", "application/json"); res.end(mode === "oversize" ? "x".repeat(1024 * 1024 + 1) : JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -1, message: TOKEN } })); }
    });
    const before = f.calls.length;
    const result = await f.run(["--session", session, "--interval", "0.02", "--deadline", "0.2", "--request-timeout", "5"]).result;
    assert.equal(result.code, 1, JSON.stringify({ mode, event: result.event })); assert.equal(result.event.event, "error");
    assert.equal(f.calls.length, before + 1);
    assert.ok(!result.stdout.includes(TOKEN)); assert.ok(!result.stdout.includes("Bearer"));
    if (mode === "401") assert.equal(result.event.reason, "The server refused this device's connection (401). Run /harness:init or $harness-init to connect it again.");
    if (mode === "403") assert.equal(result.event.reason, "The server refused this device's connection (403).");
    assert.equal(existsSync(f.lockPath), false); assert.equal(existsSync(f.policyPath), false);
  }
});

it("leaves an abandoned guard untouched and requires explicit force for an expired session", async (t) => {
  const f = await fixture(t);
  const session = (await f.start()).event.session;
  const lock = json(f.lockPath); lock.seenAt = "2020-01-01T00:00:00.000Z";
  writeFileSync(f.lockPath, JSON.stringify(lock));
  assert.equal((await f.start()).event.event, "locked");
  assert.equal(json(f.lockPath).id, session);
  mkdirSync(path.join(f.directory, "watch.guard"));
  const before = f.snapshot();
  const result = await f.run(["--check", "--session", session]).result;
  assert.equal(result.event.code, "guard-busy"); assert.deepEqual(f.snapshot(), before);
  assert.equal(existsSync(path.join(f.directory, "watch.guard")), true);
});

it("recovers only a provably dead poller and preserves a live or unknown PID", async (t) => {
  const f = await fixture(t);
  const session = (await f.start()).event.session;
  const deadPid = 2147483644;
  let lock = json(f.lockPath);
  lock.poller = { pid: process.pid, nonce: "live-owner" };
  writeFileSync(f.lockPath, JSON.stringify(lock));
  const before = f.snapshot();
  assert.equal((await f.poll(session).result).event.code, "poller-active");
  assert.deepEqual(f.snapshot(), before);
  lock.poller = { pid: deadPid, nonce: "dead-owner" };
  writeFileSync(f.lockPath, JSON.stringify(lock));
  f.setHandler(async (request, res) => send(res, request, READY));
  assert.equal((await f.poll(session).result).event.event, "work");
  assert.equal(json(f.lockPath).poller, null);
});

it("retries five request/body timeouts and removes only its own terminal state", async (t) => {
  for (const body of [false, true]) {
    const f = await fixture(t);
    const session = (await f.start()).event.session;
    f.setHandler(async (_request, res) => {
      if (body) { res.writeHead(200, { "content-type": "text/event-stream" }); res.write(": keepalive\n\n"); }
    });
    const result = await f.run(["--session", session, "--interval", "0.01", "--deadline", "0.2", "--request-timeout", "1"]).result;
    assert.equal(result.event.code, "request-failed");
    assert.equal(f.calls.length, 6);
    assert.equal(existsSync(f.lockPath), false);
    assert.equal(readdirSync(f.directory).length, 0);
  }
});

it("honors a longer Retry-After, and a healthy overview restarts failure counting", async (t) => {
  const f = await fixture(t);
  const session = (await f.start()).event.session;
  let count = 0;
  f.setHandler(async (request, res) => {
    if (++count === 1) { res.writeHead(429, { "retry-after": "0.2" }); res.end(); }
    else send(res, request, READY);
  });
  assert.equal((await f.poll(session).result).event.event, "work");
  assert.ok(f.calls[2].at - f.calls[1].at >= 190);
});

it("refuses non-Git/bare roots, malformed config and missing runbook without network/state writes", async (t) => {
  const f = await fixture(t);
  const plain = path.join(f.root, "plain"); mkdirSync(plain);
  const bare = path.join(f.root, "bare"); f.git("init", "--bare", "-q", bare);
  for (const checkout of [path.join(f.root, "absent"), bare]) {
    assert.equal((await f.run(["--start", "--commit", "no", "--propose", "no"], {}, checkout).result).event.code, "invalid-config");
  }
  assert.equal((await f.run(["--start", "--commit", "no", "--propose", "no"], { GIT_CEILING_DIRECTORIES: f.root }, plain).result).event.code, "invalid-config");
  writeFileSync(path.join(f.root, "harness.json"), "{");
  assert.equal((await f.start()).event.code, "invalid-config");
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify(CONFIG)); rmSync(path.join(f.root, "CLAUDE.md"));
  assert.equal((await f.start()).event.code, "invalid-config");
  assert.equal(f.calls.length, 0); assert.equal(existsSync(f.directory), false);
});

it("does not reflect the known token through actionable identifiers or write it to state", async (t) => {
  const f = await fixture(t);
  const session = (await f.start()).event.session;
  f.setHandler(async (request, res) => send(res, request, { ...READY, items: [{ ...READY.items[0], key: TOKEN }] }));
  const result = await f.poll(session).result;
  assert.equal(result.event.code, "protocol-error"); assert.ok(!result.stdout.includes(TOKEN));
  assert.equal(readdirSync(f.directory).length, 0);
});

it("runs the real CLI with shell-safe plugin/root arguments containing spaces and apostrophes, without a plugin-root environment variable", async (t) => {
  const f = await fixture(t);
  const pluginRoot = path.join(f.root, "plugin's space");
  const sourceRoot = fileURLToPath(new URL("..", import.meta.url));
  for (const name of loadedPluginModules(["bin/harness-watch.mjs"])) {
    const target = path.join(pluginRoot, name);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(sourceRoot, name), target);
  }
  const cli = path.join(pluginRoot, "bin", "harness-watch.mjs");
  const session = (await f.start()).event.session;
  const quoteBash = (value) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  const quotePS = (value) => "'" + value.replaceAll("'", "''") + "'";
  const shells = process.platform === "win32"
    ? [["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command"], quotePS],
      [path.join(process.env.ProgramFiles ?? "C:/Program Files", "Git", "bin", "bash.exe"), ["-c"], quoteBash]]
    : [["/bin/bash", ["-c"], quoteBash]];
  for (const [program, prefix, quote] of shells) {
    if (path.isAbsolute(program) && !existsSync(program)) { t.diagnostic(`Shell unavailable: ${program}`); continue; }
    const command = [process.platform === "win32" && program === "powershell.exe" ? "&" : "",
      quote(process.execPath), quote(cli), "--root", quote(f.root), "--check", "--session", quote(session)].filter(Boolean).join(" ");
    const child = spawn(program, [...prefix, command], { env: { ...BASE_ENV, HARNESS_TOKEN: TOKEN, HARNESS_SERVER: f.url }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; }); child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), 10000);
    try {
      const code = await new Promise((resolve, reject) => { child.once("close", resolve); child.once("error", reject); });
      assert.equal(code, 0, stderr); assert.equal(stderr, "");
      assert.equal(stdout.trim().split(/\r?\n/).length, 1);
      assert.equal(JSON.parse(stdout).event, "owned");
    } finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); }
  }
});

it("preserves state-free startup when config changes while project_get is in flight", async (t) => {
  const f = await fixture(t);
  const release = deferred();
  t.after(() => release.resolve());
  f.setHandler(async (request, res) => { await release.promise; send(res, request, IDENTITY); });
  const start = f.start();
  await waitFor(() => f.calls.length === 1);
  writeFileSync(path.join(f.root, "harness.json"), JSON.stringify(CONFIG) + "\n");
  release.resolve();
  assert.equal((await start).event.code, "binding-changed");
  assert.equal(existsSync(f.lockPath), false); assert.equal(existsSync(f.policyPath), false);
});

const SESSION_BIN = fileURLToPath(new URL("./harness-session.mjs", import.meta.url));
const runnerReply = (status, body) => (_request, res) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
const LEASE_OK = runnerReply(200, { ok: true, paused: false });
const byOp = (replies) => (request, res) => (replies[request.op] ?? runnerReply(404, {}))(request, res);
const ops = (f) => f.runnerCalls.map((call) => call.body.op === "beat" ? `beat:${call.body.state ?? "-"}` : call.body.op);

function runSession(f, args, checkout = f.root, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SESSION_BIN, "--root", checkout, ...args], {
      env: { ...BASE_ENV, HARNESS_TOKEN: TOKEN, HARNESS_SERVER: f.url, ...env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      try { assert.equal(stderr, ""); assert.equal(stdout.trim().split(/\r?\n/).length, 1); resolve({ code, event: JSON.parse(stdout) }); }
      catch (error) { reject(error); }
    });
  });
}

it("a managed start takes the server lease and records it in the lock", async (t) => {
  const f = await fixture(t);
  f.setRunnerHandler(byOp({ start: LEASE_OK }));
  const { event, code } = await f.start(["--managed"]);
  assert.equal(code, 0); assert.equal(event.event, "started");
  assert.equal(json(f.lockPath).runnerLease, true);
  assert.deepEqual(f.runnerCalls.map((call) => call.body), [{ op: "start", session: event.session, mode: "session", host: runnerHost(), project: "owner-repo" }]);
  assert.equal(f.runnerCalls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(JSON.stringify(f.runnerCalls[0].body).includes(TOKEN), false);
});

it("a busy lease removes the new local lock and reports where the other runner is", async (t) => {
  const f = await fixture(t);
  const holder = { mode: "session", host: "desk", seenAt: "2026-10-20T12:00:00.000Z" };
  f.setRunnerHandler(byOp({ start: runnerReply(409, { error: "busy", code: "RUNNER_BUSY", holder }) }));
  const { event, code } = await f.start(["--managed"]);
  assert.equal(code, 0); assert.deepEqual(event, { event: "busy", holder });
  assert.equal(existsSync(f.lockPath), false); assert.equal(existsSync(f.policyPath), false);
});

it("a refused lease removes the new local lock and keeps the server's reason", async (t) => {
  const f = await fixture(t);
  f.setRunnerHandler(byOp({ start: runnerReply(403, { error: "This project is not selected for use." }) }));
  const { event, code } = await f.start(["--managed"]);
  assert.equal(code, 1); assert.equal(event.code, "access-refused"); assert.equal(event.reason, "This project is not selected for use.");
  assert.equal(existsSync(f.lockPath), false);
});

it("takes over only on an explicit managed start", async (t) => {
  const f = await fixture(t);
  for (const args of [["--start", "--commit", "no", "--propose", "no", "--takeover"], ["--session", "s", "--takeover"], ["--check", "--session", "s", "--takeover"]]) {
    const { event, code } = await f.run(args).result;
    assert.equal(code, 1); assert.equal(event.code, "invalid-arguments");
  }
  assert.equal(f.calls.length + f.runnerCalls.length, 0);
  f.setRunnerHandler(byOp({ start: LEASE_OK }));
  await f.start(["--managed", "--takeover"]);
  assert.equal(f.runnerCalls[0].body.takeover, true);
});

it("resends a transient lease start with the same session", async (t) => {
  const f = await fixture(t);
  let attempts = 0;
  f.setRunnerHandler((request, res) => (++attempts < 3 ? runnerReply(503, {}) : LEASE_OK)(request, res));
  const { event } = await f.start(["--managed"]);
  assert.equal(event.event, "started");
  assert.deepEqual(f.runnerCalls.map((call) => call.body.session), [event.session, event.session, event.session]);
  assert.equal(json(f.lockPath).runnerLease, true);
});

it("without the server route a managed start runs on the local lock alone and never calls the route again", async (t) => {
  const f = await fixture(t);
  const { event } = await f.start(["--managed"]);
  assert.equal(json(f.lockPath).runnerLease, false);
  f.setHandler(async (request, res) => send(res, request, READY));
  assert.equal((await f.poll(event.session).result).event.event, "work");
  assert.equal((await runSession(f, ["--check", "--client", "claude", "--session", event.session])).event.event, "owned");
  assert.deepEqual(ops(f), ["start"]);
});

it("with a lease a poll signals before pipeline_next and reports working before it hands out work", async (t) => {
  const f = await fixture(t);
  f.setRunnerHandler(byOp({ start: LEASE_OK, beat: LEASE_OK }));
  const { event } = await f.start(["--managed"]);
  f.setHandler(async (request, res) => send(res, request, READY));
  assert.equal((await f.poll(event.session).result).event.event, "work");
  assert.deepEqual(ops(f), ["start", "beat:idle", "beat:working"]);
  assert.ok(f.runnerCalls[1].at < f.calls.at(-1).at, "the signal goes before pipeline_next");
});

it("a web pause holds new work without calling pipeline_next or counting toward stuck", async (t) => {
  const f = await fixture(t);
  f.setRunnerHandler(byOp({ start: runnerReply(200, { ok: true, paused: true }), beat: runnerReply(200, { ok: true, paused: true }) }));
  const { event } = await f.start(["--managed"]);
  f.setHandler(async (request, res) => send(res, request, request.params.name === "project_get" ? IDENTITY : READY));
  const before = f.calls.length;
  for (let i = 0; i < 4; i++) { const polled = (await f.pollBriefly(event.session).result).event; assert.equal(polled.event, "idle", JSON.stringify(polled)); }
  assert.equal(f.calls.length, before, "no pipeline_next while paused");
  assert.ok(ops(f).filter((op) => op === "beat:idle").length >= 4);
  assert.deepEqual(json(f.lockPath).state, { lastSignature: null, repeats: 0, stuck: false });
  f.setRunnerHandler(byOp({ beat: LEASE_OK }));
  assert.equal((await f.poll(event.session).result).event.event, "work");
});

it("ends a poll as replaced when another runner took the lease", async (t) => {
  const f = await fixture(t);
  f.setRunnerHandler(byOp({ start: LEASE_OK, beat: runnerReply(409, { error: "Another runner took over this project. This one stops.", code: "RUNNER_REPLACED" }) }));
  const { event } = await f.start(["--managed"]);
  const result = await f.poll(event.session).result;
  assert.equal(result.code, 0);
  assert.deepEqual(result.event, { event: "replaced", session: event.session, seenAt: null });
  assert.equal(json(f.lockPath).poller, null);
});

it("skips a signal the server no longer routes and keeps handing out work", async (t) => {
  const f = await fixture(t);
  f.setRunnerHandler(byOp({ start: LEASE_OK }));
  const { event } = await f.start(["--managed"]);
  f.setHandler(async (request, res) => send(res, request, READY));
  assert.equal((await f.poll(event.session).result).event.event, "work");
  assert.deepEqual(ops(f), ["start", "beat:idle", "beat:working"]);
});

it("tells the server once when a poll ends stuck or in error, and keeps the event when that fails", async (t) => {
  const f = await fixture(t);
  f.setRunnerHandler(byOp({ start: LEASE_OK, beat: LEASE_OK, stop: runnerReply(500, {}) }));
  const { event } = await f.start(["--managed"]);
  f.setHandler(async (request, res) => send(res, request, READY));
  const results = [];
  for (let i = 0; i < 3; i++) results.push(await f.poll(event.session).result);
  assert.deepEqual(results.map((result) => [result.event.event, result.code]), [["work", 0], ["work", 0], ["stuck", 0]]);
  assert.deepEqual(f.runnerCalls.filter((call) => call.body.op === "stop").map((call) => call.body), [{ op: "stop", session: event.session, reason: "stuck", project: "owner-repo" }]);

  const g = await fixture(t);
  g.setRunnerHandler(byOp({ start: LEASE_OK, beat: LEASE_OK, stop: LEASE_OK }));
  const second = (await g.start(["--managed"])).event;
  g.setHandler(async (_request, res) => { res.statusCode = 503; res.end(); });
  const failed = await g.poll(second.session).result;
  assert.equal(failed.event.code, "request-failed"); assert.equal(failed.code, 1);
  assert.deepEqual(g.runnerCalls.filter((call) => call.body.op === "stop").map((call) => call.body.reason), ["error"]);
});

it("refuses a lock whose lease record is not a boolean", async (t) => {
  const f = await fixture(t);
  f.setRunnerHandler(byOp({ start: LEASE_OK }));
  const { event } = await f.start(["--managed"]);
  writeFileSync(f.lockPath, JSON.stringify({ ...json(f.lockPath), runnerLease: "yes" }));
  const result = await f.poll(event.session).result;
  assert.equal(result.event.code, "corrupt-state");
  assert.equal(f.runnerCalls.length, 1);
});

it("a session check signals a held lease without a state and reports the web pause or an unreachable server", async (t) => {
  const f = await fixture(t);
  let beat = runnerReply(200, { ok: true, paused: true });
  f.setRunnerHandler((request, res) => (request.op === "start" ? LEASE_OK : beat)(request, res));
  const { event } = await f.start(["--managed"]);
  const check = () => runSession(f, ["--check", "--client", "claude", "--session", event.session]);
  const paused = await check();
  assert.equal(paused.code, 0); assert.equal(paused.event.event, "owned"); assert.equal(paused.event.paused, true);
  assert.deepEqual(f.runnerCalls.at(-1).body, { op: "beat", session: event.session, project: "owner-repo" });
  beat = runnerReply(503, {});
  const down = await check();
  assert.equal(down.code, 0); assert.equal(down.event.server, "unreachable"); assert.equal("paused" in down.event, false);
  beat = runnerReply(404, {});
  const gone = await check();
  assert.equal(gone.event.event, "owned"); assert.equal("paused" in gone.event || "server" in gone.event, false);
  beat = runnerReply(409, { error: "Another runner took over this project. This one stops.", code: "RUNNER_REPLACED" });
  assert.deepEqual((await check()).event, { event: "replaced", session: event.session, seenAt: null });
});

it("a release tells the server the owner stopped the lease, and succeeds when the server is down", async (t) => {
  for (const reply of [LEASE_OK, runnerReply(500, {})]) {
    const f = await fixture(t);
    f.setRunnerHandler(byOp({ start: LEASE_OK, stop: reply }));
    const { event } = await f.start(["--managed"]);
    assert.equal((await runSession(f, ["--stop", "--session", event.session])).event.event, "stopping");
    assert.equal((await runSession(f, ["--release", "--session", event.session])).event.event, "released");
    assert.equal(existsSync(f.lockPath), false);
    assert.deepEqual(f.runnerCalls.at(-1).body, { op: "stop", session: event.session, reason: "owner", project: "owner-repo" });
  }
});

it("foreground sessions never call the runner route, even with a lease record", async (t) => {
  const f = await fixture(t);
  const started = await runSession(f, ["--start", "--client", "claude", "--commit", "no", "--propose", "no"]);
  assert.equal(started.event.event, "started");
  writeFileSync(f.lockPath, JSON.stringify({ ...json(f.lockPath), runnerLease: true }));
  assert.equal((await runSession(f, ["--check", "--client", "claude", "--session", started.event.session])).event.event, "owned");
  await runSession(f, ["--stop", "--session", started.event.session]);
  assert.equal((await runSession(f, ["--release", "--session", started.event.session])).event.event, "released");
  assert.equal(f.runnerCalls.length, 0);
});

it("a session check from another checkout names the changed checkout for Claude and keeps the Codex refusal", async (t) => {
  const f = await fixture(t);
  f.git("-c", "user.name=Watch Fixture", "-c", "user.email=fixture@example.invalid", "add", "harness.json", "CLAUDE.md", "harness.lock.json", "docs", ".claude");
  f.git("-c", "user.name=Watch Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
  const linked = path.join(f.root, "linked");
  f.git("worktree", "add", "--detach", linked, "HEAD");
  const check = (client, session, checkout) => runSession(f, ["--check", "--client", client, "--session", session], checkout);
  const claude = (await f.start(["--managed"])).event.session, binding = json(f.lockPath).binding;
  assert.equal((await check("claude", claude)).event.event, "owned");
  const moved = await check("claude", claude, linked);
  const row = COPY.split(/\r?\n/).find((line) => line.startsWith("| binding-changed |"));
  assert.deepEqual([moved.code, moved.event.code, moved.event.reason], [1, "binding-changed", row.split("|")[2].trim()]);
  assert.equal((await runSession(f, ["--stop", "--session", claude])).event.event, "stopping");
  assert.equal((await runSession(f, ["--release", "--session", claude])).event.event, "released");
  for (const checkout of [f.root, linked]) {
    mkdirSync(path.join(checkout, "docs", "harness"), { recursive: true });
    writeFileSync(path.join(checkout, "docs", "harness", "codex-package.json"), JSON.stringify({ client: "codex", protocol: RUNTIME_PROTOCOL, runbook: VERSION }));
    installReadyFixture(checkout, "codex");
  }
  const codex = (await startSession(stateFiles(f.directory), binding, { client: "codex", commit: false, propose: false })).session;
  assert.equal((await check("codex", codex)).event.event, "owned");
  const refused = await check("codex", codex, linked);
  assert.deepEqual([refused.code, refused.event.code, refused.event.reason],
    [1, "session-refused", "Invalid configuration, ownership or server response; stop and reconnect with the current client init skill."]);
});

function loadedPluginModules(entries) {
  const plugin = fileURLToPath(new URL("..", import.meta.url)), loaded = new Set();
  const visit = (file) => {
    const name = path.relative(plugin, file).replaceAll("\\", "/");
    if (loaded.has(name)) return;
    loaded.add(name);
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(/\b(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) visit(path.resolve(path.dirname(file), specifier));
  };
  for (const entry of entries) visit(path.join(plugin, entry));
  return loaded;
}

it("the watch skill preflight lists exactly the modules the watch and session helpers load", () => {
  const loaded = loadedPluginModules(["bin/harness-watch.mjs", "bin/harness-session.mjs"]);
  const skill = readFileSync(new URL("../skills/watch/SKILL.md", import.meta.url), "utf8");
  const preflight = skill.slice(skill.indexOf("Resolve that absolute root"), skill.indexOf("Read that exact reconciliation contract"));
  assert.deepEqual([...preflight.matchAll(/`((?:bin|lib|runtime)\/[^`]+)`/g)].map(([, name]) => name).sort(), [...loaded].sort());
});

it("the watch skill has a background run commit and resume a handoff from a role it dispatched instead of waiting for the owner", () => {
  const skill = readFileSync(new URL("../skills/watch/SKILL.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  const section = (from, to) => skill.slice(skill.indexOf(from), skill.indexOf(to));
  const permissions = section("## 5. Permissions and handoffs", "## 6. Stop and failure");
  const once = section("## 7. One background run", "## Commands and quoting");
  assert.ok(permissions.length > 0 && once.length > 0, "both sections are present");
  assert.match(permissions, /In a background run \(section 7\), the runner's stored commit policy stands in for the owner's commit and continuation request/);
  assert.match(permissions, /a main-loop commit handoff outside a background run, pauses automatic execution/);
  assert.match(once, /A commit handoff from a role you dispatched in this run is not an owner wait/);
  assert.match(once, /Commit only the handed-off file under the runbook's rules, then resume that role's same run \*\*without outcome\*\*/);
  assert.match(once, /A handoff that an earlier run left behind still waits for the owner/);
  assert.doesNotMatch(once, /gate, hold or handoff/);
});

it("with a lease, waits as long as the server says before the next check, paused or not", async (t) => {
  for (const paused of [false, true]) {
    const f = await fixture(t);
    f.setRunnerHandler(byOp({ start: LEASE_OK, beat: runnerReply(200, { ok: true, paused, nextBeatIn: 60 }) }));
    const { event } = await f.start(["--managed"]);
    const before = f.calls.length;
    const result = await f.run(["--session", event.session, "--interval", "0.02", "--deadline", "0.02", "--request-timeout", GENEROUS_REQUEST_TIMEOUT]).result;
    assert.equal(result.event.event, "idle", JSON.stringify(result.event));
    const [first, ...beats] = ops(f);
    const lookups = f.calls.length - before;
    assert.equal(first, "start");
    assert.ok(beats.length >= 1 && beats.length <= 2 && beats.every((op) => op === "beat:idle"),
      `paused ${paused}: the server's 60 s allows one beat, plus at most one where the sleep meets the deadline; the 20 ms interval alone would give dozens (${beats})`);
    assert.ok(paused ? lookups === 0 : lookups >= 1 && lookups <= beats.length, `paused ${paused}: ${lookups} pipeline_next`);
  }
});

it("reports the installed Claude version only for explicitly configured loopback watch and lease calls", async t => {
  const expected = JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;
  for (const [enabled, host, version] of [["0", "127.0.0.1", undefined], ["1", "127.0.0.1", expected], ["1", "127.1", undefined]]) {
    const f = await fixture(t);
    f.setRunnerHandler(byOp({ start: LEASE_OK, beat: LEASE_OK, stop: LEASE_OK }));
    const env = { HARNESS_SERVER: f.url.replace("127.0.0.1", host), STAGEKEEPER_LOCAL_OPERATIONS: enabled };
    const { event, code } = await f.start(["--managed"], env);

    assert.equal(code, 0);
    assert.equal(event.event, "started");
    assert.equal(f.calls.length, 1);
    const [mcp] = f.calls;
    assert.equal(mcp.url, "/api/mcp");
    assert.equal(mcp.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(mcp.headers["x-stagekeeper-plugin-version"], version);
    assert.deepEqual(mcp.request.params, { name: "project_get", arguments: { project: "owner-repo" } });
    assert.equal(f.runnerCalls.length, 1);
    const [runner] = f.runnerCalls;
    assert.equal(runner.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(runner.headers["x-stagekeeper-plugin-version"], version);
    assert.deepEqual(runner.body, { op: "start", session: event.session, mode: "session", host: runnerHost(), project: "owner-repo" });

    const checked = await runSession(f, ["--check", "--client", "claude", "--session", event.session], f.root, env);
    assert.equal(checked.event.event, "owned");
    assert.equal(f.runnerCalls.at(-1).headers["x-stagekeeper-plugin-version"], version);
    assert.deepEqual(f.runnerCalls.at(-1).body, { op: "beat", session: event.session, project: "owner-repo" });

    assert.equal((await runSession(f, ["--stop", "--session", event.session], f.root, env)).event.event, "stopping");
    assert.equal((await runSession(f, ["--release", "--session", event.session], f.root, env)).event.event, "released");
    assert.equal(f.runnerCalls.at(-1).headers["x-stagekeeper-plugin-version"], undefined);
    assert.deepEqual(f.runnerCalls.at(-1).body, { op: "stop", session: event.session, reason: "owner", project: "owner-repo" });
  }
});
