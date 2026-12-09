import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { STUCK_AFTER, actionableWork, hasWork, nextWatchState, parseToolResponse, workSignature } from "./watch.mjs";

const policy = { commit: false, propose: false };
const head = { action: "none", reason: "No candidates." };
const dispatch = (extra = {}) => ({ key: "ITEM-01", node: "plan", version: 1, action: "dispatch", agent: "dev", hint: "Plan.", format: null, ...extra });
const overview = (items = [], extra = {}) => ({ head, items, ...extra });
const response = (value, extra = {}) => ({ jsonrpc: "2.0", id: "ours", result: { content: [{ type: "text", text: JSON.stringify(value) }] }, ...extra });
const parse = (value) => parseToolResponse("application/json; charset=utf-8", JSON.stringify(value), "ours");

it("keeps RPC argument validation distinct without exposing messages or accepting ambiguous envelopes", () => {
  const error = { code: -32602, message: "SECRET_CANARY", data: { secret: "SECRET_CANARY" } };
  assert.deepEqual(parse({ jsonrpc: "2.0", id: "ours", error }), { ok: false, error: { code: "invalid-arguments" } });
  assert.deepEqual(parse({ jsonrpc: "2.0", id: "ours", result: { isError: true, content: [{ type: "text", text: "Input validation error: Invalid arguments for tool agent_next: SECRET_CANARY" }] } }), { ok: false, error: { code: "invalid-arguments" } });
  for (const message of [{ jsonrpc: "2.0", id: "other", error }, { jsonrpc: "2.0", id: "ours", error, result: null }, { jsonrpc: "2.0", id: "ours", error: { code: -32602 } }]) {
    assert.deepEqual(parse(message), { ok: false, error: { code: "protocol-error" } });
  }
});
const freshState = { lastSignature: null, repeats: 0, stuck: false };

it("template waits preserve compatible work and legacy execution identity survives projection", () => {
  const templateRelease = { id: "r1", schemaVersion: 1, protocol: "template-release-v1", language: "en", clientSurfaceHash: "a".repeat(64) };
  const waiting = { key: "BLOCKED", node: null, version: null, action: "wait", on: "template", reason: "Install r1", templateRelease };
  const execution = { kind: "legacy", runId: "parent-1", node: "plan" };
  const ready = dispatch({ templateRelease, execution });
  const work = actionableWork(overview([waiting, ready]), policy);
  assert.equal(work.items.length, 1) ;
  assert.deepEqual(work.items[0].execution, execution);
  assert.notEqual(workSignature(work), workSignature(actionableWork(overview([dispatch({ templateRelease, execution: { ...execution, runId: "parent-2" } })]), policy)));
  assert.equal(workSignature(work), workSignature(actionableWork(overview([dispatch({ templateRelease: { ...templateRelease }, execution: { node: "plan", runId: "parent-1", kind: "legacy" } })]), policy)));
  assert.throws(() => actionableWork(overview([dispatch({ templateRelease })]), policy));
  assert.throws(() => actionableWork(overview([{ ...waiting, on: "unknown" }]), policy));
  assert.throws(() => actionableWork(overview([{ ...waiting, templateRelease: { ...templateRelease, protocol: "future" } }]), policy));
});

it("retains project entry identity, resets repeated-work detection for a new entry and honors new-work permission", () => {
  for (const [agent, slotId] of [["work-assigner", "assign-work"], ["work-discoverer", "discover-work"], ["doc-auditor", "doc-audit"]]) {
    const entry = { runId: "project-run", entryId: "first", slotId };
    const source = overview([], { head: { action: "dispatch", agent, hint: "Run this entry", entry } });
    const work = actionableWork(source, { ...policy, propose: true });
    assert.deepEqual(work.head, { agent, entry });
    assert.equal(actionableWork(source, policy).head, null) ;
    source.head.entry = { ...entry, entryId: "second" };
    assert.notEqual(workSignature(work), workSignature(actionableWork(source, { ...policy, propose: true })));
    for (const malformed of [undefined, null, { ...entry, entryId: "" }]) {
      source.head.entry = malformed;
      assert.throws(() => actionableWork(source, { ...policy, propose: true }), /Invalid pipeline overview/);
    }
  }
});

