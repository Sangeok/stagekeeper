import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { OWNER_TOOL_NAMES, SESSION_APPROVALS_OFF } from "./owner-tools";
import { registerOwnerTools as registerProductionOwnerTools } from "./owner-tools";
import { APPROVED_ADVICE_FAILURE, createOwnerGate } from "./owner-gate";
import { AGENT_TOOL_NAMES, PROJECT_REQUIRED } from "./tools";

const credential = { userId: "u1", tokenId: "t1", credentialId: "t1", delegated: false, sessionApprovals: true };
const ctxWith = (fields = {}) => ({ http: { authInfo: { extra: { ...credential, ...fields } } } });
const ctx = ctxWith();
const body = (r) => JSON.parse(r.content[0].text);
const handlersWith = (deps) => {
  const h = {};
  registerOwnerTools({ registerTool: (name, _meta, fn) => { h[name] = fn; } }, deps);
  return h;
};
const next = { key: "X-1", node: "implement", version: 2, action: "dispatch", agent: "web-dev", hint: "Dispatch with the item key. One item per dispatch." };
const approve = { project: "mine", key: "X-1", gate: "before-plan" };

it("locks the complete registered owner metadata and actual advice error body to canonical copy", async () => {
  const copy = readFileSync(new URL("../../../docs/conventions/product-copy.md", import.meta.url), "utf8");
  const ownerCopy = copy.slice(copy.indexOf("**Owner server**"));
  const row = ownerCopy.split(/\r?\n/).find(line => line.startsWith("| `gate_approve` |"));
  assert.ok(row);
  let metadata; let handler; let writes = 0;
  const item = { id: "written", agent: "dev", status: "done", reason: "preserved" };
  registerOwnerTools({ registerTool: (_name, meta, fn) => { metadata = meta; handler = fn; } }, {
    access: async () => ({ plan: "pro", available: true }),
    gate: createOwnerGate({ latestRow: async () => ({ updatedAt: new Date(0) }), gate: async () => { writes++; return { ok: true, item }; },
      advice: async () => { throw new Error("private database failure"); } }),
  });
  assert.equal(metadata.description, row.split("|")[2].replaceAll("`", "").replaceAll("**", "").trim());
  assert.match(metadata.description, /^Call only when the user asked in this conversation to approve\. Pass project from harness\.json project\.slug\./);
  const result = await handler({ project: "mine", key: "X-1", gate: "before-accept" }, ctx);
  assert.equal(writes, 1); assert.equal(result.isError, true);
  assert.deepEqual(body(result), { error: APPROVED_ADVICE_FAILURE });
  assert.ok(copy.slice(copy.indexOf("## 12."), copy.indexOf("## 13.")).includes(`\`${APPROVED_ADVICE_FAILURE}\``));
  assert.ok(!result.content[0].text.includes("private")); assert.equal(body(result).next, undefined);
});

describe("owner-scoped MCP tools", () => {
  it("registers exactly gate_approve — and none of the agent tools (pipeline_next included)", () => {
    const names = [];
    registerOwnerTools({ registerTool: (name) => { names.push(name); } }, {});
    assert.deepEqual(names, ["gate_approve"]);
    assert.deepEqual([...OWNER_TOOL_NAMES], ["gate_approve"]);
    assert.ok(!names.includes("acceptance_fail") && !names.includes("acceptance_retry"));
    assert.ok(AGENT_TOOL_NAMES.includes("pipeline_next"));
    for (const n of AGENT_TOOL_NAMES) assert.ok(!names.includes(n), `agent tool on the owner server: ${n}`);
  });
  it("takes the project slug as an optional input so a missing one gets the fix in words", () => {
    let schema;
    registerOwnerTools({ registerTool: (_name, meta) => { schema = meta.inputSchema; } }, {});
    assert.deepEqual(schema.parse(approve), approve);
    assert.deepEqual(schema.parse({ key: "X-1", gate: "before-plan" }), { key: "X-1", gate: "before-plan" });
    assert.equal(schema.safeParse({ ...approve, project: 7 }).success, false);
  });
  it("refuses calls that carry no user scope", async () => {
    const h = handlersWith({});
    await assert.rejects(() => h.gate_approve(approve, { http: { authInfo: { extra: { projectId: "p1" } } } }), /unauthenticated/);
    await assert.rejects(() => h.gate_approve(approve, { http: {} }), /unauthenticated/);
  });
  it("hands key, gate, planCommit and the user to the deps without the slug, and returns { item, next } — no runbook step (H.6)", async () => {
    const calls = [];
    const h = handlersWith({
      access: async () => ({ plan: "pro", available: true }),
      gate: async (projectId, userId, input) => { calls.push({ projectId, userId, input }); return { ok: true, item: { item: { agent: "web-dev", status: "implementing" }, next } }; },
    });
    const r = await h.gate_approve({ project: "mine", key: "X-1", gate: "before-implement", planCommit: "3f2a9c1" }, ctx);
    assert.deepEqual(calls, [{ projectId: "p1", userId: "u1", input: { key: "X-1", gate: "before-implement", planCommit: "3f2a9c1" } }]);
    assert.equal(body(r).item.status, "implementing");
    assert.deepEqual(body(r).next, next);
    assert.equal(body(r).next.step, undefined);
  });
  it("a refused gate carries no next", async () => {
    const h = handlersWith({ access: async () => ({ plan: "pro", available: true }), gate: async () => ({ ok: false, reason: "not waiting at before-implement — the item is at verify" }) });
    const r = await h.gate_approve({ project: "mine", key: "X-1", gate: "before-implement", planCommit: "0000000" }, ctx);
    assert.equal(r.isError, true);
    assert.match(body(r).error, /not waiting at/);
    assert.equal(body(r).next, undefined);
  });
});

