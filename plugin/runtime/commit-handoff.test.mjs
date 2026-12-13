import assert from "node:assert/strict";
import { it } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertCommitHandoff, assertHandoffSubmission, confirmCommitHandoff, CommitHandoffRequired } from "./commit-handoff.mjs";
import { roleBridge } from "./codex-thread.mjs";
import { ROLE_TOOLS } from "./codex-agent.mjs";

function fixture(t, artifact = "docs/plans/A.md") {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "codex-handoff-test-"));
  t.after(() => { assert.equal(path.dirname(root), realpathSync(tmpdir())); return rm(root, { recursive: true }); });
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q");
  mkdirSync(path.dirname(path.join(root, artifact)), { recursive: true });
  writeFileSync(path.join(root, artifact), "Prepared artifact\n");
  git("add", "."); git("-c", "user.name=fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "artifact");
  const commit = git("rev-parse", "HEAD"), entry = { runId: "pipeline", entryId: "entry", slotId: "plan" };
  const dispatch = { agent: "dev", key: "A", agentKey: "A", agentRunId: "existing", entry };
  const next = { action: "wait", on: "handoff", key: "A", note: artifact, resume: dispatch };
  return { root, artifact, git, commit, dispatch, next };
}

it("does not turn an existing plan commit into confirmation for a new planning request", t => {
  const f = fixture(t);
  const dispatch = { ...f.dispatch, planCommit: f.commit };
  for (const name of ["plan_submit", "report_submit"]) {
    assert.throws(() => assertHandoffSubmission(f.root, dispatch, name, { path: f.artifact, commit: f.commit }, { receipt: { runId: "existing" } }), CommitHandoffRequired);
  }
  assert.doesNotThrow(() => assertHandoffSubmission(f.root, dispatch, "board_get", {}, null));
});