it("failed acceptance is an idle wait, preserving other work and rejecting malformed payloads", () => {
  const failure = { key: "FAILED", node: "accept", version: 2, action: "wait", on: "acceptance", checks: [3, 5], note: "not pushed" };
  const idle = actionableWork(overview([failure]), policy);
  assert.equal(hasWork(idle), false);
  assert.equal(workSignature(idle), null);
  assert.deepEqual(nextWatchState({ lastSignature: "old", repeats: 3 }, null), freshState);
  const ready = actionableWork(overview([failure, dispatch()]), policy);
  assert.deepEqual(ready, actionableWork(overview([dispatch()]), policy));
  assert.equal(actionableWork(overview([{ ...failure, action: "accept", hint: "all five" }]), policy).items[0].action, "accept");
  for (const patch of [{ node: "plan" }, { checks: [] }, { checks: [0] }, { checks: [6] }, { checks: [1.5] }, { checks: [1, 1] }, { checks: ["3"] }, { checks: [1, 2, 3, 4, 5, 5] }, { note: null }, { note: "" }, { note: " " }, { note: "x".repeat(151) }]) {
    assert.throws(() => actionableWork(overview([{ ...failure, ...patch }]), policy));
  }
});

it("failed QA waits only that item and preserves ready work with a valid current QA resume binding", () => {
  const resume = { agent: "qa-verifier", key: "FAILED-QA", format: "slots-v1", entry: { runId: "pipeline", entryId: "entry", slotId: "qa" } };
  const failure = { key: "FAILED-QA", node: "qa", version: 2, action: "wait", on: "qa", note: "QA failed", path: "docs/agents/qa-verifier/FAILED-QA.md", commit: "a".repeat(40), resume };
  assert.equal(hasWork(actionableWork(overview([failure]), policy)), false);
  assert.deepEqual(actionableWork(overview([failure, dispatch()]), policy), actionableWork(overview([dispatch()]), policy));
  for (const patch of [{ node: "plan" }, { note: "" }, { path: null }, { commit: "uncommitted" }, { resume: { ...resume, agent: "dev" } }, { resume: { ...resume, key: "OTHER" } }, { resume: { ...resume, format: null } }, { resume: { ...resume, entry: { ...resume.entry, slotId: "implement" } } }, { resume: { ...resume, entry: undefined } }]) {
    assert.throws(() => actionableWork(overview([{ ...failure, ...patch }]), policy), /Invalid pipeline overview/);
  }
});

it("failed implementation verification waits only that item and preserves ready work with a valid current resume binding", () => {
  const resume = { agent: "impl-verifier", key: "FAILED-IV", format: "slots-v1", entry: { runId: "pipeline", entryId: "entry", slotId: "impl-verify" } };
  const failure = { key: "FAILED-IV", node: "impl-verify", version: 2, action: "wait", on: "impl-verify", note: "impl-verifier found defects", path: "docs/agents/impl-verifier/FAILED-IV.md", commit: "a".repeat(40), resume };
  assert.equal(hasWork(actionableWork(overview([failure]), policy)), false);
  assert.deepEqual(actionableWork(overview([failure, dispatch()]), policy), actionableWork(overview([dispatch()]), policy));
  for (const patch of [{ node: "qa" }, { note: "" }, { path: null }, { commit: "uncommitted" }, { resume: { ...resume, agent: "qa-verifier" } }, { resume: { ...resume, key: "OTHER" } }, { resume: { ...resume, format: null } }, { resume: { ...resume, entry: { ...resume.entry, slotId: "qa" } } }, { resume: { ...resume, entry: undefined } }]) {
    assert.throws(() => actionableWork(overview([{ ...failure, ...patch }]), policy), /Invalid pipeline overview/);
  }
});

