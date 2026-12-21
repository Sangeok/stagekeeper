import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { boundArguments, roleBridge } from "./codex-thread.mjs";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { McpDomainError, McpInputError } from "./mcp-client.mjs";
import { commitResidentArtifacts, residentGit } from "./resident-commit.mjs";
import { verifierTarget } from "./verifier-dispatch.mjs";
import { createQaHandoffRecovery } from "./qa-handoff-recovery.mjs";

const key = "K-1", agent = "qa-verifier", branch = "fixture", project = "fixture";
const reportPath = `docs/agents/${agent}/${key}.md`, planPath = `docs/plans/${key}.md`;
const runtime = { client: "codex", protocol: "harness-runtime-v1" };
const templateProtocol = "template-release-v1";
const templateRelease = { id: "release", schemaVersion: 1, protocol: templateProtocol, language: "en", clientSurfaceHash: "a".repeat(64) };
const installation = { releaseId: templateRelease.id, language: templateRelease.language, protocol: templateProtocol, clientSurfaceHash: templateRelease.clientSurfaceHash };
const entry = { runId: "pipeline", entryId: "entry", slotId: "qa" };
const agentRunId = "qa-run";
const scope = { client: "codex", agent, key, entry, agentRunId };
const legacy = { ...scope, project, installation };

