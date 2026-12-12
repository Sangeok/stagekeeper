import assert from "node:assert/strict";
import { it } from "node:test";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { roleBridge } from "./codex-thread.mjs";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { createRoleCommands } from "./role-commands.mjs";
import { z } from "zod";
import { RoleGitInputError, RoleGitPathMissingError } from "./role-git.mjs";
import { createRoleFiles } from "./role-files.mjs";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { nativeCommandFailure } from "./native-command-diagnostics.mjs";

it("keeps simultaneous document audit roles on the assigned entries and receipts", async t => {
  const agent = "doc-auditor", calls = [];
  const make = async (key, roleClient) => {
    const entry = { runId: "parent-" + key, entryId: "entry-" + key, slotId: "doc-audit" };
    const receipt = { runId: "role-" + key, stepId: "audit", revision: 0 };
    const bridge = await roleBridge({ binding: {} }, {}, "active", { agent, key, project: "project", roleClient, entry }, {
      listTools: async () => ROLE_TOOLS[agent].map(name => ({ name, inputSchema: {
        type: "object", required: ["agent"], properties: { agent: {}, key: {}, entry: {}, execution: {}, agentRunId: {}, outcome: {}, receipt: {}, note: { maxLength: 500 } },
      } })),
      checkSession: async () => ({ event: "owned", lifecycle: "active", client: "codex" }),
      callTool: async (_input, _name, args) => {
        calls.push(args);
        return { entry, agentRunId: receipt.runId, step: "audit", receipt, done: !!args.outcome };
      },
    });
    t.after(() => bridge.close());
    const invoke = (method, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method, params: { name: "agent_next", arguments: args },
    }) }).then(response => response.json());
    const tools = (await invoke("tools/list")).result.tools;
    assert.deepEqual(Object.keys(tools.find(tool => tool.name === "agent_next").inputSchema.properties).sort(), ["agent", "note", "outcome", "receipt"]);
    return { entry, receipt, call: args => invoke("tools/call", args) };
  };
  const a = await make("A", "claude"), b = await make("B", "codex");
  for (const args of [{ entry: b.entry }, { key: "A" }, { execution: { kind: "standalone" } }]) assert.ok((await a.call(args)).error);
  assert.equal(calls.length, 0);
  assert.ok((await a.call({ agent })).result);
  assert.ok((await b.call({ agent })).result);
  assert.deepEqual(calls.map(c => [c.client, c.entry, c.key]), [["claude", a.entry, undefined], ["codex", b.entry, undefined]]);
  assert.ok((await a.call({ outcome: "ok", receipt: b.receipt })).error);
  assert.equal(calls.length, 2);
  assert.ok((await a.call({ outcome: "ok", receipt: a.receipt })).result);
  assert.deepEqual(calls[2].receipt, a.receipt);
  assert.equal(calls[2].agentRunId, a.receipt.runId);
  assert.ok((await a.call({ agent })).error);
  assert.equal(calls.length, 3);
});

it("treats malformed literal searches as correctable input while keeping permission and ownership refusals fatal", async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "role-search-input-")), target = path.join(root, "claim.txt"), events = [];
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(target, "checkable claim\n");
  const files = createRoleFiles({ ":root": "deny", [root]: "read" }, "doc-auditor");
  let active = true;
  const bridge = await roleBridge({ binding: {} }, {}, "s", { agent: "doc-auditor", project: "p" }, {
    listTools: async () => ROLE_TOOLS["doc-auditor"].map(name => ({ name })),
    checkSession: async () => ({ event: "owned", lifecycle: active ? "active" : "stopping", client: "codex" }),
    callTool: async () => ({ done: false, step: "audit", receipt: { runId: "r", revision: 0, stepId: "audit" } }),
    record: event => events.push(event),
  }, files);
  t.after(() => bridge.close());
  const call = (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
  await call("agent_next", {});
  for (const args of [{ path: root, text: "" }, { path: root, text: "x".repeat(201) }, { path: root, text: "claim", offset: -1 }, { path: root, query: "PRIVATE_QUERY_CANARY" }]) {
    const result = await call("role_file_search", args);
    assert.equal(result.error.code, -32602);
    assert.equal(events.at(-1).reason, "invalid-input");
    assert.doesNotMatch(result.error.message, /PRIVATE_QUERY_CANARY/);
  }
  const result = await call("role_file_search", { path: root, text: "checkable" });
  assert.equal(result.result.isError, false);
  assert.equal(JSON.parse(result.result.content[0].text).matches.length, 1);
  assert.equal((await call("role_file_search", { path: path.dirname(root), text: "claim" })).error.code, -32000);
  active = false;
  assert.equal((await call("role_file_search", { path: root, text: "" })).error.code, -32000);
  assert.equal(events.at(-1).reason, "ownership");
  assert.equal(readFileSync(target, "utf8"), "checkable claim\n");
});

