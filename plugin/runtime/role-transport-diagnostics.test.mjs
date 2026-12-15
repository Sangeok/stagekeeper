import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { RUNTIME_MARKER } from "../lib/execution/client-runtime.mjs";
import { codexRoleFile, renderCodexRole, ROLE_TOOLS } from "./codex-agent.mjs";
import { AppServer, neutralHeadersHelper, roleCommandPath } from "./codex-server.mjs";
import { dispatchFreshRole } from "./codex-thread.mjs";
import { checkSession, gitRoot, readState, recordedChildren, startSession, stateFiles, WatchFailure } from "./local-session.mjs";

const eventName = "role-transport-diagnostic";
const row = (fields = {}) => ({ event: eventName, role: "doc-auditor", firstCause: "process-exit", systemCode: null,
  ownership: null, monitorTerminationRequested: false, exitCode: null, exitSignal: null,
  turnStartRequested: true, turnStarted: true, matchingTerminal: false, ...fields });

async function fixture(t, options = {}) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "role-transport-test-"));
  let scratch;
  t.after(() => {
    if (scratch) rmSync(scratch, { recursive: true });
    rmSync(root, { recursive: true });
  });
  execFileSync("git", ["init", "-q", "--template=", root], { windowsHide: true, stdio: "ignore" });
  const files = stateFiles(gitRoot(root).directory);
  const binding = { root, server: "http://127.0.0.1:1", project: "transport", configHash: "1".repeat(64), tokenHash: "2".repeat(64) };
  const started = await startSession(files, binding, { client: "codex", commit: false, propose: false });
  const agent = options.agent ?? "doc-auditor";
  const roleTarget = path.join(root, codexRoleFile(agent)), verifier = { path: "fixture/SKILL.md", checksum: "fixture" };
  const tools = ROLE_TOOLS[agent] ?? ROLE_TOOLS.dev;
  mkdirSync(path.dirname(roleTarget), { recursive: true });
  writeFileSync(roleTarget, renderCodexRole(`---\nname: ${agent}\ndescription: Fixture role\ntools: ${tools.map(tool => "mcp__harness__" + tool).join(", ")}\n---\n${RUNTIME_MARKER}`, ROLE_TOOLS[agent] ? agent : "dev"));
  mkdirSync(path.join(root, "docs/harness"), { recursive: true });
  writeFileSync(path.join(root, "docs/harness/codex-package.json"), JSON.stringify({ verifier }));
  const controller = new AbortController(), turn = Promise.withResolvers(), diagnostics = [];
  const child = new EventEmitter();
  child.pid = options.spawnError ? undefined : process.pid;
  for (const stream of ["stdin", "stdout", "stderr"]) child[stream] = new PassThrough();
  const send = (...lines) => child.stdout.write(lines.map(value => typeof value === "string" ? value : JSON.stringify(value)).join("\n") + "\n");
  const terminal = (status = "completed") => ({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "fixture-turn", status } } });
  let closed = false, kills = 0, interrupts = 0, config;
  const close = (code, signal) => { if (!closed) { closed = true; child.emit("close", code, signal); } };
  child.kill = () => { kills++; if (child.pid) { child.emit("exit", null, "SIGTERM"); close(null, "SIGTERM"); } };
  child.stdin.on("data", chunk => {
    const message = JSON.parse(chunk.toString());
    if (message.id === undefined || message.method === undefined) return;
    queueMicrotask(() => {
      const reply = result => ({ id: message.id, result });
      if (message.method === "config/read") send(reply({ config }));
      else if (message.method === "skills/list") send(reply({ data: [] }));
      else if (message.method === "thread/start") send(reply({ thread: { id: "fixture-thread" } }));
      else if (message.method === "command/exec") send(reply({ exitCode: 0, stdout: "harness-role-execution-ready" }));
      else if (message.method === "turn/start") {
        const response = reply({ turn: { id: "fixture-turn" } });
        if (options.sameReadTerminal) send(response, terminal(), "{");
        else send(response);
        turn.resolve();
      } else if (message.method === "turn/interrupt") {
        interrupts++;
        send(reply({}), terminal("interrupted"));
      } else send(reply({}));
    });
  });
  const runtime = {
    signal: controller.signal,
    codexExecutable: () => ({ executable: "fixture", prefix: [] }),
    verifierPackage: () => verifier,
    installedRoleRuntime: () => ({}),
    verifyRoleRuntime: async () => {},
    createRoleCommandBackend: async ({ fileBroker }) => fileBroker,
    createRoleGit: ({ fileBroker }) => fileBroker,
    roleBridge: async () => ({ url: "http://127.0.0.1:1/fixture", result: () => ({ done: true, receipt: { done: true } }), abort() {}, async close() {} }),
    inspectHostPolicy: async (_cli, arguments_, directory, _files, _session, _binding, url, names, toolTimeoutSec) => {
      scratch = directory;
      const filesystem = Object.fromEntries([...arguments_.find(value => value.startsWith("permissions.harness-role.filesystem="))
        .matchAll(/("(?:[^"\\]|\\.)*")=("(?:[^"\\]|\\.)*")/g)].map(([, key, value]) => [JSON.parse(key), JSON.parse(value)]));
      config = { agents: { enabled: false }, approval_policy: "never", default_permissions: "harness-role", web_search: "disabled", project_doc_max_bytes: 0,
        features: { multi_agent: false, apps: false, hooks: false, memories: false, goals: false, view_image: false, request_permissions_tool: false,
          code_mode: { enabled: false }, shell_tool: !["darwin", "win32"].includes(process.platform), unified_exec: false },
        permissions: { "harness-role": { extends: ":read-only", filesystem, network: { enabled: false } } },
        mcp_servers: { harness: { enabled: true, url, enabled_tools: names, tool_timeout_sec: toolTimeoutSec, default_tools_approval_mode: "prompt",
          tools: Object.fromEntries(names.map(name => [name, { approval_mode: "approve" }])),
          bearer_token_env_var: "HARNESS_ROLE_CAPABILITY", http_headers_helper: neutralHeadersHelper() } },
        shell_environment_policy: { inherit: "none", set: { PATH: roleCommandPath() } } };
      return [];
    },
    spawn: () => {
      if (options.spawnError) queueMicrotask(() => { child.emit("error", options.spawnError); close(-2, null); });
      return child;
    },
    createAppServer: peer => {
      const server = new AppServer(peer);
      server.listeners.add(message => { if (options.listenerFailure && message.method === "fixture/callback") throw new Error("PRIVATE_LISTENER_CONTENT"); });
      if (options.observerFailure) {
        const observe = server.observeTransport.bind(server);
        server.observeTransport = callback => {
          const detach = observe(callback);
          return () => { detach(); throw options.observerFailure; };
        };
      }
      if (options.closeFailure) {
        const close = server.close.bind(server);
        server.close = async () => { await close(); throw options.closeFailure; };
      }
      return server;
    },
    checkSession: async (...args) => {
      if (options.ownerFailure) {
        const state = await checkSession(...args);
        if (recordedChildren(readState(files).lock).length) throw options.ownerFailure;
        return state;
      }
      return checkSession(...args);
    },
    record: diagnostic => {
      if (diagnostic.event !== eventName) return;
      diagnostics.push(diagnostic);
      return options.record?.();
    },
  };
  const outcome = dispatchFreshRole({ binding, config: { project: { slug: "transport" }, workspaces: [] }, token: "fixture-token" },
    files, started.session, { key: "FIX-1", agentKey: "FIX-1", agent }, runtime);
  void outcome.catch(() => {});
  const running = async () => { await Promise.race([turn.promise, outcome]); await setImmediate(); };
  return { child, close, controller, diagnostics, guard: files.guard, interrupts: () => interrupts, kills: () => kills,
    outcome, running, send, terminal, retained: () => recordedChildren(readState(files).lock).length };
}