function fixture(t, { remaining = 180000, verdict = "pass" } = {}) {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "qa-handoff-recovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = args => residentGit(root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args]);
  const write = (name, content) => {
    const target = path.join(root, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  const commit = () => { git(["add", "."]); git(["commit", "-qm", "fixture"]); return git(["rev-parse", "HEAD"]); };
  git(["init", "-q", "-b", branch]);
  write(planPath, "Approved plan\n");
  const planCommit = commit();
  write("app.txt", "Implemented feature\n");
  const targetCommit = commit();
  const content = "Prepared scenario and existing QA evidence\n";
  write(reportPath, content);
  const step = { pass: "report", fail: "failed-report", blocked: "blocked-report" }[verdict];
  const protocol = { runtime, templateRelease, templateProtocol };
  const binding = { agent, key, agentKey: key, entry, templateRelease, planPath, planCommit,
    qaBriefing: { targetCommit, testBuildIdentity: "Observed implementation build in initial QA" } };
  const pending = { action: "wait", on: "handoff", key, node: "qa", version: 1, note: reportPath, ...protocol,
    resume: { agent, key, format: "slots-v1", entry, agentRunId, templateRelease, templateProtocol } };
  const board = { id: "board", projectId: "project", status: "done", agent: "dev", backlogItem: { key }, planPath, planCommit,
    reports: [{ actor: "dev", path: `docs/agents/dev/${key}.md`, agentRunId: "dev-run", commit: targetCommit }] };
  const receipt = { done: false, agentRunId, entry, step, receipt: { runId: agentRunId, revision: 4, stepId: step }, ...protocol };
  const terminal = { done: true, agentRunId, entry, ...protocol };
  const committed = commitResidentArtifacts({ root, branch, key, next: pending, board, workspaces: [],
    files: [{ path: reportPath, hash: createHash("sha256").update(content).digest("hex") }] });
  const evidence = structuredClone({ binding, pending, board, receipt, committed });
  const qa = { verdict, targetCommit, baseUrl: verdict === "blocked" ? null : " http://localhost/ ",
    scenarios: [{ id: " check ", status: verdict, expected: " expected ", actual: " actual ", evidence: [" observed "] }] };
  const state = { remaining, time: 0, open: true, grant: true, paused: false, drafts: [], closures: [], events: [], calls: [], turns: 0, setups: 0, defers: [],
    status: () => state.open ? state.drafts.length ? "submitted" : "unsubmitted" : "closed", next: pending, board, receipt };
  const input = { client: "codex", installation, binding: { root, project, server: "http://127.0.0.1" }, config: { project: { slug: project }, workspaces: [] } };
  const files = { lock: path.join(root, ".git", "lock") };
  const save = args => {
    const { qa: submittedQa } = args;
    const row = { id: "saved", boardItemId: board.id, actor: args.actor, path: args.path, commit: args.commit, agentRunId: args.runId, isAcceptance: false,
      qa: { ...submittedQa, baseUrl: submittedQa.baseUrl === null ? null : "http://localhost", scenarios: [{ id: "check", status: verdict, expected: "expected", actual: "actual", evidence: ["observed"] }] } };
    state.drafts.push(row);
    state.next = { action: "dispatch", key, agent, format: "slots-v1", entry, ...protocol };
    return row;
  };
  const generation = () => {
    const controller = new AbortController();
    const io = { input, files, session: "resident", branch, signal: controller.signal, now: () => state.time, remaining: () => state.remaining,
      defer: ({ reconcile = false } = {}) => {
        if (controller.signal.aborted && (!reconcile || !state.timedOut)) return false;
        state.defers.push(reconcile);
        controller.abort(new Error("Generation ended"));
        return true;
      },
      record: event => state.events.push(event), verifierTarget,
      guard: async options => {
        controller.signal.throwIfAborted();
        if (state.paused) throw new Error("Paused");
        await state.guard?.(options);
        return { event: state.grant ? "owned" : "other", client: "codex", lifecycle: "active", mode: "resident", policy: { commit: state.grant } };
      },
      callTool: async (_input, name, args, signal) => {
        signal.throwIfAborted();
        state.calls.push({ name, args: structuredClone(args) });
        if (name === "pipeline_next") return state.next;
        if (name === "board_get" && args.qaSubmission) {
          assert.deepEqual(args, { key, qaSubmission: { agentRunId, entry } });
          return state.statusResponse ?? { qaSubmission: { state: state.status() } };
        }
        if (name === "board_get") return { ...state.board, reports: [...state.board.reports, ...state.drafts] };
        if (name === "report_submit") {
          if (state.reportLost === "before") throw new Error("Report response lost");
          const row = save(args);
          state.afterReport?.();
          if (state.reportLost === "after") throw new Error("Report response lost");
          return row;
        }
        if (name === "agent_next" && args.outcome === undefined) {
          assert.equal(state.open, true);
          assert.equal(args.agentRunId, agentRunId);
          return state.readAgent ? state.readAgent() : state.receipt;
        }
        if (name === "agent_next" && args.outcome === "ok") {
          assert.equal(state.open, true);
          assert.deepEqual(args.receipt, receipt.receipt);
          state.closures.push(args);
          if (state.closeLost === "before") throw new Error("Close response lost");
          state.open = false;
          state.afterClose?.();
          if (state.closeLost === "after") throw new Error("Close response lost");
          return terminal;
        }
        throw new Error("Unexpected call");
      },
      dispatchFreshRole: async (target, _files, _session, report, operations) => {
        state.setups++;
        assert.deepEqual(report.qaBriefing, binding.qaBriefing);
        assert.equal(report.commitHandoff.commit, committed.commit);
        assert.equal(report.commitHandoff.path, reportPath);
        assert.equal(report.agentRunId, agentRunId);
        const role = { ...report, project };
        const stop = new AbortController();
        let stepResponse, bridge;
        const call = async (name, args) => {
          const value = await operations.callTool(target, name, boundArguments(name, args, role, stepResponse), stop.signal);
          if (name === "agent_next") stepResponse = value;
          return value;
        };
        const read = () => call("agent_next", {});
        const submit = (payload = qa) => call("report_submit", { qa: payload });
        const close = () => call("agent_next", { outcome: "ok", receipt: receipt.receipt });
        try {
          await state.setup?.(io, controller);
          await operations.beforeQaReportTurn();
          state.turns++;
          if (state.http) {
            bridge = await roleBridge(target, _files, _session, role, {
              ...operations, listTools: async () => ROLE_TOOLS[agent].map(name => ({ name, inputSchema: { type: "object",
                properties: name === "agent_next" ? { agent: { type: "string" }, installation: { type: "object" }, note: { type: "string", maxLength: 500 } } : {} } })),
            });
            const request = (method, params) => fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(5000) })
              .then(response => { assert.equal(response.status, 200); return response.json(); });
            await state.http(request, bridge, io);
            return bridge.result();
          }
          if (state.perform) await state.perform({ read, submit, close, io, controller });
          else { await read(); await submit(); await close(); }
          return { event: "done", threadId: "report-thread", done: stepResponse?.done === true, receipt: stepResponse, report: "recorded prepared report" };
        } finally {
          await bridge?.close();
          if (!state.unsettled) operations.qaReportSettled();
        }
      },
    };
    return { io, controller };
  };
  return { state, generation, evidence, protocol, committed, git, write, qa, recovery: createQaHandoffRecovery() };
}

