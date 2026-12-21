import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { createRoleFiles } from "./role-files.mjs";
import { RoleGitPathMissingError } from "./role-git.mjs";

const item = "PRIVATE_DIRECTORY_ITEM";
const domain = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition"];
const advice = { action: "accept", node: "accept", key: item, version: 3 };
const approval = { head: { action: "none" }, items: [advice] };

async function fixture(t, { codex = true, managed = false, scope, failure, recorder } = {}) {
  const directory = mkdtempSync(path.join(realpathSync.native(tmpdir()), "PRIVATE_DIRECTORY_ROOT-"));
  const root = path.join(directory, "repository"), scratch = path.join(directory, "scratch");
  const agents = path.join(root, "docs", "agents"), reportDirectory = path.join(agents, "main-loop");
  const report = path.join(reportDirectory, item + ".md"), denied = path.join(root, "PRIVATE_DIRECTORY_DENIED");
  mkdirSync(agents, { recursive: true });
  mkdirSync(scratch);
  const files = createRoleFiles({ ":root": "deny", [root]: "read", [scratch]: "write", [reportDirectory]: "write", [denied]: "deny" }, "main-loop");
  const input = { client: codex ? "codex" : "claude", binding: { root }, config: { project: { slug: "fixture" }, workspaces: [] } };
  const signal = new AbortController().signal;
  const events = [], calls = [];
  const server = { next: advice, overview: approval, board: {} };
  let terminalRefusals = 0;
  const tools = await createMainLoopTools({ input, signal, scratch, fileBroker: files, commandBroker: files, residentAcceptanceReads: codex,
    managedAccept: managed, parentAttempt: managed ? {} : undefined, itemKey: managed ? item : undefined, itemStage: managed ? "accept" : undefined,
    async guard() {
      if (failure) failure();
      return { policy: { commit: true } };
    } }, {
    listTools: async () => domain.map(name => ({ name })),
    async callTool(_input, name, args) {
      if (name === "board_get") return server.board;
      assert.equal(name, "pipeline_next");
      calls.push(args);
      return args.key === undefined ? server.overview : server.next;
    }
  });
  const fileReadScope = scope ? () => scope(tools.fileReadScope()) : tools.fileReadScope;
  const bridge = await createMainLoopBridge({ ...tools, fileReadScope: codex ? fileReadScope : undefined }, signal,
    event => {
      events.push(event);
      return recorder?.(event);
    }, () => { terminalRefusals++; });
  t.after(async () => {
    try { await bridge.close(); }
    finally { files.close(); rmSync(directory, { recursive: true, force: true }); }
  });
  async function call(name, args = {}) {
    const response = await fetch(bridge.url, { method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: "PRIVATE_DIRECTORY_REQUEST", method: "tools/call", params: { name, arguments: args } }) });
    assert.equal(response.status, 200);
    const reply = await response.json();
    return reply.error ? { error: reply.error } : { value: JSON.parse(reply.result.content[0].text) };
  }
  return { call, root, scratch, agents, reportDirectory, report, denied, events, calls, server, terminalRefusals: () => terminalRefusals,
    list: (target, args = {}) => call("role_file_list", { path: target, ...args }),
    refusals: () => events.filter(event => event.event === "tool-refused") };
}

function fields(directoryStage, directoryArea, directoryPage) {
  return { event: "tool-refused", name: "role_file_list", rpcCode: -32004, reason: "path-missing",
    directoryStage, directoryArea, directoryPage };
}

it("records one safe refusal for the absent report directory and keeps the same cycle usable for the report", async t => {
  const f = await fixture(t);
  await f.call("pipeline_next");
  const absent = await f.call("role_file_read", { path: f.report });
  assert.equal(absent.value.exists, false);
  assert.equal(existsSync(f.reportDirectory), false);

  const rejected = await f.list(f.reportDirectory);
  assert.equal(rejected.error.code, -32004);
  assert.match(rejected.error.message, /confirmed permitted absolute directory/i);
  assert.match(rejected.error.message, /nextOffset/);
  assert.match(rejected.error.message, /required input/i);
  assert.doesNotMatch(rejected.error.message, /expectedHash|null|role_file_write|PRIVATE_DIRECTORY_/);
  assert.deepEqual(f.refusals(), [fields("accept", "acceptance-parent", "first")]);
  assert.deepEqual(f.calls, [{}, { key: item }]);
  assert.equal(existsSync(f.reportDirectory), false);

  assert.deepEqual((await f.list(f.agents)).value.entries, []);
  const content = "PRIVATE_DIRECTORY_REPORT_BODY";
  const write = await f.call("role_file_write", { path: f.report, content, expectedHash: null });
  assert.match(write.value.hash, /^[a-f0-9]{64}$/);
  assert.equal(readFileSync(f.report, "utf8"), content);
  assert.deepEqual((await f.list(f.reportDirectory)).value.entries, [{ path: f.report, type: "file" }]);
  assert.equal(f.terminalRefusals(), 0);
  assert.deepEqual(f.refusals(), [fields("accept", "acceptance-parent", "first")]);
  assert.deepEqual(f.events.filter(event => event.event === "file-read-diagnostic").map(event => event.outcome),
    ["expected-absence", "created-after-missing"]);
  assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_DIRECTORY_|[a-f0-9]{64}/);
});