it("binds a confirmed owner commit to the existing role and permits submission without commit permission", t => {
  const f = fixture(t);
  f.dispatch.commitHandoff = confirmCommitHandoff(f.root, "A", f.next, f.commit.slice(0, 8));
  assert.equal(f.dispatch.commitHandoff.commit, f.commit);
  assert.equal(f.dispatch.commitHandoff.absolutePath, path.join(f.root, f.artifact));
  assert.deepEqual(confirmCommitHandoff(f.root, "A", { ...f.next, note: path.join(f.root, f.artifact) }, f.commit), f.dispatch.commitHandoff);
  writeFileSync(path.join(f.root, "unrelated.txt"), "later\n");
  f.git("add", "."); f.git("-c", "user.name=fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "later");
  assertCommitHandoff(f.root, f.dispatch);
  assertHandoffSubmission(f.root, f.dispatch, "plan_submit", { path: f.artifact, commit: f.commit }, { receipt: { runId: "existing" } });
  for (const args of [{ path: f.artifact, commit: f.git("rev-parse", "HEAD") }, { path: "docs/plans/B.md", commit: f.commit }])
    assert.throws(() => assertHandoffSubmission(f.root, f.dispatch, "plan_submit", args, { receipt: { runId: "existing" } }));
  assert.throws(() => assertCommitHandoff(f.root, { ...f.dispatch, agentRunId: "new" }));
  assert.throws(() => assertCommitHandoff(f.root, { ...f.dispatch, entry: { ...f.dispatch.entry, entryId: "new" } }));
});

it("refuses a rewritten plan immediately before submission and preserves CRLF equivalence", t => {
  const f = fixture(t);
  f.dispatch.commitHandoff = confirmCommitHandoff(f.root, "A", f.next, f.commit);
  writeFileSync(path.join(f.root, f.artifact), "Prepared artifact\r\n");
  assertCommitHandoff(f.root, f.dispatch);
  writeFileSync(path.join(f.root, f.artifact), "Rewritten artifact\n");
  assert.throws(() => assertHandoffSubmission(f.root, f.dispatch, "plan_submit", { path: f.artifact, commit: f.commit }, { receipt: { runId: "existing" } }), /differs/);
});

it("limits confirmed report submissions to their file, tool and existing run", t => {
  const f = fixture(t, "docs/agents/dev/A.md");
  f.dispatch.commitHandoff = confirmCommitHandoff(f.root, "A", f.next, f.commit);
  const args = { path: f.artifact, commit: f.commit };
  assertHandoffSubmission(f.root, f.dispatch, "report_submit", args, { receipt: { runId: "existing" } });
  assert.throws(() => assertHandoffSubmission(f.root, f.dispatch, "report_submit", args, { receipt: { runId: "other" } }));
  assert.throws(() => assertHandoffSubmission(f.root, f.dispatch, "plan_submit", args, { receipt: { runId: "existing" } }));
  assert.throws(() => confirmCommitHandoff(f.root, "A", { ...f.next, note: "../outside.md" }, f.commit));
  assert.throws(() => confirmCommitHandoff(f.root, "A", { ...f.next, action: "dispatch" }, f.commit));
});

it("the HTTP bridge keeps an unconfirmed submission local and permits the current handoff request", async t => {
  const f = fixture(t), calls = [], receipt = { runId: "existing", revision: 1, stepId: "plan" };
  const bridge = await roleBridge({ binding: { root: f.root } }, {}, "s", { ...f.dispatch, planCommit: f.commit }, {
    listTools: async () => ROLE_TOOLS.dev.map(name => ({ name })),
    checkSession: async () => ({ event: "owned", client: "codex", lifecycle: "active" }),
    callTool: async (_input, name, args) => { calls.push({ name, args }); return { done: false, step: "plan", receipt, agentRunId: "existing", entry: f.dispatch.entry }; },
  });
  t.after(() => bridge.close());
  const call = (name, args = {}) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
  await call("agent_next");
  const refused = await call("plan_submit", { key: "A", path: f.artifact, commit: f.commit, type: "fix" });
  assert.equal(refused.error.code, -32006); assert.match(refused.error.message, /helper-confirmed commit handoff/);
  assert.deepEqual(calls.map(call => call.name), ["agent_next"]);
  assert.equal((await call("agent_next", { outcome: "handoff", receipt, note: f.artifact })).error, undefined);
  assert.equal(calls.at(-1).args.outcome, "handoff"); assert.deepEqual(calls.at(-1).args.receipt, receipt);
});

it("the HTTP bridge forwards a matching resumed submission and refuses bytes changed afterward", async t => {
  const f = fixture(t), submitted = [];
  f.dispatch.commitHandoff = confirmCommitHandoff(f.root, "A", f.next, f.commit);
  const receipt = { runId: "existing", revision: 1, stepId: "plan" };
  const bridge = await roleBridge({ binding: { root: f.root } }, {}, "s", f.dispatch, {
    listTools: async () => ROLE_TOOLS.dev.map(name => ({ name })),
    checkSession: async () => ({ event: "owned", client: "codex", lifecycle: "active" }),
    callTool: async (_input, name, args) => {
      if (name === "agent_next") return { done: false, step: "plan", receipt, agentRunId: "existing", entry: f.dispatch.entry };
      submitted.push(args); return { recorded: true };
    },
  });
  t.after(() => bridge.close());
  const call = (name, args = {}) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
  assert.equal((await call("agent_next")).error, undefined);
  const args = { path: f.artifact, commit: f.commit, key: "A", type: "fix" };
  assert.equal((await call("plan_submit", args)).error, undefined);
  assert.equal(submitted.length, 1);
  writeFileSync(path.join(f.root, f.artifact), "Changed after owner commit\n");
  assert.ok((await call("plan_submit", args)).error);
  assert.equal(submitted.length, 1);
});

async function qaHandoff(t, step = "report") {
  const f = fixture(t, "docs/agents/qa-verifier/A.md");
  const entry = { ...f.dispatch.entry, slotId: "qa" };
  const resume = { ...f.dispatch, agent: "qa-verifier", entry };
  const dispatch = { ...resume, project: "owner-repo", commitHandoff: confirmCommitHandoff(f.root, "A", { ...f.next, resume }, f.commit) };
  const receipt = { runId: resume.agentRunId, revision: 3, stepId: step };
  const submitted = [], diagnostics = [];
  const bridge = await roleBridge({ binding: { root: f.root } }, {}, "s", dispatch, {
    listTools: async () => ROLE_TOOLS["qa-verifier"].map(name => ({ name })),
    record: event => diagnostics.push(event),
    checkSession: async () => ({ event: "owned", client: "codex", lifecycle: "active" }),
    callTool: async (_input, name, args) => {
      if (name === "agent_next") return { done: false, step, receipt, agentRunId: receipt.runId, entry };
      submitted.push(args);
      return { recorded: true };
    },
  });
  t.after(() => bridge.close());
  const request = (method, params) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then(r => r.json());
  const qa = { verdict: "pass", targetCommit: "b".repeat(40), baseUrl: "http://localhost", scenarios: [
    { id: "A", expected: "visible", actual: "visible", evidence: ["checked"], status: "pass" },
  ] };
  const submit = args => request("tools/call", { name: "report_submit", arguments: args });
  const read = () => request("tools/call", { name: "agent_next", arguments: { agent: resume.agent } });
  const expected = { actor: resume.agent, key: "A", path: f.artifact, commit: f.commit, runId: receipt.runId, qa };
  return { ...f, expected, submitted, diagnostics, request, read, submit, qa };
}

it("binds a QA verdict to the exact report handoff without substituting its implementation target", async t => {
  const f = await qaHandoff(t);
  const tools = (await f.request("tools/list")).result.tools;
  const schema = tools.find(tool => tool.name === "report_submit").inputSchema;
  assert.deepEqual(schema?.required, ["qa"]);
  assert.deepEqual(Object.keys(schema.properties), ["qa"]);
  assert.equal(schema.additionalProperties, false);
  assert.ok((await f.submit({ qa: f.qa })).error);
  assert.equal((await f.read()).error, undefined);
  assert.equal((await f.submit({ qa: f.qa })).error, undefined);
  assert.deepEqual(f.submitted, [f.expected]);
});

it("preserves explicit matching QA fields and refuses altered identities, stale files and missing evidence locally", async t => {
  const f = await qaHandoff(t);
  await f.read();
  for (const [field, value, reason] of [
    ["commit", f.qa.targetCommit, "handoff-commit"], ["commit", f.commit.slice(0, 8), "handoff-commit"],
    ["path", path.join(f.root, f.artifact), "handoff-path"], ["key", "B", "binding"], ["actor", "dev", "binding"],
    ["runId", "pipeline", "binding"], ["project", "another", "binding"], ["qa", null, "input-schema"],
    ["modelProof", {}, "input-schema"],
  ]) {
    const result = await f.submit({ ...f.expected, [field]: value });
    assert.ok(result.error);
    assert.equal(f.diagnostics.at(-1).reason, reason);
    assert.equal(f.diagnostics.at(-1).stage, ["commit", "path"].includes(field) ? "handoff" : "arguments");
  }
  assert.ok((await f.submit({})).error);
  assert.deepEqual(f.submitted, []);
  assert.equal((await f.submit(f.expected)).error, undefined);
  assert.deepEqual(f.submitted, [f.expected]);
  writeFileSync(path.join(f.root, f.artifact), "edited");
  assert.ok((await f.submit({ qa: f.qa })).error);
  assert.equal(f.diagnostics.at(-1).reason, "handoff-content");
  assert.equal(f.diagnostics.at(-1).stage, "handoff");
  assert.equal(f.submitted.length, 1);
  for (const sensitive of [f.commit, f.root, f.qa.targetCommit]) assert.equal(JSON.stringify(f.diagnostics).includes(sensitive), false);
});

it("refuses a QA report handoff when the current receipt is for verification", async t => {
  const f = await qaHandoff(t, "verify");
  assert.ok((await f.read()).error);
  assert.ok((await f.submit({ qa: f.qa })).error);
  assert.deepEqual(f.submitted, []);
});

it("keeps ordinary and managed QA on the existing agent_next schema and managed authorization over HTTP", async t => {
  const f = fixture(t, "docs/agents/qa-verifier/A.md");
  const agent = "qa-verifier", entry = { ...f.dispatch.entry, slotId: "qa" }, client = "codex";
  const role = { ...f.dispatch, agent, entry, project: "owner-repo" };
  const commitHandoff = confirmCommitHandoff(f.root, "A", { ...f.next, resume: role }, f.commit);
  const installation = { releaseId: "fixture" };
  const properties = { agent: { type: "string" }, installation: { type: "object" }, note: { type: "string", maxLength: 500 } };
  for (const [label, handoff, managed] of [["ordinary QA", null, false], ["ordinary handoff", commitHandoff, false], ["managed handoff", commitHandoff, true]]) {
    const proof = { callId: "proof" }, events = [], authorized = [], calls = [];
    const input = { client, binding: { root: f.root }, ...(managed && { modelWrites: () => {} }) };
    const step = handoff ? "report" : "verify", receipt = { runId: role.agentRunId, stepId: step, revision: 1 };
    const bridge = await roleBridge(input, {}, "s", { ...role, commitHandoff: handoff }, {
      qaReportRecovery: managed,
      listTools: async () => ROLE_TOOLS[agent].map(name => ({ name, inputSchema: { type: "object", properties } })),
      checkSession: async () => ({ event: "owned", lifecycle: "active", client }),
      record: event => events.push(event),
      ...(managed && { authorizeTool: async (name, args) => { authorized.push({ name, args }); return proof; } }),
      callTool: async (current, name, args) => {
        calls.push({ proof: current.modelProof, name, args });
        return { done: false, step, receipt, agentRunId: role.agentRunId, entry };
      },
    });
    t.after(() => bridge.close());
    const request = (method, params) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(5000) }).then(response => response.json());
    const tools = (await request("tools/list")).result.tools;
    assert.deepEqual(tools.find(tool => tool.name === "agent_next").inputSchema.properties, properties, label);
    const legacy = { agent, installation };
    assert.equal((await request("tools/call", { name: "agent_next", arguments: legacy })).error, undefined, label);
    assert.deepEqual(calls, [{ proof: managed ? proof : undefined, name: "agent_next", args: { ...legacy, client, entry, agentRunId: role.agentRunId, key: role.agentKey } }], label);
    assert.deepEqual(authorized, managed ? [{ name: "agent_next", args: legacy }] : [], label);
    assert.deepEqual(events, [], label);
  }
});