const toolCount = (f, name) => f.state.calls.filter(call => call.name === name).length;
const writes = f => f.state.calls.filter(({ name, args }) => name === "report_submit" || args.outcome !== undefined);
const begin = f => f.recovery.begin(f.evidence, f.generation().io);

const requestTool = (request, name, args) => request("tools/call", { name, arguments: args });

it("shows only the read and closure inputs to the bound QA recovery role over HTTP", async t => {
  const f = fixture(t);
  let tool;
  f.state.http = async request => { tool = (await request("tools/list")).result.tools.find(tool => tool.name === "agent_next"); };
  await assert.rejects(begin(f), /submission-unconfirmed/);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["outcome", "receipt", "note"]);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.properties.outcome.enum, ["ok"]);
  assert.equal(tool.inputSchema.properties.note.maxLength, 500);
  assert.deepEqual(tool.inputSchema.properties.receipt.required, ["runId", "revision", "stepId"]);
  assert.deepEqual(tool.inputSchema.dependentRequired, { outcome: ["receipt"], receipt: ["outcome"], note: ["outcome", "receipt"] });
  assert.match(tool.description, /\{\}/);
  assert.match(tool.description, /After report_submit succeeds/);
});

it("forwards an explicit current installation as the same bound QA read as an empty object over HTTP", async t => {
  const f = fixture(t);
  const replies = [], forwarded = [];
  f.state.http = async request => {
    for (const args of [{}, legacy, { entry: null, agentRunId: null }]) {
      const before = f.state.calls.length;
      replies.push(await requestTool(request, "agent_next", args));
      forwarded.push(f.state.calls.slice(before));
    }
  };
  await assert.rejects(begin(f), /submission-unconfirmed/);
  for (const reply of replies) assert.equal(reply.error, undefined);
  assert.deepEqual(forwarded, replies.map(() => [{ name: "agent_next", args: scope }]));
});

const nextEvents = f => f.state.events.filter(event => event.event === "qa-agent-next");
const nextEvent = (operation, stage, reason, transportAttempted = false) => ({ event: "qa-agent-next", operation, stage, reason, transportAttempted });

it("refuses conflicting scope, untrusted installation and mixed read arguments locally over HTTP", async t => {
  const f = fixture(t);
  const foreign = "synthetic-private-value";
  const cases = [
    [{ project: foreign }, -32000, "binding"], [{ key: foreign }, -32000, "binding"], [{ key: null }, -32000, "binding"],
    [{ agent: "dev" }, -32000, "binding"], [{ client: "claude" }, -32000, "binding"],
    [{ agentRunId: foreign }, -32000, "binding"], [{ agentRunId: "" }, -32000, "binding"],
    [{ entry: { ...entry, entryId: foreign } }, -32000, "binding"], [{ entry: false }, -32000, "binding"],
    [{ installation: { ...installation, releaseId: foreign } }, -32000, "installation"], [{ installation: null }, -32000, "installation"],
    [{ receipt: f.state.receipt.receipt }, -32602, "input"], [{ stepId: "report" }, -32602, "input"], [{ note: foreign }, -32602, "input"],
    [{ stepId: null }, -32602, "input"], [{ note: null }, -32602, "input"], [{ receipt: null }, -32602, "input"],
    [{ execution: null }, -32602, "input"], [{ modelProof: foreign }, -32602, "input"], [{ dispatchRef: foreign }, -32602, "input"],
    [{ authority: foreign }, -32602, "input"], [{ unknown: foreign }, -32602, "input"], [null, -32602, "input"], [[], -32602, "input"],
  ];
  const results = [];
  let forwarded;
  f.state.http = async (request, _bridge, io) => {
    const before = f.state.calls.length;
    for (const [args] of cases) results.push(await requestTool(request, "agent_next", args));
    delete io.input.installation;
    results.push(await requestTool(request, "agent_next", { installation }));
    forwarded = f.state.calls.slice(before);
  };
  await assert.rejects(begin(f), /submission-unconfirmed/);
  assert.deepEqual(results.map(result => result.error?.code), [...cases.map(([, code]) => code), -32000]);
  assert.deepEqual(nextEvents(f), [...cases.map(([, , reason]) => nextEvent("read", "arguments", reason)), nextEvent("read", "arguments", "installation")]);
  assert.deepEqual(forwarded, []);
  assert.equal(f.state.events.filter(event => event.event === "role-tool-failed").length, results.length);
  assert.equal(JSON.stringify(f.state.events).includes(foreign), false);
});