it("records bounded role file failure causes without retaining paths, arguments or private errors", async t => {
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "role-diagnostic-")), events = [];
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = path.join(root, "PRIVATE_PATH_CANARY.txt"); writeFileSync(target, "PRIVATE_BODY_CANARY");
  const files = createRoleFiles({ ":root": "deny", [root]: "read" }, "plan-verifier");
  let fault = null, active = true;
  const bridge = await roleBridge({ binding: {} }, {}, "s", { agent: "plan-verifier", project: "p" }, {
    listTools: async () => ROLE_TOOLS["plan-verifier"].map(name => ({ name })),
    checkSession: async () => ({ event: "owned", lifecycle: active ? "active" : "stopping", client: "codex" }),
    callTool: async () => ({ done: false, step: "verify", receipt: { runId: "r", revision: 0, stepId: "verify" } }),
    record: event => events.push(event),
  }, { ...files, call: (name, args) => { if (fault) throw fault; return files.call(name, args); } });
  t.after(() => bridge.close());
  const call = (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: "PRIVATE_REQUEST_CANARY", method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
  await call("agent_next", {});
  assert.equal((await call("role_file_read", { path: target, maxLines: 501 })).error.code, -32602);
  assert.equal((await call("role_file_read", { path: path.join(root, "PRIVATE_MISSING_CANARY") })).error.code, -32004);
  assert.equal((await call("role_file_read", { path: path.dirname(root) })).error.code, -32000);
  assert.deepEqual(events.map(event => event.reason), ["invalid-input", "path-missing", "file-permission"]);
  for (const event of events) assert.deepEqual(Object.keys(event), ["event", "agent", "tool", "reason", "systemCode"]);
  assert.equal(events.every(event => event.event === "role-tool-failed" && event.tool === "role_file_read"), true);
  assert.equal((await call("role_file_read", { path: target })).result.isError, false);
  fault = Object.assign(new Error("PRIVATE_ERROR_CANARY hu_SECRET_TOKEN"), { code: "PRIVATE_CODE_CANARY" });
  assert.equal((await call("role_file_read", { path: target })).error.code, -32000);
  assert.equal(events.at(-1).reason, "unclassified"); assert.equal(events.at(-1).systemCode, null);
  fault.code = "EBUSY";
  await call("role_file_read", { path: target }); assert.equal(events.at(-1).systemCode, "EBUSY");
  fault = nativeCommandFailure("helper-exit", { terminal: { code: 1 }, stderr: JSON.stringify({ error: "native-helper-failed", stage: "validation-profile", hresult: -1 }), stderrBytes: 100 });
  await call("role_file_read", { path: target });
  assert.equal(events.at(-1).reason, "native-helper"); assert.equal(events.at(-1).native.helperStage, "validation-profile");
  fault.diagnostic = { helperStage: "PRIVATE_STAGE_CANARY", boundary: "PRIVATE_BOUNDARY_CANARY", stderrKind: "PRIVATE_STDERR_CANARY", stdoutBytes: -1 };
  await call("role_file_read", { path: target });
  assert.equal(events.at(-1).native.helperStage, null); assert.equal(events.at(-1).native.boundary, "unknown");
  active = false;
  await call("role_file_read", { path: target }); assert.equal(events.at(-1).reason, "ownership");
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|hu_SECRET|role-diagnostic-|[A-Z]:\\\\/);
});