describe("watch MCP response parser", () => {
  it("accepts object lists only for an explicit list response contract", () => {
    for (const value of [[], [{ key: "A" }]]) {
      const body = JSON.stringify(response(value));
      assert.equal(parseToolResponse("application/json", body, "ours").ok, false);
      assert.deepEqual(parseToolResponse("application/json", body, "ours", "object-list"), { ok: true, value });
    }
    for (const value of [{}, null, [null], [[]], ["A"], 1])
      assert.equal(parseToolResponse("application/json", JSON.stringify(response(value)), "ours", "object-list").ok, false);
    const error = response(null, { result: { isError: true, content: [{ type: "text", text: '{"error":"unavailable"}' }] } });
    assert.deepEqual(parseToolResponse("application/json", JSON.stringify(error), "ours", "object-list"), { ok: false, error: { code: "access-refused", reason: "unavailable" } });
    assert.equal(parseToolResponse("application/json", JSON.stringify(response({})), "ours", "unknown").ok, false);
  });
  it("reads the one JSON tool body", () => {
    assert.deepEqual(parse(response(overview())), { ok: true, value: overview() });
  });
  for (const newline of ["\n", "\r\n"]) it(`reads SSE boundaries and multi-line data (${JSON.stringify(newline)}) without selecting the last notification`, () => {
    const body = [": keepalive", "", "data: " + JSON.stringify(response({}, { id: "other" })), "",
      "event: message", 'data: {"jsonrpc":"2.0","id":"ours",',
      'data: "result":{"content":[{"type":"text","text":"{\\"ok\\":true}"}]}}', "",
      'data: {"jsonrpc":"2.0","method":"notifications/message","params":{}}', "", ""].join(newline);
    assert.deepEqual(parseToolResponse("text/event-stream", body, "ours"), { ok: true, value: { ok: true } });
  });
  for (const [name, contentType, body] of [
    ["HTML", "text/html", "<html>"], ["damaged JSON", "application/json", "{"],
    ["missing id", "application/json", JSON.stringify(response({}, { id: "other" }))],
    ["numeric id", "application/json", JSON.stringify(response({}, { id: 1 }))],
    ["wrong JSON-RPC version", "application/json", JSON.stringify(response({}, { jsonrpc: "1.0" }))],
    ["RPC error", "application/json", JSON.stringify({ jsonrpc: "2.0", id: "ours", error: { code: -1, message: "secret" } })],
    ["result plus error", "application/json", JSON.stringify(response({}, { error: {} }))],
    ["missing result", "application/json", '{"jsonrpc":"2.0","id":"ours"}'],
    ["duplicate id", "text/event-stream", `data: ${JSON.stringify(response({}))}\n\ndata: ${JSON.stringify(response({}))}\n\n`],
    ["damaged SSE data", "text/event-stream", "data: {\n\n"],
    ["two text blocks", "application/json", JSON.stringify(response({}, { result: { content: [{ type: "text", text: "{}" }, { type: "text", text: "{}" }] } }))],
    ["damaged tool body", "application/json", JSON.stringify(response({}, { result: { content: [{ type: "text", text: "{" }] } }))],
    ["non-boolean error flag", "application/json", JSON.stringify(response({}, { result: { isError: "false", content: [] } }))],
  ]) it(`rejects ${name}`, () => {
    assert.deepEqual(parseToolResponse(contentType, body, "ours"), { ok: false, error: { code: "protocol-error" } });
  });
  it("preserves a structured tool refusal as data, but rejects a malformed refusal", () => {
    const refusal = response({}, { result: { isError: true, content: [{ type: "text", text: '{"error":"not the owner of this project"}' }] } });
    assert.deepEqual(parse(refusal), { ok: false, error: { code: "access-refused", reason: "not the owner of this project" } });
    refusal.result.content[0].text = "{}";
    assert.equal(parse(refusal).error.code, "protocol-error");
  });
  it("keeps compatible refusal fields and only validated limit metadata", () => {
    const refusal = value => parse(response({}, { result: { isError: true, content: [{ type: "text", text: JSON.stringify(value) }] } }));
    assert.deepEqual(refusal({ error: "cap", code: "USAGE_LIMIT_REACHED", resetAt: "2026-10-10T12:00:00.000Z", secret: "discard" }),
      { ok: false, error: { code: "access-refused", reason: "cap", domainCode: "USAGE_LIMIT_REACHED", resetAt: "2026-10-10T12:00:00.000Z" } });
    assert.deepEqual(refusal({ error: "rate", code: "RATE_LIMITED", retryAfterSec: 5 }),
      { ok: false, error: { code: "access-refused", reason: "rate", domainCode: "RATE_LIMITED", retryAfterSec: 5 } });
    assert.deepEqual(refusal({ error: "other", code: "UNKNOWN", secret: "discard" }), { ok: false, error: { code: "access-refused", reason: "other" } });
    for (const value of [{ error: "cap", code: "USAGE_LIMIT_REACHED", resetAt: "bad" }, { error: "cap", code: "USAGE_LIMIT_REACHED" },
      ...[0, -1, 1.5, "5", null].map(retryAfterSec => ({ error: "rate", code: "RATE_LIMITED", retryAfterSec })), { error: "bad", code: {} }]) {
      assert.equal(refusal(value).error.code, "protocol-error");
    }
  });
});