it("allows one exact closure only after successful report submission over HTTP", async t => {
  const f = fixture(t);
  const { receipt } = f.state.receipt;
  const finish = { outcome: "ok", receipt };
  const cases = [
    [{ ...finish, outcome: "handoff" }, "input"], [{ ...finish, outcome: "blocked" }, "input"], [{ ...finish, outcome: null }, "input"],
    [{ outcome: "ok" }, "receipt"], [{ ...finish, receipt: { ...receipt, revision: receipt.revision + 1 } }, "receipt"],
    [{ ...finish, stepId: "verify" }, "receipt"], [{ ...finish, stepId: null }, "receipt"],
    [{ ...finish, note: 0 }, "input"], [{ ...finish, note: "x".repeat(501) }, "input"],
  ];
  const replies = [], missed = [];
  f.state.http = async request => {
    replies.push(await requestTool(request, "agent_next", finish));
    replies.push(await requestTool(request, "agent_next", {}));
    const before = f.state.calls.length;
    for (const [args] of cases) missed.push(await requestTool(request, "agent_next", args));
    replies.push(await requestTool(request, "agent_next", finish));
    const callsBeforeReport = f.state.calls.length - before;
    replies.push(await requestTool(request, "report_submit", { qa: f.qa }));
    replies.push(await requestTool(request, "agent_next", { ...legacy, ...finish, note: "recorded", stepId: receipt.stepId }));
    replies.push(await requestTool(request, "agent_next", {}));
    assert.equal(callsBeforeReport, 0);
  };
  await begin(f);
  assert.deepEqual(replies.map(reply => reply.error?.code), [-32602, undefined, -32000, undefined, undefined, -32000]);
  assert.deepEqual(missed.map(reply => reply.error?.code), cases.map(() => -32602));
  assert.deepEqual(writes(f).map(call => call.name), ["report_submit", "agent_next"]);
  assert.deepEqual(f.state.closures, [{ ...scope, ...finish, stepId: receipt.stepId, note: "recorded" }]);
  assert.deepEqual(nextEvents(f), [nextEvent("close", "arguments", "receipt"), nextEvent("read", "complete", "ok", true),
    ...cases.map(([, reason]) => nextEvent("close", "arguments", reason)), nextEvent("close", "guard", "input"),
    nextEvent("close", "complete", "ok", true), nextEvent("read", "access", "closed")]);
});

it("does not count the internal receipt check as an attempted QA closure over HTTP", async t => {
  const f = fixture(t);
  const { receipt } = f.state.receipt;
  let response, calls;
  f.state.http = async request => {
    await requestTool(request, "agent_next", {});
    await requestTool(request, "report_submit", { qa: f.qa });
    f.state.readAgent = () => ({ ...f.state.receipt, receipt: { ...receipt, revision: receipt.revision + 1 } });
    const before = f.state.calls.length;
    response = await requestTool(request, "agent_next", { outcome: "ok", receipt });
    calls = f.state.calls.slice(before).filter(call => call.name === "agent_next");
  };
  await assert.rejects(begin(f), /evidence-unconfirmed/);
  assert.equal(response.error.code, -32000);
  assert.deepEqual(calls, [{ name: "agent_next", args: scope }]);
  assert.deepEqual(f.state.closures, []);
  assert.deepEqual(nextEvents(f), [nextEvent("read", "complete", "ok", true), nextEvent("close", "guard", "receipt")]);
});