it("returns correctable Git errors within the existing role ownership boundary", async t => {
  let active = true, calls = 0;
  const bridge = await roleBridge({ binding: {} }, {}, "s", { agent: "plan-verifier", project: "p" }, {
    listTools: async () => ROLE_TOOLS["plan-verifier"].map(name => ({ name })),
    checkSession: async () => ({ event: "owned", lifecycle: active ? "active" : "stopping", client: "codex" }),
    callTool: async () => ({ done: false, step: "verify", receipt: { runId: "r", revision: 0, stepId: "verify" } }),
  }, { tools: [{ name: "role_git_read" }], call: async () => { calls++; if (calls === 1) throw new RoleGitInputError(); if (calls === 2) throw new RoleGitPathMissingError(); return { output: "verified" }; }, close: async () => {} });
  t.after(() => bridge.close());
  const invoke = name => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }) }).then(response => response.json());
  await invoke("agent_next");
  assert.equal((await invoke("role_git_read")).error.code, -32602); assert.equal((await invoke("role_git_read")).error.code, -32004);
  assert.match((await invoke("role_git_read")).result.content[0].text, /verified/);
  active = false; assert.equal((await invoke("role_git_read")).error.code, -32000); assert.equal(calls, 3);
});

it("distinguishes correctable command parameters from ownership and filesystem refusals", async t => {
  let active = true;
  const receipt = { runId: "r", revision: 0, stepId: "verify" };
  const backend = await createRoleCommands({ root: "", agent: "plan-verifier", runtime: {}, fileBroker: {
    tools: [{ name: "role_file_read", inputSchema: { type: "object" } }],
    call: () => { throw new Error("private filesystem diagnostic"); }, close: () => {},
  } });
  const bridge = await roleBridge({ binding: {} }, {}, "s", { agent: "plan-verifier", project: "p" }, {
    listTools: async () => ROLE_TOOLS["plan-verifier"].map(name => ({ name })),
    checkSession: async () => ({ event: "owned", lifecycle: active ? "active" : "stopping", client: "codex" }),
    callTool: async () => ({ done: false, step: "verify", receipt }),
  }, backend);
  t.after(() => bridge.close());
  const call = (name, args) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
  const malformed = { command: "node verify.cjs", timeoutMs: 300001 };
  assert.equal((await call("role_command_exec", malformed)).error.code, -32000);
  assert.equal((await call("agent_next", {})).error, undefined);
  const corrected = await call("role_command_exec", malformed);
  assert.equal(corrected.error.code, -32602); assert.match(corrected.error.message, /100 through 300000/);
  assert.equal((await call("agent_next", {})).error, undefined);
  assert.equal((await call("role_command_exec", { ...malformed, project: "other" })).error.code, -32000);
  const denied = await call("role_file_read", {});
  assert.equal(denied.error.code, -32000); assert.doesNotMatch(denied.error.message, /private filesystem/);
  active = false;
  assert.equal((await call("role_command_exec", malformed)).error.code, -32000);
});

