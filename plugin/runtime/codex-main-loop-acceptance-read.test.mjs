import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { createStepDiagnostics } from "./managed-diagnostics.mjs";
import { createRoleFiles } from "./role-files.mjs";

const ITEM = "PRIVATE_ACCEPTANCE_ITEM";
const OTHER = "PRIVATE_OTHER_ITEM";
const BODY = "PRIVATE_REPORT_BODY\nsecond line";
const HASH = createHash("sha256").update(BODY).digest("hex");
const REPORT = `docs/agents/main-loop/${ITEM}.md`;
const DOMAIN = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition"];
const advice = { action: "accept", node: "accept", key: ITEM, version: 3 };
const overview = (...items) => ({ head: { action: "none" }, items });

async function fixture(t, { client = "codex", enabled = true, scenario, knowledge, permission = "write", review = false } = {}) {
  const base = mkdtempSync(path.join(realpathSync.native(tmpdir()), "PRIVATE_ACCEPTANCE_ROOT-"));
  const root = path.join(base, "repo"), scratch = path.join(base, "scratch");
  mkdirSync(root); mkdirSync(scratch);
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repo = name => path.join(root, name), target = repo(REPORT);
  const input = { client, binding: { root }, config: { project: { slug: "PRIVATE_PROJECT" },
    workspaces: knowledge ? [{ agent: "fixture-dev", path: "src", knowledge }] : [], ...(scenario ? { qa: { scenariosPath: scenario } } : {}) } };
  const fileBroker = createRoleFiles({ ":root": "deny", [root]: "read", [scratch]: "write", [path.dirname(target)]: permission }, "main-loop", { correctReadPath: true });
  const controller = new AbortController(), signal = controller.signal;
  const state = { active: true, one: advice, overview: overview(advice), refusals: 0 }, remote = [], events = [];
  const tools = await createMainLoopTools({ input, scratch, signal, fileBroker, commandBroker: fileBroker, residentAcceptanceReads: enabled,
    guard: async () => {
      signal.throwIfAborted();
      if (!state.active) throw new Error("Resident ownership changed");
      return { policy: { commit: true } };
    },
  }, {
    listTools: async () => DOMAIN.map(name => ({ name })),
    callTool: async (_input, name, args) => {
      remote.push({ name, args });
      if (name === "pipeline_next") {
        state.beforeNext?.();
        return args.key === undefined ? state.overview : state.one;
      }
      if (name === "board_get") return state.board ?? {};
      return {};
    },
  });
  const trace = review && createStepDiagnostics({ entry: { slotId: "accept" } }, event => events.push(event)).attempt("main-loop", null);
  const bridge = await createMainLoopBridge(review ? { ...tools, startReviewTool: (name, args) => trace.startReviewTool(name, args,
    { root, scratch, key: ITEM, slot: "accept", verifier: path.join(scratch, "verifier", "SKILL.md") }) } : tools, signal, event => events.push(event), () => { state.refusals++; });
  t.after(async () => { await bridge.close(); fileBroker.close(); });
  const call = async (name, args = {}) => {
    const response = await fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: "PRIVATE_REQUEST", method: "tools/call",
      params: { name, arguments: args } }) });
    assert.equal(response.status, 200);
    const reply = await response.json();
    return reply.error ? { error: reply.error.code } : { value: JSON.parse(reply.result.content[0].text) };
  };
  return { repo, target, state, remote, events, controller, trace, call,
    read: (file = target, args = {}) => call("role_file_read", { path: file, ...args }),
    write: (expectedHash = null, content = BODY) => call("role_file_write", { path: target, expectedHash, content }) };
}