it("identifies ownership, MCP invocation and response failures without exposing details over HTTP", async t => {
  const privateDetail = "synthetic-private-message";
  for (const [label, fault, reply, stage, reason, attempted] of [
    ["access", f => { f.state.grant = false; }, -32000, "access", "ownership", false],
    ["guard", f => { f.state.guard = ({ remote }) => { if (remote) throw new Error(privateDetail); }; }, -32000, "guard", "ownership", false],
    ["network", f => { f.state.readAgent = () => { throw new Error(privateDetail); }; }, -32000, "transport", "transport", true],
    ["domain", f => { f.state.readAgent = () => { throw new McpDomainError({ error: privateDetail }); }; }, "domain", "transport", "domain", true],
    ["arguments", f => { f.state.readAgent = () => { throw new McpInputError(); }; }, -32602, "transport", "input", true],
    ["protocol", f => { f.state.readAgent = () => { throw new Error("MCP agent_next failed (protocol-error); stop"); }; }, -32000, "response", "protocol", true],
    ["runtime", f => { f.state.readAgent = () => ({ ...f.state.receipt, runtime: { client: privateDetail } }); }, -32000, "response", "protocol", true],
    ["receipt", f => { f.state.readAgent = () => ({ ...f.state.receipt, receipt: { ...f.state.receipt.receipt, revision: 8 } }); }, -32000, "response", "receipt", true],
    ["post-response ownership", f => { f.state.readAgent = () => { f.state.grant = false; return f.state.receipt; }; }, -32000, "response", "ownership", true],
    ["domain recheck ownership", f => { f.state.readAgent = () => { f.state.grant = false; throw new McpDomainError({ error: privateDetail }); }; }, -32000, "response", "ownership", true],
  ]) {
    await t.test(label, async t => {
      const f = fixture(t);
      let result, forwarded;
      f.state.http = async request => {
        const before = f.state.calls.length;
        fault(f);
        result = await requestTool(request, "agent_next", {});
        forwarded = f.state.calls.slice(before);
        f.state.guard = f.state.readAgent = undefined;
        f.state.grant = true;
      };
      await assert.rejects(begin(f), /evidence-unconfirmed|submission-unconfirmed/);
      assert.equal(result.result?.isError ? "domain" : result.error?.code, reply);
      assert.deepEqual(forwarded, attempted ? [{ name: "agent_next", args: scope }] : []);
      assert.deepEqual(nextEvents(f), [nextEvent("read", stage, reason, attempted)]);
      assert.equal(f.state.events.filter(event => event.event === "role-tool-failed").length, 1);
      assert.equal(JSON.stringify(f.state.events).includes(privateDetail), false);
    });
  }
});

it("preserves a successful read and local refusal if diagnostic recording rejects over HTTP", async t => {
  const f = fixture(t);
  const { io } = f.generation();
  io.record = event => {
    f.state.events.push(event);
    if (event.event !== "qa-handoff-recovery") return Promise.reject(new Error("Synthetic recorder unavailable"));
  };
  const replies = [];
  f.state.http = async request => {
    replies.push(await requestTool(request, "agent_next", { execution: null }));
    replies.push(await requestTool(request, "agent_next", {}));
  };
  await assert.rejects(f.recovery.begin(f.evidence, io), /submission-unconfirmed/);
  assert.equal(replies[0].error?.code, -32602);
  assert.deepEqual(JSON.parse(replies[1].result.content[0].text), f.state.receipt);
  assert.deepEqual(nextEvents(f), [nextEvent("read", "arguments", "input"), nextEvent("read", "complete", "ok", true)]);
});

for (const remaining of [107000, 149000, 150000, 151000]) {
  it(`starts the report once with at least 150 seconds remaining (${remaining / 1000}s)`, async t => {
    const f = fixture(t, { remaining });
    if (remaining < 150000) {
      await assert.rejects(begin(f), /deferred/);
      assert.equal(f.state.setups, 0);
      assert.equal(f.recovery.pending(), true);
      assert.equal(writes(f).length, 0);
      assert.equal(toolCount(f, "pipeline_next"), 0);
      f.state.remaining = 180000;
      await f.recovery.resume(f.generation().io);
    } else {
      assert.deepEqual(await begin(f), { event: "done", threadId: "report-thread", done: true, receipt: null, report: "recorded prepared report" });
    }
    assert.equal(f.recovery.pending(), false);
    assert.equal(f.state.turns, 1);
    assert.deepEqual(f.state.defers, remaining < 150000 ? [false] : []);
    assert.deepEqual(writes(f).map(call => call.name), ["report_submit", "agent_next"]);
    assert.equal(f.state.open, false);
  });
}

it("takes a single generation defer if setup crosses the budget floor before turn/start", async t => {
  const f = fixture(t, { remaining: 150000 });
  f.state.setup = () => { f.state.remaining = 149999; };
  await assert.rejects(begin(f), /deferred/);
  assert.equal(f.state.setups, 1);
  assert.equal(f.state.turns, 0);
  assert.equal(f.recovery.pending(), true);
  f.state.remaining = 151000;
  await assert.rejects(f.recovery.resume(f.generation().io), /budget-insufficient/);
  assert.deepEqual(f.state.defers, [false]);
  assert.equal(f.state.turns, 0);
  assert.equal(f.recovery.pending(), false);
  assert.equal(writes(f).length, 0);
});

