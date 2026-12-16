import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { it } from "node:test";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { createCodexExecution, createMainLoopBridge } from "./codex-main-loop.mjs";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { roleBridge } from "./codex-thread.mjs";
import { atomicWrite, guardLegacyReclaim, readState, startSession, stateFiles } from "./local-session.mjs";

const key = "FIXTURE-17";
const plan = `docs/plans/${key}.md`;
const headArgs = { key, operation: "head" };
const domain = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition"];
const deadline = { timeout: 30000 };
const requestTimeout = 20000;

function client(url) {
  let id = 0;
  const packet = (name, args) => ({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } });
  return {
    async call(name, args) {
      const response = await fetch(url, { method: "POST", body: JSON.stringify(packet(name, args)), signal: AbortSignal.timeout(requestTimeout) });
      return response.json();
    },
    holdBody(name, args) {
      const body = JSON.stringify(packet(name, args));
      const held = request(url, { method: "POST", agent: false, signal: AbortSignal.timeout(requestTimeout),
        headers: { Expect: "100-continue", "Content-Length": Buffer.byteLength(body) } });
      const arrived = once(held, "continue");
      const response = once(held, "response").then(async ([reply]) => {
        let text = "";
        for await (const chunk of reply) text += chunk;
        return JSON.parse(text);
      });
      void response.catch(() => {});
      held.flushHeaders();
      return { arrived, finish: () => held.end(body), response };
    },
    async pipeline(calls) {
      const endpoint = new URL(url);
      const packets = calls.map(([name, args]) => packet(name, args));
      const socket = createConnection({ host: endpoint.hostname, port: Number(endpoint.port), signal: AbortSignal.timeout(requestTimeout) });
      try {
        socket.setEncoding("utf8");
        socket.write(packets.map((message, index) => {
          const body = JSON.stringify(message), connection = index === packets.length - 1 ? "close" : "keep-alive";
          return `POST ${endpoint.pathname} HTTP/1.1\r\nHost: ${endpoint.host}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: ${connection}\r\n\r\n${body}`;
        }).join(""));
        let text = "";
        for await (const chunk of socket) text += chunk;
        const replies = new Map(text.split("\r\n").filter(line => line.startsWith('{"jsonrpc"')).map(line => {
          const reply = JSON.parse(line);
          return [reply.id, reply];
        }));
        return packets.map(message => replies.get(message.id));
      } finally { socket.destroy(); }
    },
  };
}

function value(reply) {
  assert.equal(reply.error, undefined, JSON.stringify(reply.error));
  return JSON.parse(reply.result.content[0].text);
}