describe("watch overview validation and actionable work", () => {
  it("normalizes legacy dispatch and acceptance, preserving ordered items and stale runbook", () => {
    const work = actionableWork(overview([dispatch(), { key: "ITEM-02", node: "accept", version: 2, action: "accept", hint: "Reproduce checks." }],
      { runbook: { stale: true, note: "Run init." } }), policy);
    assert.deepEqual(work, { items: [
      { key: "ITEM-01", node: "plan", version: 1, action: "dispatch", agent: "dev", format: null, entry: null },
      { key: "ITEM-02", node: "accept", version: 2, action: "accept", agent: null, format: null, entry: null },
    ], head: null, runbookStale: true });
    assert.equal(hasWork(work), true);
  });
  it("filters head only: project-level scout slots remain ready with propose:no", () => {
    const entry = { runId: "run", entryId: "entry", slotId: "feature-scout#2" };
    const source = overview([dispatch({ node: "feature-scout#2", agent: "feature-scout", format: "slots-v1", entry })],
      { head: { action: "dispatch", agent: "pm", hint: "Propose." } });
    const work = actionableWork(source, policy);
    assert.deepEqual(work.items[0].entry, entry);
    assert.equal(work.head, null);
    assert.deepEqual(actionableWork(source, { ...policy, propose: true }).head, { agent: "pm" });
    assert.deepEqual(actionableWork(overview([], { head: { action: "dispatch", agent: "feature-scout", hint: "Scout." } }),
      { ...policy, propose: true }).head, { agent: "feature-scout" });
  });
  it("validates each waiting branch and done instead of treating unknown states as idle", () => {
    const work = actionableWork(overview([
      { key: "G", node: "before-plan", version: 1, action: "wait", on: "gate", gate: "before-plan", boundary: { from: "proposed", to: "planning" }, planCommit: null, format: "slots-v1", gateEntry: { runId: "r", entryId: "e" } },
      { key: "H", node: "plan", version: 1, action: "wait", on: "handoff", note: null },
      { key: "C", node: "plan", version: 1, action: "wait", on: "cap", reason: "Rate limited." },
      { key: "D", node: null, version: 1, action: "done" },
    ]), policy);
    assert.equal(hasWork(work), false);
    assert.equal(workSignature(work), null);
  });
  for (const [name, value] of [
    ["missing head", { items: [] }], ["missing items", { head }], ["unknown head agent", overview([], { head: { action: "dispatch", agent: "dev", hint: "x" } })],
    ["unknown action", overview([dispatch({ action: "launch" })])], ["empty key", overview([dispatch({ key: "" })])],
    ["duplicate key", overview([dispatch(), dispatch()])], ["fractional version", overview([dispatch({ version: 1.5 })])],
    ["zero version", overview([dispatch({ version: 0 })])], ["missing dispatch hint", overview([dispatch({ hint: undefined })])],
    ["missing format", overview([dispatch({ format: undefined })])], ["unknown format", overview([dispatch({ format: "slots-v2" })])],
    ["missing slots entry", overview([dispatch({ format: "slots-v1" })])],
    ["wrong slot", overview([dispatch({ format: "slots-v1", entry: { runId: "r", entryId: "e", slotId: "implement" } })])],
    ["broken optional entry", overview([dispatch({ entry: { runId: "r" } })])],
    ["accept without hint", overview([dispatch({ action: "accept", hint: undefined })])],
    ["unknown wait", overview([dispatch({ action: "wait", on: "busy" })])],
    ["handoff without note", overview([dispatch({ action: "wait", on: "handoff" })])],
    ["cap without reason", overview([dispatch({ action: "wait", on: "cap" })])],
    ["gate without boundary", overview([dispatch({ action: "wait", on: "gate", gate: "before-plan", planCommit: null })])],
    ["done without node", overview([dispatch({ action: "done", node: undefined })])],
    ["non-stale runbook payload", overview([], { runbook: { stale: false, note: "x" } })],
  ]) it(`rejects ${name}`, () => assert.throws(() => actionableWork(value, policy), /Invalid pipeline overview/));
});