for (const elapsed of [149999, 150000, 150001, 299999]) {
  it(`requires 150 seconds left in the original observation window for a deferred report turn (${elapsed} ms elapsed)`, async t => {
    const f = fixture(t, { remaining: 107000 });
    await assert.rejects(begin(f), /deferred/);
    f.state.time = elapsed;
    f.state.remaining = 180000;
    const hasTime = elapsed <= 150000;
    if (hasTime) await f.recovery.resume(f.generation().io);
    else await assert.rejects(f.recovery.resume(f.generation().io), /budget-insufficient/);
    assert.equal(f.state.setups, Number(hasTime));
    assert.equal(f.state.turns, Number(hasTime));
    assert.deepEqual(writes(f).map(call => call.name), hasTime ? ["report_submit", "agent_next"] : []);
    assert.equal(f.recovery.pending(), false);
    assert.deepEqual(f.state.defers, [false]);
  });
}

it("stops a deferred turn if setup leaves 149.999 seconds in the original observation window", async t => {
  const f = fixture(t, { remaining: 149000 });
  await assert.rejects(begin(f), /deferred/);
  f.state.remaining = 180000;
  f.state.time = 149999;
  f.state.setup = () => { f.state.time += 2; };
  await assert.rejects(f.recovery.resume(f.generation().io), /budget-insufficient/);
  assert.equal(f.state.setups, 1);
  assert.equal(f.state.turns, 0);
  assert.equal(f.recovery.pending(), false);
  assert.equal(writes(f).length, 0);
});

it("does not defer if the original observation window and parent budgets both run low during setup", async t => {
  const f = fixture(t, { remaining: 150000 });
  f.state.setup = () => { f.state.time = 150001; f.state.remaining = 149999; };
  await assert.rejects(begin(f), /budget-insufficient/);
  assert.equal(f.state.setups, 1);
  assert.equal(f.state.turns, 0);
  assert.equal(f.recovery.pending(), false);
  assert.deepEqual(f.state.defers, []);
  assert.equal(writes(f).length, 0);
});

it("does not defer a report after the observation clock moves backwards during setup", async t => {
  const f = fixture(t, { remaining: 150000 });
  const { io } = f.generation();
  const guard = io.guard;
  io.guard = async (...args) => {
    if (f.state.setups === 0) f.state.time = 100;
    return guard(...args);
  };
  f.state.setup = () => { f.state.time = 99; f.state.remaining = 149999; };
  await assert.rejects(f.recovery.begin(f.evidence, io), /expired/);
  assert.equal(f.state.setups, 1);
  assert.equal(f.state.turns, 0);
  assert.equal(f.recovery.pending(), false);
  assert.deepEqual(f.state.defers, []);
  assert.equal(writes(f).length, 0);
});

it("expires a deferred handoff at exactly five minutes from the first handoff without setup", async t => {
  const f = fixture(t, { remaining: 149000 });
  await assert.rejects(begin(f), /deferred/);
  f.state.remaining = 180000;
  f.state.time = 300000;
  await assert.rejects(f.recovery.resume(f.generation().io), /expired/);
  assert.equal(f.state.setups, 0);
  assert.equal(f.state.turns, 0);
  assert.equal(f.recovery.pending(), false);
  assert.equal(writes(f).length, 0);
});

for (const [name, change] of Object.entries({
  conflict: f => { f.state.status = () => "conflict"; },
  stale: f => { f.state.status = () => "stale"; },
  unsupported: f => { f.state.statusResponse = f.state.board; },
  unknown: f => { f.state.statusResponse = { qaSubmission: { state: "unknown" } }; },
  closed: f => { f.state.open = false; },
  "submitted without a local attempt": f => { f.state.status = () => "submitted"; },
})) {
  it(`checks ${name} without pipeline_next or starting a model`, async t => {
    const f = fixture(t);
    change(f);
    if (name === "closed") assert.equal((await begin(f)).done, true);
    else await assert.rejects(begin(f));
    assert.equal(toolCount(f, "pipeline_next"), 0);
    assert.equal(f.state.turns, 0);
    assert.equal(writes(f).length, 0);
  });
}