async function fixture(t, { commit = true, roleProgress = "finished" } = {}) {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "resident-git-bridge-"));
  const records = [], calls = [], roleBindings = [], receipts = [], scratch = [], enteredDispatch = Promise.withResolvers();
  const started = Promise.withResolvers(), checks = [];
  let nextCheck, app, rpc, inspectCycle;
  t.after(async () => {
    for (const check of checks) check.release.resolve();
    try { if (inspectCycle) { app?.finish(); await inspectCycle.done; } }
    finally { for (const directory of [root, ...scratch]) rmSync(directory, { force: true, recursive: true }); }
  });
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe", windowsHide: true }).trim();
  git("init", "-q", "--initial-branch=fixture");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  mkdirSync(path.join(root, "docs/harness"), { recursive: true });
  mkdirSync(path.join(root, "docs/plans"));
  mkdirSync(path.join(root, "src"));
  const verifier = { path: "fixture/SKILL.md", checksum: "fixture" };
  writeFileSync(path.join(root, "docs/harness/codex-package.json"), JSON.stringify({ verifier }));
  git("add", ".");
  git("commit", "-qm", "baseline");
  const original = git("rev-parse", "HEAD"), planLocation = path.join(root, plan);
  writeFileSync(planLocation, "# Fixture plan\n");
  const entry = { runId: "pipeline-run", entryId: "plan-entry", slotId: "plan" };
  const resume = { key, format: "slots-v1", agent: "dev", agentRunId: "agent-run", entry };
  const receipt = { runId: resume.agentRunId, revision: 1, stepId: "plan" };
  const handoff = { key, action: "wait", on: "handoff", node: "plan", version: 1, note: plan, resume };
  const input = { client: "codex", config: { project: { slug: "fixture" }, workspaces: [{ agent: "dev", path: "src" }] },
    binding: { root, server: "http://127.0.0.1:1", project: "fixture", configHash: "a".repeat(64), tokenHash: "b".repeat(64) } };
  const files = stateFiles(path.join(root, ".git/harness"));
  const session = await startSession(files, input.binding, { client: "codex", commit, propose: false });
  const lock = readState(files).lock;
  atomicWrite(files.lock, guardLegacyReclaim({ ...lock, mode: "resident" }));

  const execution = createCodexExecution({ input, files, session: session.session, branch: "fixture",
    beat: async () => ({ kind: "ok", paused: false, stop: null }), record: row => {
      records.push(row);
      if (row.event === "model-start") started.resolve();
    } }, {
    verifierPackage: () => verifier,
    stageVerifierPackage: (_source, directory) => { scratch.push(directory); return { ...verifier, path: path.join(directory, "SKILL.md") }; },
    installedRoleRuntime: () => ({}), verifyRoleRuntime: async () => {},
    createRoleCommandBackend: async ({ fileBroker }) => fileBroker,
    codexExecutable: () => ({ executable: "fixture", prefix: [] }),
    async inspectHostPolicy(_cli, _config, _scratch, _files, _session, _binding, url) { rpc = client(url); return []; },
    spawn: () => ({ pid: process.pid, stdin: new PassThrough() }), assertRolePolicy() {}, verifyRoleExecution: async () => {},
    createAppServer() {
      app = { closed: false, listeners: new Set(),
        finish() { for (const listener of this.listeners) listener({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "fixture-turn", status: "completed" } } }); },
        async request(method) {
          if (method === "thread/start") return { thread: { id: "fixture-thread" } };
          if (method === "turn/start") return { turn: { id: "fixture-turn" } };
          return {};
        },
        async close() { this.closed = true; },
      };
      return app;
    },
    async createMainLoopTools(context) {
      const tools = await createMainLoopTools(context, {
        listTools: async () => domain.map(name => ({ name })),
        async callTool(_input, name, args) {
          calls.push({ name, args });
          if (name === "pipeline_next") return args.key ? handoff : { items: [handoff], head: { action: "none" } };
          if (name === "board_get") {
            if (args.planHandoff && nextCheck) {
              const check = nextCheck;
              nextCheck = undefined;
              check.entered.resolve();
              await check.release.promise;
            }
            if (args.planHandoff) return { planHandoff: { state: "current", stamp: "c".repeat(64) } };
            return { status: "planning", agent: "dev", backlogItem: { key }, planPath: plan, planCommit: null, reports: [] };
          }
          if (name === "agent_next") return { done: Boolean(args.outcome), step: "plan", receipt, entry, agentRunId: resume.agentRunId };
          if (name === "plan_submit") return { status: "in_review", planPath: plan, planCommit: args.commit.sha };
          if (name === "backlog_get") return { key };
          assert.fail(`Unexpected synthetic server operation ${name}`);
        },
        async dispatchFreshRole(roleInput, roleFiles, roleSession, binding, operations) {
          roleBindings.push(binding);
          const bridge = await roleBridge(roleInput, roleFiles, roleSession, { ...binding, project: input.binding.project }, {
            listTools: async () => ROLE_TOOLS.dev.map(name => ({ name })), callTool: operations.callTool, checkSession: operations.checkSession,
          });
          try {
            const role = client(bridge.url);
            const next = value(await role.call("agent_next", {}));
            if (roleProgress !== "opened") {
              value(await role.call("plan_submit", { key, path: plan, commit: binding.commitHandoff.commit }));
            }
            if (roleProgress === "finished") {
              value(await role.call("agent_next", { outcome: "ok", receipt: next.receipt }));
            }
            return { ...bridge.result(), event: "completed", threadId: "fixture-role" };
          } finally { await bridge.close(); }
        },
      });
      return { ...tools, receiveDispatch() {
        enteredDispatch.resolve();
        return { stop: reason => receipts.push(reason), at() {}, returned() {}, refused() {} };
      } };
    },
  });
  inspectCycle = execution.start({ generation: 7 });
  await Promise.race([started.promise, inspectCycle.done.then(result => { throw new Error(`Fixture cycle ended before start: ${JSON.stringify(result)}`); })]);
  return { ...rpc, records, calls, original, git, planLocation, roleBindings, receipts, enteredDispatch,
    holdBoardCheck() {
      nextCheck = { entered: Promise.withResolvers(), release: Promise.withResolvers() };
      checks.push(nextCheck);
      return nextCheck;
    },
    async finish() { app.finish(); return execution.classify(await inspectCycle.done).outcome; },
  };
}