describe("gate_approve checks in order: project, ownership, availability, the token's switch, plan, request budget", () => {
  const traced = (overrides = {}) => {
    const seen = [];
    const h = handlersWith({
      projectFor: async (slug, userId) => { seen.push(["project", slug, userId]); return slug === "mine" ? "p1" : null; },
      access: async (projectId) => { seen.push(["access", projectId]); return { plan: "pro", available: true }; },
      requestLimit: async (projectId) => { seen.push(["limit", projectId]); return null; },
      gate: async (projectId, userId, input) => { seen.push(["gate", projectId, userId, input]); return { ok: true, item: { item: { agent: "web-dev", status: "planning" }, next } }; },
      ...overrides,
    });
    return { h, seen };
  };

  it("refuses a missing project before any lookup", async () => {
    const { h, seen } = traced();
    for (const args of [{ key: "X-1", gate: "before-plan" }, { key: "X-1", gate: "before-plan", project: undefined }]) {
      const r = await h.gate_approve(args, ctx);
      assert.equal(r.isError, true);
      assert.equal(body(r).error, PROJECT_REQUIRED);
    }
    assert.deepEqual(seen, []);
  });
  it("refuses someone else's slug as not yours, even with approvals on and a paid plan, before availability, switch, plan or gate", async () => {
    const { h, seen } = traced();
    const r = await h.gate_approve({ ...approve, project: "theirs" }, ctx);
    assert.equal(r.isError, true);
    assert.equal(body(r).error, "not the owner of this project");
    assert.deepEqual(seen, [["project", "theirs", "u1"]]);
  });
  it("refuses an unavailable project with its reason before reading the switch", async () => {
    const { h, seen } = traced({ access: async (projectId) => { seen.push(["access", projectId]); return { plan: "free", available: false, code: "not-selected", reason: "project cap reached on the free plan (1); this project is locked" }; } });
    const r = await h.gate_approve(approve, ctxWith({ sessionApprovals: false }));
    assert.match(body(r).error, /this project is locked/);
    assert.deepEqual(seen, [["project", "mine", "u1"], ["access", "p1"]]);
  });
  it("refuses a token whose session approvals are off before the plan is consulted", async () => {
    const { h, seen } = traced({ access: async (projectId) => { seen.push(["access", projectId]); return { plan: "free", available: true }; } });
    const r = await h.gate_approve(approve, ctxWith({ sessionApprovals: false }));
    assert.equal(r.isError, true);
    assert.equal(body(r).error, SESSION_APPROVALS_OFF);
    assert.equal(SESSION_APPROVALS_OFF, "Session approvals are off for this device. Turn them on in Settings → Connected devices on the Stagekeeper web, or approve in the Inbox.");
    assert.deepEqual(seen, [["project", "mine", "u1"], ["access", "p1"]]);
  });
  it("refuses a delegated runner credential as a token without session approvals", async () => {
    for (const fields of [{ delegated: true, sessionApprovals: false }, { delegated: true, sessionApprovals: true }, { delegated: undefined }, { sessionApprovals: undefined }]) {
      const { h, seen } = traced();
      const r = await h.gate_approve(approve, ctxWith(fields));
      assert.equal(body(r).error, SESSION_APPROVALS_OFF, JSON.stringify(fields));
      assert.ok(!seen.some(([step]) => step === "limit" || step === "gate"));
    }
  });
  it("refuses a plan without session approvals after the switch", async () => {
    const { h, seen } = traced({ access: async (projectId) => { seen.push(["access", projectId]); return { plan: "free", available: true }; } });
    const r = await h.gate_approve(approve, ctx);
    assert.match(body(r).error, /^session approvals are not on the free plan — approve in the Inbox, or upgrade the plan$/);
    assert.deepEqual(seen, [["project", "mine", "u1"], ["access", "p1"]]);
  });
  it("refuses over the request budget before the gate", async () => {
    const limited = { ok: false, code: "RATE_LIMITED", reason: "Request limit reached.", retryAfterSec: 9 };
    const { h, seen } = traced({ requestLimit: async (projectId) => { seen.push(["limit", projectId]); return limited; } });
    const r = await h.gate_approve(approve, ctx);
    assert.equal(r.isError, true);
    assert.deepEqual(body(r), { error: "Request limit reached.", code: "RATE_LIMITED", retryAfterSec: 9 });
    assert.deepEqual(seen, [["project", "mine", "u1"], ["access", "p1"], ["limit", "p1"]]);
  });
  it("opens the gate once for the owner's project after every check passes", async () => {
    const { h, seen } = traced();
    const r = await h.gate_approve(approve, ctx);
    assert.notEqual(r.isError, true);
    assert.deepEqual(seen, [["project", "mine", "u1"], ["access", "p1"], ["limit", "p1"], ["gate", "p1", "u1", { key: "X-1", gate: "before-plan" }]]);
  });
});
const registerOwnerTools = (server, deps) => registerProductionOwnerTools(server, {
  requestLimit: async () => null, projectFor: async (slug, userId) => (slug === "mine" && userId === "u1" ? "p1" : null), ...deps,
});