for (const [name, change] of Object.entries({
  branch: f => f.git(["checkout", "-qb", "alternate"]),
  report: f => f.write(reportPath, "Changed evidence\n"),
  worktree: f => f.write("unrelated.txt", "Uncommitted owner work\n"),
  HEAD: f => f.git(["commit", "--allow-empty", "-qm", "other commit"]),
  owner: f => { f.state.grant = false; },
  pause: f => { f.state.paused = true; },
  stop: f => f.recovery.cancel(),
  entry: f => { f.state.next = { ...f.state.next, resume: { ...f.state.next.resume, entry: { ...entry, entryId: "changed" } } }; },
  target: f => { f.state.board = { ...f.state.board, reports: [{ ...f.state.board.reports[0], commit: f.evidence.binding.planCommit }] }; },
  receipt: f => { f.state.receipt = { ...f.state.receipt, receipt: { ...f.state.receipt.receipt, revision: 9 } }; },
  "other item": f => { f.state.board = { ...f.state.board, backlogItem: { key: "K-2" } }; },
  "other session": (_f, io) => { io.session = "other-session"; },
  "other project": (_f, io) => { io.input = { ...io.input, binding: { ...io.input.binding, project: "different" } }; },
})) {
  it(`consumes a deferred handoff without writing after ${name} changes`, async t => {
    const f = fixture(t, { remaining: 149000 });
    await assert.rejects(begin(f), /deferred/);
    f.state.remaining = 180000;
    const { io } = f.generation();
    change(f, io);
    if (name === "stop") await f.recovery.resume(io);
    else await assert.rejects(f.recovery.resume(io));
    assert.equal(f.recovery.pending(), false);
    assert.deepEqual(f.state.defers, [false]);
    assert.equal(f.state.turns, 0);
    assert.equal(writes(f).length, 0);
  });
}

for (const verdict of ["pass", "fail", "blocked"]) {
  it(`closes the existing ${verdict} run once when its saved report response was lost`, async t => {
    const f = fixture(t, { verdict });
    f.state.reportLost = "after";
    const result = await begin(f);
    assert.equal(result.done, true);
    assert.equal(f.state.turns, 1);
    assert.equal(f.state.drafts.length, 1);
    assert.equal(f.state.drafts[0].qa.verdict, verdict);
    assert.equal(f.state.closures.length, 1);
    const writeIndex = f.state.calls.findIndex(call => call.name === "report_submit");
    assert.ok(f.state.calls.slice(writeIndex).every(call => call.name !== "pipeline_next"));
  });
}

it("does not send a second closure if the first response disappeared before or after its write", async t => {
  for (const gotStored of [false, true]) {
    const f = fixture(t);
    f.state.closeLost = gotStored ? "after" : "before";
    if (gotStored) assert.equal((await begin(f)).done, true);
    else await assert.rejects(begin(f));
    assert.equal(f.state.open, !gotStored);
    assert.equal(f.state.drafts.length, 1);
    assert.equal(f.state.closures.length, 1);
    assert.equal(f.state.turns, 1);
  }
});

it("does not start another model turn or write again after a report send with unknown status", async t => {
  const f = fixture(t);
  f.state.reportLost = "before";
  await assert.rejects(begin(f));
  assert.equal(f.recovery.pending(), false);
  await f.recovery.resume(f.generation().io);
  assert.equal(f.state.turns, 1);
  assert.equal(f.state.drafts.length, 0);
  assert.deepEqual(writes(f).map(call => call.name), ["report_submit"]);
});

it("does not close a saved report whose normalized evidence differs", async t => {
  const f = fixture(t);
  f.state.perform = async ({ read, submit }) => {
    await read(); await submit();
    f.state.drafts[0].qa.scenarios[0].actual = "Different observation";
  };
  await assert.rejects(begin(f));
  assert.equal(f.state.turns, 1);
  assert.equal(f.state.closures.length, 0);
});

it("does not close after a receipt or permission contradiction even if the later response recovers", async t => {
  for (const grantChanged of [false, true]) {
    const f = fixture(t);
    f.state.perform = async ({ read, submit, close }) => {
      await read(); await submit();
      const receipt = f.state.receipt;
      if (grantChanged) f.state.grant = false;
      else f.state.receipt = { ...receipt, receipt: { ...receipt.receipt, revision: receipt.receipt.revision + 1 } };
      await assert.rejects(close());
      f.state.grant = true;
      f.state.receipt = receipt;
      await assert.rejects(close());
    };
    await assert.rejects(begin(f));
    assert.equal(f.state.drafts.length, 1);
    assert.equal(f.state.closures.length, 0);
  }
});