async function readPlanAndCommit(f) {
  const { hash } = value(await f.call("role_file_read", { path: f.planLocation }));
  return value(await f.call("resident_commit", { key, files: [{ path: plan, hash }] }));
}

it("rejects queued and delayed HTTP work across both Git correction boundaries", deadline, async t => {
  const f = await fixture(t);
  value(await f.call("pipeline_next", {}));
  const opening = f.holdBoardCheck();
  const refused = f.call("resident_git", { operation: "head" });
  await opening.entered.promise;
  const oldGit = f.holdBody("resident_git", headArgs);
  await oldGit.arrived;
  const oldCommit = { key, files: [{ path: plan, hash: "a".repeat(64) }] };
  const queued = f.pipeline([["resident_commit", oldCommit], ["resident_dispatch", { key }]]);
  await f.enteredDispatch.promise;
  opening.release.resolve();
  const reply = await refused;
  assert.equal(reply.error.code, -32602);
  assert.match(reply.error.message, /head/i);
  assert.deepEqual((await queued).map(response => response.error?.code), [-32602, -32602]);
  assert.deepEqual(f.receipts, ["stale-request"]);
  oldGit.finish();
  assert.equal((await oldGit.response).error?.code, -32602);
  assert.equal((await f.call("backlog_get", { key })).error.code, -32602);
  assert.equal(f.git("rev-parse", "HEAD"), f.original);
  assert.equal(f.roleBindings.length, 0);
  assert.equal(f.records.filter(row => row.event === "tool-settled" && row.name === "resident_git").length, 0);
  assert.deepEqual(f.calls.map(call => call.name), ["pipeline_next", "board_get"]);

  const correction = f.holdBoardCheck();
  const corrected = f.call("resident_git", headArgs);
  await correction.entered.promise;
  const oldWrite = f.holdBody("role_file_write", { path: f.planLocation, text: "Unexpected rewrite", expectedHash: null });
  const duplicate = f.holdBody("resident_git", headArgs);
  await Promise.all([oldWrite.arrived, duplicate.arrived]);
  correction.release.resolve();
  assert.equal(value(await corrected).head, f.original);
  oldWrite.finish();
  duplicate.finish();
  assert.equal((await oldWrite.response).error?.code, -32602);
  assert.equal((await duplicate.response).error?.code, -32602);
  assert.deepEqual(f.calls.map(call => call.name), ["pipeline_next", "board_get", "board_get"]);
  assert.equal(f.git("rev-parse", "HEAD"), f.original);
  assert.equal(f.roleBindings.length, 0);
  const refusal = f.records.filter(row => row.event === "tool-refused");
  assert.deepEqual(refusal.map(row => [row.name, row.rpcCode, row.gitShapeReason]), [["resident_git", -32602, "missing-key"]]);
  assert.doesNotMatch(JSON.stringify(refusal), new RegExp(key));
  assert.equal(f.records.filter(row => row.event === "resident-git-request-blocked").length, 6);

  const committed = await readPlanAndCommit(f);
  assert.equal(committed.commit, f.git("rev-parse", "HEAD"));
  assert.equal(f.git("show", "--format=", "--name-only", "HEAD"), plan);
  assert.equal(value(await f.call("resident_dispatch", { key })).done, true);
  assert.equal(f.roleBindings.length, 1);
  assert.equal(f.calls.filter(call => call.name === "plan_submit").length, 1);
  assert.equal(await f.finish(), "success");
});

