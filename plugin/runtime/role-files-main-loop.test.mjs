import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { createRoleFiles, readPathForm, RoleFileInputError } from "./role-files.mjs";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(tmpdir()), "harness-main-file-read-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const relative = "docs/harness/codex-runbook.md";
  const runbook = path.join(root, relative);
  const denied = path.join(root, "denied.md");
  fs.mkdirSync(path.dirname(runbook), { recursive: true });
  fs.writeFileSync(runbook, "installed runbook\n");
  fs.writeFileSync(denied, "protected contents\n");
  return { relative, runbook, denied, filesystem: { ":root": "deny", [root]: "write", [denied]: "deny" } };
}

async function listen(t, files, onRefusal) {
  const bridge = await createMainLoopBridge(files, new AbortController().signal, undefined, onRefusal);
  t.after(async () => { await bridge.close(); files.close(); });
  return async (method, params) => {
    const response = await fetch(bridge.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    return response.json();
  };
}

it("corrects an ordinary relative file read in the same main-loop bridge without probing the file", async t => {
  const f = fixture(t);
  const files = createRoleFiles(f.filesystem, "main-loop", { correctReadPath: true });
  let refusals = 0;
  const request = await listen(t, files, () => { refusals++; });

  const resolve = t.mock.method(fs.realpathSync, "native");
  const open = t.mock.method(fs, "openSync");
  const stat = t.mock.method(fs, "lstatSync");
  syncBuiltinESMExports();
  let missing, relative;
  try {
    missing = await request("tools/call", { name: "role_file_read", arguments: {} });
    relative = await request("tools/call", { name: "role_file_read", arguments: { path: f.relative } });
    assert.equal(resolve.mock.callCount(), 0);
    assert.equal(open.mock.callCount(), 0);
    assert.equal(stat.mock.callCount(), 0);
  } finally {
    resolve.mock.restore();
    open.mock.restore();
    stat.mock.restore();
    syncBuiltinESMExports();
  }

  assert.equal(missing.error.code, -32602);
  assert.match(missing.error.message, /required fields/);
  assert.deepEqual(relative.error, {
    code: -32602,
    message: "Use the permitted absolute file path and retry role_file_read. Use repository-relative paths for resident_commit.",
  });
  assert.equal(refusals, 0);
  assert.equal(fs.readFileSync(f.runbook, "utf8"), "installed runbook\n");

  const inventory = await request("tools/list");
  const readTool = inventory.result.tools.find(tool => tool.name === "role_file_read");
  assert.match(readTool.inputSchema.properties.path.description, /absolute path/i);
  assert.match(readTool.inputSchema.properties.path.description, /resident_commit.*repository-relative/);
  const corrected = await request("tools/call", { name: "role_file_read", arguments: { path: f.runbook } });
  assert.equal(JSON.parse(corrected.result.content[0].text).text, "installed runbook\n");
});

it("stops the main-loop bridge after invalid path forms, permissions and aliases", async t => {
  const f = fixture(t);
  const hardlink = path.join(path.dirname(f.runbook), "linked-runbook.md");
  fs.linkSync(f.denied, hardlink);
  const cases = [
    ["upward traversal", "../outside.md"],
    ["nested upward traversal", "docs/../outside.md"],
    ["drive-relative", "C:runbook.md"],
    ["drive-absolute", "C:\\runbook.md"],
    ["Windows rooted", "\\runbook.md"],
    ["UNC", "\\\\server\\share\\runbook.md"],
    ["device", "\\\\?\\C:\\runbook.md"],
    ["reserved device name", "docs/CONIN$.txt"],
    ["alternate stream", "docs/runbook.md:stream"],
    ["control character", "docs/runbook\n.md"],
    ["too long", "a".repeat(4097)],
    ["empty", ""],
    ["extra separator", "docs//runbook.md"],
    ["dot segment", "./runbook.md"],
    ["non-string", null],
    ["denied absolute", f.denied],
    ["hard link", hardlink],
  ];

  for (const [label, target] of cases) await t.test(label, async s => {
    let refusals = 0;
    const files = createRoleFiles(f.filesystem, "main-loop", { correctReadPath: true });
    const request = await listen(s, files, () => { refusals++; });
    const denied = await request("tools/call", { name: "role_file_read", arguments: { path: target } });
    assert.equal(denied.error.code, -32000);
    assert.equal(refusals, 1);
    const corrected = await request("tools/call", { name: "role_file_read", arguments: { path: f.runbook } });
    assert.equal(corrected.error.code, -32000);
  });
  assert.equal(fs.readFileSync(f.denied, "utf8"), "protected contents\n");
});

it("preserves relative-path refusals for non-read tools, other roles and default main-loop brokers", async t => {
  const f = fixture(t);
  const enabled = createRoleFiles(f.filesystem, "main-loop", { correctReadPath: true });
  const defaultMain = createRoleFiles(f.filesystem, "main-loop");
  const role = createRoleFiles(f.filesystem, "dev", { correctReadPath: true });
  t.after(() => { enabled.close(); defaultMain.close(); role.close(); });
  function isPathRefusal(error) {
    return !(error instanceof RoleFileInputError) && error.message === "Absolute file path required";
  }

  assert.throws(() => enabled.call("role_file_write", { path: f.relative, content: "overwrite", expectedHash: null }), isPathRefusal);
  assert.throws(() => enabled.call("role_file_list", { path: "docs/harness" }), isPathRefusal);
  assert.throws(() => enabled.call("role_file_search", { path: "docs/harness", text: "runbook" }), isPathRefusal);
  assert.throws(() => defaultMain.call("role_file_read", { path: f.relative }), isPathRefusal);
  assert.throws(() => role.call("role_file_read", { path: f.relative }), isPathRefusal);
  assert.throws(() => enabled.resolveRead(f.relative), isPathRefusal);
  for (const broker of [defaultMain, role]) {
    const readTool = broker.tools.find(tool => tool.name === "role_file_read");
    assert.deepEqual(readTool.inputSchema.properties.path, { type: "string" });
  }
  assert.equal(fs.readFileSync(f.runbook, "utf8"), "installed runbook\n");
});

it("publishes directory discovery guidance only on the Codex main-loop list tool", async t => {
  const f = fixture(t);
  const codex = createRoleFiles(f.filesystem, "main-loop", { correctReadPath: true });
  const claude = createRoleFiles(f.filesystem, "main-loop");
  const role = createRoleFiles(f.filesystem, "dev", { correctReadPath: true });
  t.after(() => { claude.close(); role.close(); });
  const request = await listen(t, codex);
  const inventory = (await request("tools/list")).result.tools;
  const list = inventory.find(tool => tool.name === "role_file_list");
  const claudeList = claude.tools.find(tool => tool.name === "role_file_list");
  const roleList = role.tools.find(tool => tool.name === "role_file_list");

  assert.match(list.description, /For working-tree files, read supplied file paths directly with role_file_read/);
  assert.match(list.description, /confirmed permitted absolute directory/);
  assert.match(list.description, /returned paths with type "directory"/);
  assert.match(list.description, /Follow a non-null nextOffset, even when skipped is nonzero or incomplete is true/);
  assert.match(list.description, /report any required input you cannot verify/);
  assert.match(list.description, /When preparing to write the acceptance report, skip listing or creating its parent/);
  assert.deepEqual({ ...list, description: claudeList.description }, claudeList);
  assert.deepEqual(roleList, claudeList);
  assert.doesNotMatch(claudeList.description, /confirmed permitted absolute directory/);
  for (const name of ["role_file_search", "role_file_write"]) {
    assert.deepEqual(inventory.find(tool => tool.name === name), claude.tools.find(tool => tool.name === name));
  }
});

it("paginates sorted directory entries after a missing lookup, even with a skipped entry", async t => {
  const f = fixture(t);
  const root = path.dirname(f.denied);
  const folder = path.join(root, "browse");
  const child = path.join(folder, "a-directory");
  const hidden = path.join(folder, "hidden");
  fs.mkdirSync(child, { recursive: true });
  fs.writeFileSync(hidden, "denied");
  fs.linkSync(f.denied, path.join(folder, "linked-entry"));
  const leaves = Array.from({ length: 200 }, (_, index) => path.join(folder, `entry-${String(index).padStart(3, "0")}`));
  for (const leaf of leaves.toReversed()) fs.writeFileSync(leaf, "");
  const files = createRoleFiles({ ...f.filesystem, [hidden]: "deny" }, "main-loop", { correctReadPath: true });
  const request = await listen(t, files);
  const list = args => request("tools/call", { name: "role_file_list", arguments: args });

  assert.equal((await list({ path: path.join(folder, "missing") })).error.code, -32004);
  assert.equal((await list({ path: folder, offset: -1 })).error.code, -32602);
  const firstPage = JSON.parse((await list({ path: folder })).result.content[0].text);
  assert.deepEqual(firstPage, {
    entries: [{ path: child, type: "directory" }, ...leaves.slice(0, -1).map(leaf => ({ path: leaf, type: "file" }))],
    skipped: 1, incomplete: true, nextOffset: 200,
  });
  const secondPage = JSON.parse((await list({ path: folder, offset: firstPage.nextOffset })).result.content[0].text);
  assert.deepEqual(secondPage, {
    entries: [{ path: leaves.at(-1), type: "file" }],
    skipped: 1, incomplete: true, nextOffset: null,
  });
  const discovered = JSON.parse((await list({ path: firstPage.entries[0].path })).result.content[0].text);
  assert.deepEqual(discovered, { entries: [], skipped: 0, incomplete: false, nextOffset: null });
  assert.equal((await list({ path: hidden })).error.code, -32000);
});

it("classifies a supplied path's form without deciding its permissions", () => {
  const cases = [
    [42, "non-string"],
    ["a".repeat(4097), "too-long"],
    ["src/line\u007fbreak.md", "control"],
    [path.resolve("missing.md"), "absolute"],
    ["src/[slug]/검증 계획.md", "relative"],
    [".github/workflows/check.yml", "relative"],
    ["docs/file.md/", "ambiguous"],
    ["docs/directory. /file.md", "ambiguous"],
    ["docs/COM¹.log", "ambiguous"],
    ["~/README.md", "ambiguous"],
    ["%USERPROFILE%/README.md", "ambiguous"],
  ];
  for (const [value, form] of cases) assert.equal(readPathForm(value), form);
});