it("uses one generation to close an exactly matching saved report or confirm a closure already transmitted at timeout", async t => {
  for (const gotClosed of [false, true]) {
    const f = fixture(t);
    f.state.perform = async ({ read, submit, close, controller }) => {
      const timeout = () => { f.state.timedOut = true; controller.abort(new Error("Deadline")); };
      if (gotClosed) f.state.afterClose = timeout;
      else f.state.afterReport = timeout;
      await read(); await submit(); await close();
    };
    await assert.rejects(begin(f), /deferred/);
    assert.equal(f.recovery.pending(), true);
    assert.deepEqual(f.state.defers, [true]);
    const firstGeneration = f.state.calls.length;
    f.state.time = 299999;
    f.state.remaining = 1000;
    await f.recovery.resume(f.generation().io);
    assert.equal(f.recovery.pending(), false);
    const recoveryCalls = f.state.calls.slice(firstGeneration);
    assert.deepEqual(recoveryCalls[0].args.qaSubmission, { agentRunId, entry });
    assert.ok(recoveryCalls.every(call => call.name === "board_get" || !gotClosed && call.name === "agent_next"));
    assert.equal(recoveryCalls.filter(call => call.args.outcome === "ok").length, Number(!gotClosed));
    assert.equal(f.state.closures.length, 1);
    assert.equal(f.state.drafts.length, 1);
    assert.equal(f.state.turns, 1);
  }
});

it("refuses recovered closure if the recovery window expires after checking the saved row and receipt", async t => {
  const f = fixture(t);
  f.state.perform = async ({ read, submit, controller }) => {
    f.state.afterReport = () => { f.state.timedOut = true; controller.abort(new Error("Deadline")); };
    await read(); await submit();
  };
  await assert.rejects(begin(f), /deferred/);
  f.state.time = 299999;
  const { io } = f.generation();
  const callTool = io.callTool;
  io.callTool = async (...args) => {
    const value = await callTool(...args);
    if (args[1] === "agent_next" && args[2].outcome === undefined) f.state.time++;
    return value;
  };
  await assert.rejects(f.recovery.resume(io), /expired/);
  assert.equal(f.recovery.pending(), false);
  assert.equal(f.state.closures.length, 0);
  assert.equal(f.state.drafts.length, 1);
  assert.equal(f.state.turns, 1);
});

it("leaves a report open if the parent stopped after transmission", async t => {
  const f = fixture(t);
  f.state.perform = async ({ read, submit, controller }) => {
    await read(); await submit();
    controller.abort(new Error("Stopped"));
  };
  await assert.rejects(begin(f), /defer-refused/);
  assert.equal(f.recovery.pending(), false);
  assert.equal(f.state.drafts.length, 1);
  assert.equal(f.state.closures.length, 0);
});

it("refuses a changed artifact and unexpected report target at the send boundary", async t => {
  for (const tamperFile of [false, true]) {
    const f = fixture(t);
    f.state.perform = async ({ read, submit }) => {
      await read();
      if (tamperFile) f.write(reportPath, "Changed after the report turn began\n");
      await submit(tamperFile ? f.qa : { ...f.qa, targetCommit: f.evidence.binding.planCommit });
    };
    await assert.rejects(begin(f));
    assert.equal(f.state.turns, 1);
    assert.equal(writes(f).length, 0);
  }
});

it("repairs an early role exit only after settlement and rejects premature closure and duplicate writes", async t => {
  const f = fixture(t);
  f.state.perform = async ({ read, submit, close }) => {
    await read();
    await assert.rejects(close());
    await submit();
    await assert.rejects(submit());
  };
  assert.equal((await begin(f)).done, true);
  assert.equal(f.state.closures.length, 1);
  assert.equal(f.state.turns, 1);
  assert.deepEqual(writes(f).map(call => call.name), ["report_submit", "agent_next"]);
});

it("leaves a saved report open when role settlement is unconfirmed", async t => {
  const f = fixture(t);
  f.state.unsettled = true;
  f.state.perform = async ({ read, submit }) => { await read(); await submit(); };
  await assert.rejects(begin(f));
  assert.equal(f.state.closures.length, 0);
  assert.equal(f.recovery.pending(), false);
});

it("consumes one deferred record across simultaneous resumes and rejects concurrent begins", async t => {
  const f = fixture(t, { remaining: 149000 });
  const first = begin(f);
  await assert.rejects(begin(f));
  await assert.rejects(first, /deferred/);
  f.state.remaining = 180000;
  await Promise.all([f.recovery.resume(f.generation().io), f.recovery.resume(f.generation().io)]);
  assert.equal(f.state.turns, 1);
  assert.equal(f.state.closures.length, 1);
});