for (const phase of ["refusal", "head", "commit", "role start", "submission"]) it(`fails a completed turn with the Git plan handoff still pending after ${phase}`, deadline, async t => {
  const roleStarted = phase === "role start" || phase === "submission";
  const f = await fixture(t, { roleProgress: phase === "submission" ? "submitted" : "opened" });
  value(await f.call("pipeline_next", {}));
  assert.equal((await f.call("resident_git", { key })).error.code, -32602);
  if (phase !== "refusal") assert.equal(value(await f.call("resident_git", headArgs)).head, f.original);
  if (phase === "commit" || roleStarted) assert.equal((await readPlanAndCommit(f)).commit, f.git("rev-parse", "HEAD"));
  if (roleStarted) assert.equal(value(await f.call("resident_dispatch", { key })).done, false);
  assert.equal(await f.finish(), "error");
  assert.equal(f.calls.filter(call => call.name === "plan_submit").length, phase === "submission" ? 1 : 0);
  assert.equal(f.roleBindings.length, roleStarted ? 1 : 0);
  assert.match(f.records.find(row => row.event === "model-settled").reason, /handoff remains incomplete/i);
});

it("fails a completed turn while the malformed Git request awaits its handoff proof", deadline, async t => {
  const f = await fixture(t);
  value(await f.call("pipeline_next", {}));
  const opening = f.holdBoardCheck();
  const malformed = f.call("resident_git", { key });
  void malformed.catch(() => {});
  await opening.entered.promise;
  const completion = f.finish();
  opening.release.resolve();
  await Promise.allSettled([malformed]);
  assert.equal(await completion, "error");
  assert.equal(f.records.some(row => row.event === "tool-settled" && row.name === "resident_git"), false);
  assert.equal(f.roleBindings.length, 0);
  assert.equal(f.git("rev-parse", "HEAD"), f.original);
  assert.match(f.records.find(row => row.event === "model-settled").reason, /handoff remains incomplete/i);
});

it("keeps ordinary HEAD reads and operation errors available without commit permission", deadline, async t => {
  const f = await fixture(t, { commit: false });
  assert.equal((await f.call("resident_git", { key, operation: "show" })).error.code, -32602);
  assert.equal(value(await f.call("resident_git", headArgs)).head, f.original);
  assert.equal(await f.finish(), "success");
  assert.equal(f.roleBindings.length, 0);
  assert.equal(f.git("rev-parse", "HEAD"), f.original);
});

it("closes the cycle on an incorrect fresh correction and never runs a later valid lookup", deadline, async t => {
  const f = await fixture(t);
  value(await f.call("pipeline_next", {}));
  assert.equal((await f.call("resident_git", { key })).error.code, -32602);
  assert.equal((await f.call("resident_git", { ...headArgs, operation: "show" })).error.code, -32000);
  assert.equal((await f.call("resident_git", headArgs)).error.code, -32000);
  assert.equal(await f.finish(), "error");
  assert.equal(f.records.filter(row => row.event === "tool-refused").length, 2);
  assert.equal(f.records.some(row => row.event === "tool-settled" && row.name === "resident_git"), false);
  assert.equal(f.git("rev-parse", "HEAD"), f.original);
});

it("does not grant correction from lookalike error properties", deadline, async t => {
  const records = [], calls = [];
  let stopped = 0;
  const bridge = await createMainLoopBridge({ tools: [], async call(name) {
    calls.push(name);
    throw Object.assign(new Error("Unexpected main-loop arguments"), { gitShapeReason: "missing-operation",
      gitHandoffCorrection: { kind: "missing-field", key, message: "Pretend the malformed request was verified." } });
  } }, new AbortController().signal, row => records.push(row), () => stopped++);
  t.after(() => bridge.close());
  const rpc = client(bridge.url);
  assert.equal((await rpc.call("resident_git", { key })).error.code, -32000);
  assert.equal((await rpc.call("resident_git", headArgs)).error.code, -32000);
  assert.equal(stopped, 1);
  assert.deepEqual(calls, ["resident_git"]);
  assert.deepEqual(records, [{ event: "tool-refused", name: "resident_git", rpcCode: -32000, reason: "Unexpected main-loop arguments" }]);
});