describe("watch repeat state", () => {
  it("stops only on the third identical returned work set, and resets on empty work", () => {
    assert.equal(STUCK_AFTER, 3);
    const first = nextWatchState(freshState, "a");
    const second = nextWatchState(first, "a");
    const third = nextWatchState(second, "a");
    assert.deepEqual(first, { lastSignature: "a", repeats: 1, stuck: false });
    assert.equal(second.stuck, false);
    assert.deepEqual(third, { lastSignature: "a", repeats: 3, stuck: true });
    assert.deepEqual(nextWatchState(second, null), freshState);
    assert.deepEqual(nextWatchState(second, "b"), { lastSignature: "b", repeats: 1, stuck: false });
  });
  it("signatures are order-independent, include execution identity, and exclude display hints", () => {
    const one = dispatch();
    const two = dispatch({ key: "ITEM-02", node: "implement" });
    const signature = (items, extra = {}) => workSignature(actionableWork(overview(items, extra), { ...policy, propose: true }));
    assert.equal(signature([one, two]), signature([two, one]));
    assert.equal(signature([one]), signature([{ ...one, hint: "Changed display." }], { runbook: { stale: true, note: "x" } }));
    for (const changed of [{ node: "implement" }, { version: 2 }, { agent: "api-dev" },
      { action: "accept" }, { format: "slots-v1", entry: { runId: "r", entryId: "e", slotId: "plan" } }]) {
      assert.notEqual(signature([one]), signature([{ ...one, ...changed }]));
    }
    const slot = dispatch({ format: "slots-v1", entry: { runId: "r", entryId: "e", slotId: "plan" } });
    assert.notEqual(signature([slot]), signature([{ ...slot, entry: { ...slot.entry, runId: "new" } }]));
    assert.notEqual(signature([slot]), signature([{ ...slot, entry: { ...slot.entry, entryId: "new" } }]));
    assert.notEqual(signature([one]), signature([one], { head: { action: "dispatch", agent: "pm", hint: "x" } }));
    assert.notEqual(signature([dispatch({ key: "a|b", node: "c" })]), signature([dispatch({ key: "a", node: "b|c" })]));
  });
});

it("keeps a ready item when another waits for a model and distinguishes an authorized retry", () => {
  const target = { protocol: "role-models-v1", kind: "item", key: "A", owner: { client: "codex", model: "chosen" },
    role: { client: "claude", model: "opus" }, entry: { runId: "run-a", entryId: "entry-a", slotId: "verify" }, revision: 1 };
  const waitTarget = { ...target, key: "B", wait: { reason: "Install Claude", state: "installation" } };
  const waiting = { key: "B", action: "wait", on: "model", node: "verify", reason: "Install Claude", modelTarget: waitTarget };
  const ready = { key: "A", action: "dispatch", agent: "plan-verifier", hint: "", format: "slots-v1", node: "verify", version: 1, entry: target.entry, modelTarget: target };
  const select = rows => actionableWork({ head: { action: "none", reason: "Empty" }, items: rows }, { propose: false, commit: true });
  const first = select([waiting, ready]);
  assert.deepEqual(first.items.map(item => item.key), ["A"]);
  assert.equal(workSignature(first), workSignature(select([ready, waiting])));
  assert.notEqual(workSignature(first), workSignature(select([{ ...ready, modelTarget: { ...target, revision: 2 } }, waiting])));
});