it("returns normal absence for the current report, then supports hash-guarded creation without logging private data", async t => {
  const f = await fixture(t, { review: true });
  assert.deepEqual((await f.call("pipeline_next")).value, overview(advice));
  assert.equal((await f.read(f.repo(`docs/agents/main-loop/${OTHER}.md`))).error, -32004);
  assert.equal((await f.read(f.repo("docs/harness/codex-runbook.md"))).error, -32004);
  assert.equal((await f.read(f.repo("harness.json"))).error, -32004);
  assert.equal((await f.read(f.repo(`docs/agents/qa-verifier/${ITEM}.md`))).error, -32004);
  assert.deepEqual(f.remote, [{ name: "pipeline_next", args: {} }]);

  const absent = { path: f.target, exists: false, hash: null, text: "", startLine: 1, totalLines: 0, nextLine: null };
  assert.deepEqual((await f.read()).value, absent);
  assert.deepEqual((await f.read(f.target, { startLine: 1, maxLines: 1 })).value, absent);
  assert.equal(existsSync(path.dirname(f.target)), false);
  assert.deepEqual(f.remote.map(entry => entry.args.key), [undefined, ITEM, ITEM]);

  assert.deepEqual((await f.write()).value, { path: f.target, hash: HASH, bytes: Buffer.byteLength(BODY) });
  await f.call("pipeline_next", { key: ITEM });
  assert.deepEqual((await f.read(f.target, { maxLines: 1 })).value, { path: f.target, hash: HASH, text: "PRIVATE_REPORT_BODY", startLine: 1, totalLines: 2, nextLine: 2 });
  assert.equal(f.remote.length, 5);
  assert.equal((await f.write(null, "overwrite")).error, -32005);
  assert.equal(readFileSync(f.target, "utf8"), BODY);
  await f.call("pipeline_next", { key: ITEM });
  rmSync(f.target);
  assert.equal((await f.read()).error, -32004);
  assert.equal(f.remote.length, 7);

  const rows = f.events.filter(event => event.event === "file-read-diagnostic");
  const observed = rows.filter(row => row.outcome !== "failed");
  assert.deepEqual(observed.map(row => [row.stage, row.target, row.area, row.rpcCode, row.outcome, row.missingReads]), [
    ["accept", "role-report", "acceptance-report", null, "expected-absence", 1],
    ["accept", "role-report", "acceptance-report", null, "expected-absence", 2],
    ["accept", "role-report", "acceptance-report", null, "created-after-missing", 2],
  ]);
  assert.deepEqual(f.events.filter(event => event.event === "tool-refused").map(event => event.rpcCode), [-32004, -32004, -32004, -32004, -32005, -32004]);
  assert.deepEqual(f.trace.finish("finished").acceptanceActivity.filter(row => row.tool === "role_file_read" && row.exists === false).map(row => row.outcome), ["returned", "returned"]);
  assert.equal(f.state.refusals, 0);
  assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_|[a-f0-9]{64}/);
});

it("requires fresh unambiguous acceptance observed by this Codex resident", async t => {
  const f = await fixture(t);
  assert.equal((await f.read()).error, -32004);
  assert.deepEqual(f.remote, []);
  for (const items of [[advice, { ...advice, key: OTHER }], [advice, { action: "wait", on: "hold", key: ITEM }],
    [{ ...advice, action: "wait", on: "handoff" }], [{ ...advice, action: "dispatch", node: "verify" }], [{ ...advice, node: "qa" }],
    [{ ...advice, key: "../UNSAFE" }]]) {
    f.state.overview = overview(...items);
    await f.call("pipeline_next");
    assert.equal((await f.read()).error, -32004);
  }
  f.state.overview = { head: { action: "dispatch", agent: "pm" }, items: [advice] };
  await f.call("pipeline_next");
  assert.equal((await f.read()).error, -32004);
  assert.deepEqual(f.remote.map(entry => entry.args), Array.from({ length: 7 }, () => ({})));

  for (const changed of [{ ...advice, key: OTHER }, { ...advice, version: 4 }, { ...advice, action: "wait", on: "acceptance" },
    { ...advice, execution: { kind: "legacy", runId: "PRIVATE_OTHER_RUN", node: "accept" } }]) {
    f.state.one = advice;
    await f.call("pipeline_next", { key: ITEM });
    f.state.one = changed;
    assert.equal((await f.read()).error, -32004);
    f.state.one = advice;
    const after = f.remote.length;
    assert.equal((await f.read()).error, -32004);
    assert.equal(f.remote.length, after);
  }
  f.state.one = advice;
  await f.call("pipeline_next", { key: ITEM });
  f.state.one = { ...advice, key: OTHER };
  await f.call("pipeline_next", { key: OTHER });
  assert.equal((await f.read()).error, -32004);
  assert.equal(f.remote.at(-1).args.key, OTHER);

  f.state.one = advice;
  await f.call("pipeline_next", { key: ITEM });
  assert.deepEqual((await f.call("acceptance_fail", { key: ITEM, checks: [1], note: "fixture" })).value, {});
  assert.equal((await f.read()).error, -32004);
  assert.equal(f.remote.at(-1).name, "acceptance_fail");

  for (const options of [{ client: "claude" }, { enabled: false }, { scenario: REPORT }, { scenario: REPORT.toLowerCase() },
    { knowledge: REPORT.toLowerCase() }, { permission: "read" }]) {
    const excluded = await fixture(t, options);
    await excluded.call("pipeline_next", { key: ITEM });
    assert.equal((await excluded.read()).error, -32004);
    assert.equal(excluded.remote.length, 1);
  }
});