it("keeps an observed exit before a broken input and retains an unconfirmed turn", async t => {
  const f = await fixture(t);
  await f.running();
  f.child.emit("exit", 7, null);
  f.child.stdin.emit("error", Object.assign(new Error("PRIVATE_STDIN_CONTENT"), { code: "EPIPE" }));
  f.close(7, null);
  await assert.rejects(f.outcome, { message: "Role transport failed" });
  assert.deepEqual(f.diagnostics, [row({ exitCode: 7 })]);
  assert.equal(f.retained(), 1);
});

it("preserves the native input error code when it precedes exit", async t => {
  const f = await fixture(t);
  await f.running();
  f.child.stdin.emit("error", Object.assign(new Error("PRIVATE_STDIN_CONTENT"), { code: "EPIPE" }));
  f.child.emit("exit", 7, null);
  f.close(7, null);
  await assert.rejects(f.outcome, { message: "Role transport failed" });
  assert.deepEqual(f.diagnostics, [row({ firstCause: "stdin-error", systemCode: "EPIPE", exitCode: 7 })]);
  assert.equal(f.retained(), 1);
});

for (const [message, firstCause] of [["{", "response-parse"], ["null", "response-handler"], [{ method: "fixture/callback" }, "response-handler"]]) {
  it(`preserves ${firstCause} of ${typeof message === "string" ? message : message.method} after an interrupt terminal and cleanup`, async t => {
    const f = await fixture(t, { listenerFailure: true });
    await f.running();
    f.send(message);
    await assert.rejects(f.outcome, { message: "Role transport failed" });
    assert.deepEqual(f.diagnostics, [row({ firstCause, matchingTerminal: true, exitSignal: "SIGTERM" })]);
    assert.equal(f.retained(), 0);
  });
}