it("distinguishes pathname areas and page positions without treating directory lookalikes as the report parent", async t => {
  const f = await fixture(t);
  await f.call("pipeline_next");
  const cases = [
    [path.join(f.reportDirectory, "child"), {}, "docs-agents", "first"],
    [path.join(f.agents, "Main-loop"), {}, "docs-agents", "first"],
    [path.join(f.agents, "other"), { offset: null }, "docs-agents", "first"],
    [path.join(f.root, "docs", "unrelated"), { offset: 200 }, "docs", "continuation"],
    [path.join(f.root, "other"), { offset: 1 }, "repository", "continuation"],
    [path.join(f.scratch, "other"), { offset: 0 }, "scratch", "first"],
    [f.reportDirectory + path.sep, {}, "other", "first"],
    [f.reportDirectory, { offset: 200 }, "acceptance-parent", "continuation"],
    [f.reportDirectory.split(path.sep).join("/"), {}, "acceptance-parent", "first"],
  ];
  for (const [target, args, area, page] of cases) {
    assert.equal((await f.list(target, args)).error.code, -32004);
    assert.deepEqual(f.refusals().at(-1), fields("accept", area, page));
  }
  if (process.platform === "win32") {
    const alternateRoot = path.join(path.dirname(f.root), "Repository", "docs", "agents", "main-loop");
    assert.equal((await f.list(alternateRoot)).error.code, -32004);
    assert.deepEqual(f.refusals().at(-1), fields("accept", "other", "first"));
  }
  assert.deepEqual(f.calls, [{}]);
  assert.equal(f.terminalRefusals(), 0);
  assert.equal(f.events.some(event => event.event === "file-read-diagnostic"), false);
});

it("uses the specific parent only for current acceptance evidence in this bridge", async t => {
  const f = await fixture(t);
  assert.equal((await f.list(f.reportDirectory)).error.code, -32004);
  assert.deepEqual(f.refusals().at(-1), fields("unknown", "main-loop-reports", "first"));
  f.server.overview = { ...approval, items: [advice, { ...advice, key: "OTHER" }] };
  await f.call("pipeline_next");
  assert.equal((await f.list(f.reportDirectory)).error.code, -32004);
  assert.deepEqual(f.refusals().at(-1), fields("unknown", "main-loop-reports", "first"));

  await f.call("pipeline_next", { key: item });
  assert.equal((await f.list(f.reportDirectory)).error.code, -32004);
  assert.deepEqual(f.refusals().at(-1), fields("accept", "acceptance-parent", "first"));
  f.server.board = { backlogItem: { key: item }, reports: [{ path: `docs/agents/main-loop/${item}.md` }] };
  await f.call("board_get", { key: item });
  assert.equal((await f.list(f.reportDirectory)).error.code, -32004);
  assert.deepEqual(f.refusals().at(-1), fields("accept", "main-loop-reports", "first"));
  f.server.next = { action: "dispatch", node: "doc-auditor#2", key: item };
  await f.call("pipeline_next", { key: item });
  assert.equal((await f.list(f.reportDirectory)).error.code, -32004);
  assert.deepEqual(f.refusals().at(-1), fields("doc-audit", "main-loop-reports", "first"));
  assert.deepEqual(f.calls, [{}, { key: item }, { key: item }]);

  const managed = await fixture(t, { managed: true });
  assert.equal((await managed.list(managed.reportDirectory)).error.code, -32004);
  assert.deepEqual(managed.refusals(), [fields("accept", "acceptance-parent", "first")]);
  assert.deepEqual(managed.calls, []);

  const wrong = await fixture(t, { scope: current => ({ ...current, acceptanceReport: path.join(current.root, "docs/agents/main-loop/OTHER.md") }) });
  await wrong.call("pipeline_next");
  assert.equal((await wrong.list(wrong.reportDirectory)).error.code, -32004);
  assert.deepEqual(wrong.refusals(), [fields("accept", "main-loop-reports", "first")]);

  const advanced = await fixture(t);
  await advanced.call("pipeline_next");
  const write = await advanced.call("role_file_write", { path: advanced.report, content: "new report", expectedHash: null });
  assert.equal(typeof write.value.hash, "string");
  rmSync(advanced.reportDirectory, { recursive: true });
  assert.equal((await advanced.list(advanced.reportDirectory)).error.code, -32004);
  assert.deepEqual(advanced.refusals(), [fields("accept", "main-loop-reports", "first")]);
});

it("omits directory metadata for untrusted scope while preserving the refusal and its recovery", async t => {
  for (const scope of [() => { throw new Error("PRIVATE_DIRECTORY_SCOPE"); },
    current => ({ ...current, agent: "PRIVATE_DIRECTORY_SCOPE" }),
    current => ({ ...current, root: "PRIVATE_DIRECTORY_SCOPE" })]) {
    const f = await fixture(t, { scope });
    await f.call("pipeline_next");
    assert.equal((await f.list(f.reportDirectory)).error.code, -32004);
    assert.deepEqual(f.refusals(), [{ event: "tool-refused", name: "role_file_list", rpcCode: -32004, reason: "path-missing" }]);
    assert.deepEqual((await f.list(f.agents)).value.entries, []);
    assert.equal(f.terminalRefusals(), 0);
    assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_DIRECTORY_/);
  }
});