it("preserves missing errors for paths already recorded as this item's plan or report without querying the board again", async t => {
  for (const evidence of [{ planPath: REPORT }, { reports: [{ actor: "main-loop", path: REPORT.toLowerCase() }] }]) {
    const f = await fixture(t);
    f.state.board = { ...evidence, backlogItem: { key: OTHER } };
    await f.call("board_get", { key: ITEM });
    await f.call("pipeline_next", { key: ITEM });
    assert.equal((await f.read()).value.exists, false);
    f.state.board = { ...evidence, backlogItem: { key: ITEM } };
    await f.call("board_get", { key: ITEM });
    assert.equal((await f.read()).error, -32004);
    await f.call("pipeline_next", { key: ITEM });
    assert.equal((await f.read()).error, -32004);
    assert.deepEqual(f.remote.map(entry => entry.name), ["board_get", "pipeline_next", "pipeline_next", "board_get", "pipeline_next"]);
  }
});

it("keeps invalid pages, path aliases, permission denials and stopped rechecks refused", async t => {
  const f = await fixture(t);
  await f.call("pipeline_next", { key: ITEM });
  assert.equal((await f.read(f.target, { startLine: 2 })).error, -32004);
  assert.equal((await f.read(f.target, { startLine: 0 })).error, -32602);
  assert.equal((await f.read(f.target, { startLine: null })).error, -32004);
  assert.equal((await f.read(f.target, { maxLines: 501 })).error, -32602);
  assert.equal((await f.read(f.target, { maxLines: null })).error, -32004);
  assert.equal((await f.read(REPORT)).error, -32602);
  const alias = [path.dirname(f.target), ".", path.basename(f.target)].join(path.sep);
  assert.equal((await f.read(alias)).error, process.platform === "win32" ? -32000 : -32004);
  assert.equal(f.remote.length, 1);

  const denied = await fixture(t, { permission: "deny" });
  await denied.call("pipeline_next", { key: ITEM });
  assert.equal((await denied.read()).error, -32000);
  assert.equal(denied.state.refusals, 1);
  assert.equal(denied.remote.length, 1);

  const linked = await fixture(t);
  mkdirSync(path.dirname(linked.target), { recursive: true });
  const previous = linked.repo("another.md");
  writeFileSync(previous, BODY);
  linkSync(previous, linked.target);
  await linked.call("pipeline_next", { key: ITEM });
  assert.equal((await linked.read()).error, -32000);
  assert.equal(linked.remote.length, 1);
  assert.equal(readFileSync(previous, "utf8"), BODY);

  const lost = await fixture(t);
  await lost.call("pipeline_next");
  lost.state.beforeNext = () => { lost.state.active = false; };
  assert.equal((await lost.read()).error, -32000);
  assert.equal(lost.state.refusals, 1);
  assert.equal(lost.remote.length, 2);

  const stopped = await fixture(t);
  await stopped.call("pipeline_next");
  stopped.state.beforeNext = () => stopped.controller.abort();
  assert.equal((await stopped.read()).error, -32000);
  assert.equal(stopped.remote.length, 2);
  assert.equal(stopped.events.some(event => event.outcome === "expected-absence"), false);
});