it("rebuilds a direct transport notification from observations alone despite a throwing recorder", async t => {
  const f = await fixture(t, { agent: "private-developer", record: () => { throw new Error("PRIVATE_READER_CONTENT"); } });
  await f.running();
  f.send({ method: "transport/error", firstCause: "ownership-check", systemCode: "ENOSPC",
    params: { exitCode: 100, exitSignal: "SIGKILL", role: "qa-verifier", session: "PRIVATE_ID" } });
  f.close(0, null);
  await assert.rejects(f.outcome, { message: "Role transport failed" });
  assert.deepEqual(f.diagnostics, [row({ role: "dev", firstCause: "transport-notification", exitCode: 0 })]);
  assert.equal(f.retained(), 1);
});

for (const [error, ownership] of [
  [new WatchFailure("corrupt-state", "PRIVATE_WATCH_CONTENT", { phase: "state-write", target: "lock", systemCode: "ENOSPC", path: "PRIVATE_PATH" }),
    { phase: "state-write", target: "lock", systemCode: "ENOSPC" }],
  [Object.assign(new Error("PRIVATE_OWNER_CONTENT"), { code: "EIO", diagnostic: { phase: "state-write", target: "lock", systemCode: "ENOSPC" } }),
    { phase: "operation", target: "unknown", systemCode: "EIO" }],
  [Object.defineProperty(new Error("PRIVATE_OWNER_GETTER"), "code", { get() { throw new Error("PRIVATE_GETTER"); } }), null],
]) {
  it(`preserves a monitor stop with ${ownership?.systemCode ?? "no readable error code"} despite rejected recording`, async t => {
    const f = await fixture(t, { ownerFailure: error, record: () => Promise.reject(new Error("PRIVATE_REPORTING_ERROR")) });
    await assert.rejects(f.outcome, { message: "Role transport failed" });
    assert.deepEqual(f.diagnostics, [row({ firstCause: "ownership-check", ownership, monitorTerminationRequested: true, exitSignal: "SIGTERM" })]);
    assert.equal(f.retained(), 1);
    assert.equal(f.kills(), 1);
  });
}

it("records the original owner write error when its partial data makes guard cleanup fail", async t => {
  const f = await fixture(t);
  await f.running();
  const owner = path.join(f.guard, "owner.json"), write = fs.writeFileSync;
  t.mock.method(fs, "writeFileSync", (destination, content, options) => {
    if (destination !== owner) return write(destination, content, options);
    write(destination, "{", options);
    throw Object.assign(new Error("PRIVATE_OWNER_CONTENT"), { code: "ENOSPC" });
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await assert.rejects(f.outcome, { message: "Role transport failed" });
  assert.deepEqual(f.diagnostics, [row({ firstCause: "ownership-check",
    ownership: { phase: "state-write", target: "guard-owner", systemCode: "ENOSPC" },
    monitorTerminationRequested: true, exitSignal: "SIGTERM" })]);
  assert.equal(f.retained(), 1);
  assert.equal(existsSync(f.guard), true);
  assert.equal(readFileSync(owner, "utf8"), "{");
});

it("separates a PID-less synthetic spawn failure from an observed process exit", async t => {
  const error = Object.assign(new Error("PRIVATE_EXECUTABLE_PATH"), { code: "ENOENT" });
  const f = await fixture(t, { spawnError: error, record: () => new Promise(() => {}) });
  await assert.rejects(f.outcome, { message: "Codex process did not start" });
  assert.deepEqual(f.diagnostics, [row({ firstCause: "process-error", systemCode: "ENOENT", turnStartRequested: false, turnStarted: false })]);
  assert.equal(f.retained(), 0);
});

it("keeps the existing cleanup exception with the earlier cause despite a failing observer detach", async t => {
  const closeFailure = new Error("fixture cleanup failed");
  const f = await fixture(t, { closeFailure, observerFailure: new Error("PRIVATE_OBSERVER_DETACH") });
  await f.running();
  f.send("{");
  await assert.rejects(f.outcome, error => error === closeFailure);
  assert.deepEqual(f.diagnostics, [row({ firstCause: "response-parse", exitSignal: "SIGTERM", matchingTerminal: true })]);
  assert.equal(f.retained(), 1);
});

it("lets an observed exit drain its matching terminal without diagnosing the close as a failure", async t => {
  const f = await fixture(t);
  await f.running();
  f.child.emit("exit", 0, null);
  f.send(f.terminal());
  f.close(0, null);
  assert.equal((await f.outcome).event, "done");
  assert.deepEqual(f.diagnostics, []);
  assert.equal(f.retained(), 0);
});

it("does not report a later fault from the same read as a successfully acknowledged matching terminal", async t => {
  const f = await fixture(t, { sameReadTerminal: true });
  assert.equal((await f.outcome).event, "done");
  assert.deepEqual(f.diagnostics, []);
  assert.equal(f.retained(), 0);
});

it("does not treat an explicitly stopped turn and its cleanup signal as a transport failure", async t => {
  const f = await fixture(t, { observerFailure: new Error("PRIVATE_OBSERVER_DETACH") });
  await f.running();
  f.controller.abort();
  await assert.rejects(f.outcome, { message: "Role turn failed or interrupted" });
  assert.equal(f.interrupts(), 1);
  assert.deepEqual(f.diagnostics, []);
  assert.equal(f.retained(), 0);
});