it("withholds the Codex directory guidance for Claude and Git errors", async t => {
  const claude = await fixture(t, { codex: false });
  assert.match((await claude.list(claude.reportDirectory)).error.message, /expectedHash:null/);
  assert.deepEqual(claude.refusals(), [{ event: "tool-refused", name: "role_file_list", rpcCode: -32004, reason: "path-missing" }]);

  const error = new RoleGitPathMissingError();
  const git = await fixture(t, { failure() { throw error; } });
  assert.deepEqual((await git.list(git.reportDirectory)).error, { code: -32004, message: error.message });
  assert.deepEqual(git.refusals(), [{ event: "tool-refused", name: "role_file_list", rpcCode: -32004, reason: "path-missing" }]);

  const codex = await fixture(t);
  for (const [tool, args] of [["role_file_search", { path: codex.reportDirectory, text: "report" }],
    ["role_file_read", { path: codex.report }]]) {
    const refused = await codex.call(tool, args);
    assert.equal(refused.error.code, -32004);
    assert.match(refused.error.message, /expectedHash:null/);
    assert.equal(Object.hasOwn(codex.refusals().at(-1), "directoryArea"), false);
  }
});

it("logs no native error path when listing a child below a regular file", async t => {
  const f = await fixture(t);
  const blocker = path.join(f.root, "PRIVATE_DIRECTORY_BLOCKER"), child = path.join(blocker, "child");
  writeFileSync(blocker, "");
  const codes = [realpathSync.native, lstatSync].map(inspect => {
    try { inspect(child); }
    catch (error) { return error.code; }
    assert.fail("Native inspection unexpectedly found a child below a regular file");
  });
  if (process.platform !== "win32") assert.ok(codes.includes("ENOTDIR"));
  const missing = codes.every(code => code === "ENOENT");
  const refused = await f.list(child);
  assert.equal(refused.error.code, missing ? -32004 : -32000);
  assert.doesNotMatch(refused.error.message, /PRIVATE_DIRECTORY_/);
  assert.deepEqual(f.refusals(), [missing ? fields("unknown", "repository", "first")
    : { event: "tool-refused", name: "role_file_list", rpcCode: -32000, reason: "unclassified" }]);
  assert.equal(f.terminalRefusals(), missing ? 0 : 1);
  assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_DIRECTORY_/);
});

it("records fixed reasons for both clients and preserves refusal when diagnostic handling fails", async t => {
  const native = new Error("ENOTDIR: PRIVATE_DIRECTORY_SYNTHETIC_PATH");
  native.code = "ENOTDIR";
  const hostile = new Error();
  Object.defineProperty(hostile, "message", { get() { throw new Error("PRIVATE_DIRECTORY_GETTER"); } });
  for (const [codex, error] of [[true, native], [false, native], [true, hostile]]) {
    const f = await fixture(t, { codex, failure() { throw error; }, recorder() { throw new Error("PRIVATE_DIRECTORY_RECORD"); } });
    const denied = await f.list(f.reportDirectory);
    assert.equal(denied.error.code, -32000);
    assert.doesNotMatch(denied.error.message, /PRIVATE_DIRECTORY_/);
    assert.deepEqual(f.refusals(), [{ event: "tool-refused", name: "role_file_list", rpcCode: -32000, reason: "unclassified" }]);
    assert.equal((await f.list(f.agents)).error.code, -32000);
    assert.equal(f.terminalRefusals(), 1);
    assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE_DIRECTORY_/);
  }
  const owner = await fixture(t, { failure() { throw new Error("PRIVATE_DIRECTORY_OWNERSHIP"); },
    recorder: async () => { throw new Error("PRIVATE_DIRECTORY_RECORD"); } });
  assert.equal((await owner.list(owner.reportDirectory)).error.code, -32000);
  assert.deepEqual(owner.refusals(), [{ event: "tool-refused", name: "role_file_list", rpcCode: -32000, reason: "unclassified" }]);
  assert.equal(owner.terminalRefusals(), 1);

  const permission = await fixture(t);
  assert.equal((await permission.list(permission.denied)).error.code, -32000);
  assert.deepEqual(permission.refusals(), [{ event: "tool-refused", name: "role_file_list", rpcCode: -32000, reason: "file-permission" }]);
  assert.equal(permission.terminalRefusals(), 1);

  const recoverable = await fixture(t, { recorder() { throw new Error("PRIVATE_DIRECTORY_RECORD"); } });
  assert.equal((await recoverable.list(recoverable.reportDirectory)).error.code, -32004);
  assert.deepEqual((await recoverable.list(recoverable.agents)).value.entries, []);
  assert.equal(recoverable.terminalRefusals(), 0);
});
