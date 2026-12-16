import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { roleBridge } from "./codex-thread.mjs";
import { createRoleFiles } from "./role-files.mjs";

const project = "fixture";
const key = "K-1";
const artifact = "docs/plans/K-1.md";
const plan = "# Prepared plan\n";
const planHash = createHash("sha256").update(plan).digest("hex");
const entry = { runId: "pipeline-1", entryId: "entry-1", slotId: "plan" };
const agentRunId = "agent-run-1";
const version = 7;
const receipt = { runId: agentRunId, revision: 2, stepId: "plan" };
const stamp = "a".repeat(64);
const names = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition", "agent_next", "plan_submit"];
const terminal = { done: true, entry, agentRunId };

async function rpc(url, method, params) {
  const response = await fetch(url, { method: "POST", signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (response.status !== 200) throw new Error("Fixture server response unavailable");
  return response.json();
}

const call = (url, name, args) => rpc(url, "tools/call", { name, arguments: args });
function data(response) {
  assert.equal(response.error, undefined);
  return JSON.parse(response.result.content[0].text);
}

async function fixture(t, { allow = true, commit = true, release, absoluteNote = false, parentAttempt, managedAccept = false } = {}) {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "resident-git-recovery-"));
  const target = path.join(root, artifact);
  const branch = "fixture";
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q", "--initial-branch", branch);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(path.join(root, "README.md"), "Fixture repo\n");
  git("add", "README.md");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-gpg-sign", "-qm", "Base");
  writeFileSync(target, plan);
  const base = git("rev-parse", "HEAD");
  const note = absoluteNote ? ` ${target} \n` : artifact;
  const handoff = { action: "wait", on: "handoff", node: "plan", version, key, note, ...(release && { templateRelease: release }),
    resume: { key, agent: "dev", format: "slots-v1", agentRunId, entry, ...(release && { templateRelease: release }) } };
  const binding = { agent: "dev", agentRunId, entry, version, templateReleaseId: release?.id ?? null,
    noteSha256: createHash("sha256").update(note.trim()).digest("hex") };
  const state = { next: handoff, items: [handoff], head: { action: "none" }, policy: { commit, propose: false }, active: true,
    proof: { planHandoff: { state: "current", stamp } }, loseSubmissionResponse: false, calls: [], writes: [], refusals: [], setupCalls: 0 };
  const board = { backlogItem: { key }, status: "planning", agent: "dev", planPath: null, planCommit: null, reports: [] };
  const server = createServer(async (request, response) => {
    try {
      const body = [];
      for await (const chunk of request) body.push(chunk);
      const { method, params } = JSON.parse(Buffer.concat(body));
      if (method === "tools/list") return response.end(JSON.stringify({ tools: names.map(name => ({ name, inputSchema: { type: "object",
        properties: name === "board_get" ? { key: { type: "string" }, planHandoff: { type: "object" } }
          : name === "plan_submit" ? { commit: { anyOf: [{ type: "string" }, { type: "object" }] } } : {} } })) }));
      assert.equal(method, "tools/call");
      const { name, arguments: args } = params;
      state.calls.push({ name, args });
      let value;
      if (name === "pipeline_next") value = args.key ? state.next : { head: state.head, items: state.items };
      else if (name === "board_get") {
        if (Object.hasOwn(args, "planHandoff")) {
          assert.deepEqual(args, { key, planHandoff: binding });
          value = state.proof;
        } else value = board;
      } else if (name === "plan_submit") {
        assert.deepEqual(args, { key, path: artifact, commit: { sha: git("rev-parse", "HEAD"), planHandoff: { ...binding, stamp } } });
        assert.equal(git("show", `${args.commit.sha}:${artifact}`), plan.trim());
        state.writes.push(args);
        Object.assign(board, { status: "in_review", planPath: artifact, planCommit: args.commit.sha });
        if (state.loseSubmissionResponse) { response.writeHead(503); response.end(); return; }
        value = board;
      } else if (name === "agent_next") {
        assert.deepEqual({ key: args.key, agent: args.agent, agentRunId: args.agentRunId, entry: args.entry }, { key, agent: "dev", agentRunId, entry });
        if (args.outcome) {
          assert.equal(args.outcome, "ok");
          assert.deepEqual(args.receipt, receipt);
          assert.equal(state.writes.length, 1);
        }
        value = { ...(args.outcome ? terminal : { done: false, step: "plan", receipt, entry, agentRunId }), ...(release && { templateRelease: release }) };
      } else assert.fail(`Unexpected fixture call ${name}`);
      response.end(JSON.stringify(value));
    } catch (error) {
      response.writeHead(500);
      response.end(String(error));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const serverUrl = `http://127.0.0.1:${server.address().port}`;
  const listTools = async () => (await rpc(serverUrl, "tools/list")).tools;
  const callTool = (_input, name, args) => call(serverUrl, name, args);
  const scratch = path.join(root, ".git", "scratch");
  mkdirSync(scratch);
  const fileBroker = createRoleFiles({ ":root": "deny", [root]: "read", [scratch]: "write" }, "main-loop");
  t.after(() => fileBroker.close());
  const controller = new AbortController();
  const tools = await createMainLoopTools({
    input: { binding: { root }, config: { project: { slug: project }, workspaces: [{ agent: "dev", path: "src" }] }, client: "codex" },
    files: { lock: path.join(root, ".git/harness/watch.lock.json") }, session: "fixture", branch, scratch, fileBroker, commandBroker: fileBroker,
    signal: controller.signal, lifecycle: {}, allowResidentGitShapeCorrection: allow, parentAttempt, managedAccept,
    guard: async () => {
      if (!state.active) throw new Error("Fixture ownership lost");
      return { policy: state.policy };
    },
  }, {
    listTools, callTool,
    dispatchFreshRole: async (input, files, session, role, ops) => {
      state.setupCalls++;
      assert.equal(role.agentRunId, agentRunId);
      assert.deepEqual(role.entry, entry);
      if (state.simulateDone) return terminal;
      const proxy = await roleBridge(input, files, session, { ...role, project }, { ...ops, listTools,
        checkSession: async () => ({ event: "owned", lifecycle: "active", client: "codex" }) }, fileBroker);
      const roleCall = (name, args) => call(proxy.url, name, args);
      try {
        const { tools: roleTools } = (await rpc(proxy.url, "tools/list")).result;
        assert.equal(Object.hasOwn(roleTools.find(tool => tool.name === "board_get").inputSchema.properties, "planHandoff"), false);
        assert.deepEqual(roleTools.find(tool => tool.name === "plan_submit").inputSchema.properties.commit, { type: "string" });
        assert.equal(roleTools.some(tool => tool.name === "role_file_write"), false);
        data(await roleCall("agent_next", {}));
        const unrelated = path.join(scratch, "unrelated.txt");
        assert.equal((await roleCall("role_file_write", { path: unrelated, content: "Unexpected", expectedHash: null })).error.code, -32000);
        assert.equal(existsSync(unrelated), false);
        const submit = { key, path: artifact, commit: role.commitHandoff.commit };
        if (state.beforeRoleSubmit) await state.beforeRoleSubmit();
        const spoof = { ...submit, planHandoff: { ...binding, stamp } };
        assert.equal((await roleCall("plan_submit", spoof)).error.code, -32602);
        assert.equal((await roleCall("plan_submit", { ...submit, commit: { sha: submit.commit, planHandoff: spoof.planHandoff } })).error.code, -32602);
        assert.equal((await roleCall("board_transition", { key, to: "on_hold", result: "unrelated" })).error.code, -32000);
        const response = await roleCall("plan_submit", submit);
        if (state.loseSubmissionResponse || state.beforeRoleSubmit) assert.equal(response.error.code, -32000);
        else assert.equal(data(response).planCommit, role.commitHandoff.commit);
        assert.equal((await roleCall("plan_submit", submit)).error.code, -32000);
        if (state.leaveOpen) return { ...proxy.result(), event: "paused", report: "" };
        const done = await roleCall("agent_next", { outcome: "ok", receipt });
        if (state.loseSubmissionResponse || state.beforeRoleSubmit) assert.equal(done.error.code, -32000);
        else assert.equal(data(done).done, true);
        return { ...proxy.result(), event: "done", report: "" };
      } finally { await proxy.close(); }
    },
  });
  const bridge = await createMainLoopBridge(tools, controller.signal, event => state.refusals.push(event));
  t.after(() => bridge.close());
  const invoke = (name, args) => call(bridge.url, name, args);
  const overview = async () => data(await invoke("pipeline_next", {}));
  const open = async shape => {
    await overview();
    const reply = await invoke("resident_git", shape);
    assert.equal(reply.error.code, -32602);
    assert.match(reply.error.message, /explicit operation head only/);
  };
  const head = async () => data(await invoke("resident_git", { key, operation: "head" }));
  const read = async () => data(await invoke("role_file_read", { path: target }));
  const commitPlan = async () => {
    const { hash } = await read();
    return data(await invoke("resident_commit", { key, files: [{ path: artifact, hash }] }));
  };
  return { base, state, git, invoke, open, head, overview, commitPlan, tools, target, read };
}

for (const [shape, release] of [[{ operation: "head" }, undefined], [{ key }, { id: "6bbf6619-c85f-4217-a872-3f34612a8aac", clientSurfaceHash: "fixture" }]]) {
  it(`recovers a missing ${Object.hasOwn(shape, "key") ? "operation" : "key"} and settles only after the original role finishes its submitted plan`, async t => {
    const f = await fixture(t, { release, absoluteNote: Boolean(release) });
    await f.open(shape);
    assert.equal(f.tools.hasUnsettledGitHandoff(), true);
    assert.equal((await f.head()).head, f.base);
    assert.equal(f.tools.hasUnsettledGitHandoff(), true);
    const commit = await f.commitPlan();
    assert.equal(f.tools.hasUnsettledGitHandoff(), true);
    assert.notEqual(commit.commit, f.base);
    assert.deepEqual(f.git("diff-tree", "--no-commit-id", "--name-only", "-r", commit.commit).split("\n"), [artifact]);
    assert.equal(data(await f.invoke("resident_dispatch", { key })).done, true);
    assert.equal(f.tools.hasUnsettledGitHandoff(), false);
    assert.equal(f.state.writes.length, 1);
    assert.deepEqual(f.state.calls.filter(call => call.name === "pipeline_next").map(call => call.args), [{}, { key }, { key }]);
    assert.deepEqual(f.state.calls.filter(call => call.name === "agent_next").map(call => call.args.outcome), [undefined, "ok"]);
  });
}

it("records fixed shape classifications without executing a request or publishing its field values", async t => {
  for (const [args, reason] of [
    [{}, "missing-both"],
    [{ operation: "status" }, "missing-key"],
    [{ key: "DIFFERENT" }, "missing-operation"],
    [{ key, operation: "head", PRIVATE_FIELD: "VALUE_SENTINEL" }, "extra-field"],
    [{ operation: "head", PRIVATE_FIELD: "VALUE_SENTINEL" }, "mixed"],
    [{ operation: "VALUE_SENTINEL" }, "mixed"],
  ]) {
    await t.test(reason, async t => {
      const f = await fixture(t);
      await f.overview();
      assert.equal((await f.invoke("resident_git", args)).error.code, -32000);
      assert.equal(f.state.refusals.find(event => event.event === "tool-refused").gitShapeReason, reason);
      assert.doesNotMatch(JSON.stringify(f.state.refusals), /PRIVATE_FIELD|VALUE_SENTINEL|DIFFERENT/);
      assert.deepEqual(f.state.calls, [{ name: "pipeline_next", args: {} }]);
      assert.equal(f.git("rev-parse", "HEAD"), f.base);
    });
  }
});

it("requires an unambiguous supported resident handoff and preserves ordinary Git without commit permission", async t => {
  for (const [condition, prepare] of [
    ["disabled", { allow: false }], ["commit denied", { commit: false }], ["parent attempt", { parentAttempt: {} }],
    ["managed acceptance", { managedAccept: true }], ["another actionable item", {}], ["repeated item", {}],
  ]) {
    await t.test(condition, async t => {
      const f = await fixture(t, prepare);
      if (condition === "another actionable item") f.state.items.push({ action: "dispatch", key: "K-2" });
      if (condition === "repeated item") f.state.items.push({ action: "wait", on: "gate", key });
      await f.overview();
      const reads = f.state.calls.length;
      assert.equal((await f.invoke("resident_git", { operation: "head" })).error.code, -32000);
      assert.equal(f.tools.hasUnsettledGitHandoff(), false);
      assert.equal(f.state.calls.length, reads);
    });
  }
  const f = await fixture(t, { commit: false });
  assert.equal((await f.head()).head, f.base);
  assert.deepEqual(f.state.calls, [{ name: "board_get", args: { key } }]);
});

it("keeps the malformed call fatal when the server ignores the plan handoff query", async t => {
  const f = await fixture(t);
  f.state.proof = { status: "planning", planPath: null };
  await f.overview();
  assert.equal((await f.invoke("resident_git", { operation: "head" })).error.code, -32000);
  assert.equal(f.tools.hasUnsettledGitHandoff(), false);
  assert.equal(f.state.refusals.find(event => event.event === "tool-refused").gitShapeReason, "missing-key");
  assert.equal(f.state.calls.filter(call => call.name === "board_get").length, 1);
  assert.equal(f.state.setupCalls, 0);
  assert.equal(f.git("rev-parse", "HEAD"), f.base);
});

it("fails closed when a fresh HEAD request cannot prove the same stamped handoff", async t => {
  for (const [description, proof] of [
    ["legacy reply", { status: "planning", planPath: null }], ["stale reply", { planHandoff: { state: "stale" } }],
    ["malformed stamp", { planHandoff: { state: "current", stamp: "a".repeat(63) } }],
    ["new stamp", { planHandoff: { state: "current", stamp: "b".repeat(64) } }],
  ]) {
    await t.test(description, async t => {
      const f = await fixture(t);
      await f.open({ key });
      f.state.proof = proof;
      const reply = await f.invoke("resident_git", { key, operation: "head" });
      assert.ok(reply.error);
      assert.equal(f.tools.hasUnsettledGitHandoff(), true);
      assert.deepEqual(f.state.calls.filter(call => call.name === "pipeline_next").map(call => call.args), [{}]);
      assert.equal(f.state.setupCalls, 0);
      assert.equal(f.git("rev-parse", "HEAD"), f.base);
    });
  }
});

it("requires a post-correction file read and refuses unrelated writes or a changed handoff before commit", async t => {
  for (const [description, act] of [
    ["missing file read", f => f.invoke("resident_commit", { key, files: [{ path: artifact, hash: planHash }] })],
    ["unrelated board write", f => f.invoke("board_transition", { key, to: "on_hold", result: "Unrelated" })],
    ["changed role run", async f => {
      f.state.next = { ...f.state.next, resume: { ...f.state.next.resume, agentRunId: "new-role" } };
      await f.read();
      return f.invoke("resident_commit", { key, files: [{ path: artifact, hash: planHash }] });
    }],
  ]) {
    await t.test(description, async t => {
      const f = await fixture(t);
      await f.open({ operation: "head" });
      await f.head();
      assert.equal((await act(f)).error.code, -32000);
      assert.equal(f.git("rev-parse", "HEAD"), f.base);
      assert.equal(f.state.writes.length, 0);
      assert.equal(f.tools.hasUnsettledGitHandoff(), true);
    });
  }
});

it("preserves unfinished settlement without retransmitting a lost submission response", async t => {
  for (const mode of ["simulateDone", "leaveOpen", "loseSubmissionResponse", "beforeRoleSubmit"]) {
    await t.test(mode, async t => {
      const f = await fixture(t);
      await f.open({ key });
      await f.head();
      const committed = await f.commitPlan();
      f.state[mode] = mode === "beforeRoleSubmit" ? () => { f.state.proof = { planHandoff: { state: "stale" } }; } : true;
      await f.invoke("resident_dispatch", { key });
      assert.equal(f.state.setupCalls, 1);
      assert.equal(f.tools.hasUnsettledGitHandoff(), true);
      assert.equal(f.state.writes.length, ["simulateDone", "beforeRoleSubmit"].includes(mode) ? 0 : 1);
      assert.equal(f.state.calls.filter(call => call.name === "plan_submit").length, f.state.writes.length);
      assert.equal(f.state.calls.filter(call => call.name === "agent_next" && call.args.outcome).length, 0);
      assert.equal(f.git("rev-parse", "HEAD"), committed.commit);
    });
  }
});