it("omits absent binding IDs and binds subsequent calls to the server-issued run", async t => {
  const entry = { runId: "pipeline", entryId: "entry", slotId: "verify" };
  const receipt = { runId: "agent-run", revision: 0, stepId: "start" }, calls = [];
  const schema = z.object({ agentRunId: z.string().optional(), entry: z.object({ runId: z.string(), entryId: z.string(), slotId: z.string() }) });
  const bridge = await roleBridge({ binding: {} }, {}, "session", { agent: "plan-verifier", project: "p", agentKey: "K-1", entry }, {
    listTools: async () => ROLE_TOOLS["plan-verifier"].map(name => ({ name })),
    checkSession: async () => ({ event: "owned", lifecycle: "active", client: "codex" }),
    callTool: async (_input, _name, args) => {
      schema.parse(args); calls.push(args);
      return { done: false, step: "start", receipt, entry, agentRunId: receipt.runId };
    },
  });
  t.after(() => bridge.close());
  const call = args => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "agent_next", arguments: { project: "p", agent: "plan-verifier", key: "K-1", ...args } } }) }).then(response => response.json());
  assert.equal((await call({ entry, agentRunId: null })).error, undefined);
  assert.equal(Object.hasOwn(calls[0], "agentRunId"), false);
  assert.equal((await call({ entry: null, agentRunId: null, outcome: "ok", receipt })).error, undefined);
  assert.equal(calls[1].agentRunId, receipt.runId);
  assert.deepEqual(calls[1].entry, entry);
  assert.ok((await call({ agentRunId: "another-run" })).error);
  assert.ok((await call({ entry: { ...entry, entryId: "another-entry" } })).error);
  assert.equal(calls.length, 2);
});

async function fixture(t, execute = async () => ({ text: "allowed" })) {
  const receipt = { runId: "r", revision: 0, stepId: "audit" }, calls = [];
  const bridge = await roleBridge({ binding: {} }, {}, "session", { agent: "doc-auditor", project: "p" }, {
    listTools: async () => ROLE_TOOLS["doc-auditor"].map(name => ({ name })),
    checkSession: async () => ({ event: "owned", lifecycle: "active", client: "codex" }),
    callTool: async (_input, name, args) => {
      calls.push({ name, args });
      if (name === "agent_next") return args.outcome ? { done: true } : { done: false, step: "audit", receipt };
      return execute(args);
    },
  });
  t.after(() => bridge.close());
  let id = 0;
  const call = (name, args = {}) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }) }).then(response => response.json());
  await call("agent_next");
  return { bridge, call, calls, receipt };
}

it("accepts overlapping HTTP bodies and serializes legitimate tool calls", async t => {
  let active = 0, peak = 0;
  const f = await fixture(t, async () => { peak = Math.max(peak, ++active); await delay(10); active--; return { text: "allowed" }; });
  const bodies = [];
  const responses = [1, 2, 3].map(id => new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "backlog_list", arguments: {} } });
    const req = request(f.bridge.url, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } }, response => {
      const chunks = []; response.on("data", chunk => chunks.push(chunk)); response.on("end", () => resolve(JSON.parse(Buffer.concat(chunks))));
    });
    req.on("error", reject); req.flushHeaders(); bodies.push(() => req.end(body));
  }));
  await delay(30); bodies.forEach(send => send());
  for (const response of await Promise.all(responses)) assert.equal(response.error, undefined);
  assert.equal(peak, 1);
  assert.equal(f.calls.filter(call => call.name === "backlog_list").length, 3);
});

it("rechecks a queued terminal outcome against the latest completed state", async t => {
  const f = await fixture(t);
  const replies = await Promise.all([f.call("agent_next", { outcome: "ok", receipt: f.receipt }), f.call("agent_next", { outcome: "ok", receipt: f.receipt })]);
  assert.equal(replies.filter(value => value.error).length, 1);
  assert.equal(f.calls.filter(call => call.args.outcome).length, 1);
});

it("cancels queued requests after stop and discards the in-flight result", async t => {
  let enter, finish;
  const entered = new Promise(resolve => { enter = resolve; }), blocked = new Promise(resolve => { finish = resolve; });
  const f = await fixture(t, async () => { enter(); await blocked; return { text: "late" }; });
  const first = f.call("backlog_list"); await entered;
  const second = f.call("backlog_list"); await delay(30);
  f.bridge.abort(); finish();
  for (const reply of await Promise.all([first, second])) assert.ok(reply.error);
  assert.equal(f.calls.filter(call => call.name === "backlog_list").length, 1);
});
