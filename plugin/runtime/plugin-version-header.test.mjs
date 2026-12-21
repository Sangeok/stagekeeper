import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { it } from "node:test";
import { callTool, connectionInput } from "./mcp-client.mjs";
import { runnerCall } from "./runner-client.mjs";
import { requestRunnerCredential } from "./runner-credential.mjs";
import { installReadyFixture } from "../../tests/plugin/template-fixture.mjs";

const header = "X-Stagekeeper-Plugin-Version";
const flag = "STAGEKEEPER_LOCAL_OPERATIONS";

function versionOf(client) {
  return JSON.parse(readFileSync(new URL(`../.${client}-plugin/plugin.json`, import.meta.url), "utf8")).version;
}

function matchingManifestVersion() {
  const claude = versionOf("claude");
  return claude === versionOf("codex") ? claude : null;
}

function restoreFlag(t) {
  const initial = process.env[flag];
  t.after(() => {
    if (initial === undefined) delete process.env[flag];
    else process.env[flag] = initial;
  });
}

it("adds the installed client version to only opt-in loopback MCP and runner calls, preserving both request and response contracts", async t => {
  restoreFlag(t);
  const requests = [];
  const mockFetch = t.mock.method(globalThis, "fetch", async (url, request) => {
    const body = JSON.parse(request.body);
    requests.push({ url, request, body });
    if (url.endsWith("/api/mcp")) {
      const result = { content: [{ type: "text", text: JSON.stringify([{ key: "K" }]) }] };
      return new Response(`data: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result })}\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    }
    return Response.json({ ok: true });
  });

  const cases = [
    [undefined, "http://127.0.0.1:3000", "codex", null],
    ["0", "http://127.0.0.1:3000", "claude", null],
    ["true", "http://localhost:3000", "claude", null],
    ["1", "http://127.0.0.1:3000", "codex", "codex"],
    ["1", "http://localhost:3000", undefined, "matched"],
    ["1", "http://[::1]:3000", "claude", "claude"],
    ["1", "http://localhost:3000/stagekeeper", "codex", "codex"],
    ["1", "http://example.test:3000", "codex", null],
    ["1", "https://127.0.0.1:3000", "codex", null],
    ["1", "http://127.0.0.1.example.test:3000", "codex", null],
    ["1", "http://127.0.0.1:3000@example.test", "codex", null],
    ["1", "http://127.1:3000", "codex", null],
    ["1", "http://127.0.0.1:65536", "codex", null],
    ["1", "http://localhost:3000#fragment", "codex", null],
  ];

  for (const [enabled, server, client, manifest] of cases) {
    if (enabled === undefined) delete process.env[flag];
    else process.env[flag] = enabled;
    const input = { server, client, token: "fixture-token", config: { project: { slug: "fixture" } } };
    const expected = manifest === "matched" ? matchingManifestVersion() : manifest ? versionOf(manifest) : null;

    assert.deepEqual(await callTool(input, "board_list", { open: true }), [{ key: "K" }]);
    assert.deepEqual(await runnerCall({ server, client, token: input.token, project: "fixture" }, { op: "stop", session: "example-session" }),
      { kind: "ok", paused: false, stop: null });

    const [mcp, runner] = requests.splice(0);
    for (const [call, endpoint, accept] of [[mcp, "mcp", "application/json, text/event-stream"], [runner, "runner", "application/json"]]) {
      assert.equal(call.url, `${server}/api/${endpoint}`);
      assert.equal(call.request.method, "POST");
      assert.equal(call.request.redirect, "manual");
      assert.deepEqual(call.request.headers, {
        "Content-Type": "application/json", Accept: accept, Authorization: "Bearer fixture-token",
        ...(expected === null ? {} : { [header]: expected }),
      });
    }
    assert.equal(typeof mcp.body.id, "string");
    assert.deepEqual(mcp.body, { jsonrpc: "2.0", id: mcp.body.id, method: "tools/call",
      params: { name: "board_list", arguments: { open: true, project: "fixture" } } });
    assert.deepEqual(runner.body, { op: "stop", session: "example-session", project: "fixture",
      ...(client === "codex" ? { client: "codex" } : {}) });
  }
  assert.equal(mockFetch.mock.callCount(), 2 * cases.length);
});

it("reads the matching declaration next to an installed runtime and omits absent or malformed versions", async t => {
  restoreFlag(t);
  process.env[flag] = "1";
  const root = mkdtempSync(join(tmpdir(), "stagekeeper-plugin-version-"));
  t.after(() => rmSync(root, { recursive: true }));
  for (const folder of ["runtime", ".codex-plugin", ".claude-plugin"]) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  const runtime = join(root, "runtime/plugin-version-header.mjs");
  copyFileSync(new URL("./plugin-version-header.mjs", import.meta.url), runtime);
  const { pluginVersionHeader } = await import(pathToFileURL(runtime).href);
  const codex = join(root, ".codex-plugin/plugin.json");
  const claude = join(root, ".claude-plugin/plugin.json");
  const local = "http://127.0.0.1:3000";

  writeFileSync(claude, '{ "version": "0.6.33" }');
  assert.deepEqual(pluginVersionHeader(local, "codex"), {});
  assert.deepEqual(pluginVersionHeader(local), { [header]: "0.6.33" });
  writeFileSync(codex, '{ "version": "123.4.56" }');
  assert.deepEqual(pluginVersionHeader(local, "codex"), { [header]: "123.4.56" });
  assert.deepEqual(pluginVersionHeader(local, "claude"), { [header]: "0.6.33" });
  assert.deepEqual(pluginVersionHeader(local), {});
  assert.deepEqual(pluginVersionHeader(local, "unknown"), {});
  writeFileSync(codex, '{ "version": "0.6.33" }');
  assert.deepEqual(pluginVersionHeader(local), { [header]: "0.6.33" });

  for (const invalid of ["{}", "unparseable", "null", '{"version":1}', '{"version":"0.6.35-preview"}',
    '{"version":"1234.5.6"}', '{"version":"0.6.35\\n"}', '{"version":"fixture value"}']) {
    writeFileSync(codex, invalid);
    assert.deepEqual(pluginVersionHeader(local, "codex"), {}, invalid);
    assert.deepEqual(pluginVersionHeader(local), {}, invalid);
  }
  rmSync(claude);
  writeFileSync(codex, '{ "version": "0.6.34" }');
  assert.deepEqual(pluginVersionHeader(local), { [header]: "0.6.34" });
  rmSync(codex);
  assert.deepEqual(pluginVersionHeader(local), {});
});

it("preserves the configured address provenance across normalization and never changes MCP or runner credential inputs", async t => {
  restoreFlag(t);
  process.env[flag] = "1";
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stagekeeper-test-connection-"));
  t.after(() => rmSync(root, { recursive: true }));
  writeFileSync(join(root, "harness.json"), JSON.stringify({ version: 1,
    project: { owner: "repo-owner", repo: "repo", branch: "main", slug: "fixture" },
    workspaces: [{ id: "app", path: ".", agent: "dev", verify: ["npm test"] }] }));
  installReadyFixture(root, "codex");
  const token = "hu_" + "a".repeat(43);
  const credential = { token: "hu_" + "b".repeat(43), expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, init });
    if (url.endsWith("/api/runner/credential")) return Response.json(credential);
    const { id } = JSON.parse(init.body);
    return Response.json({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "[]" }] } });
  });

  for (const [configured, effective, explicit] of [
    ["http://127.0.0.1:3000/api/mcp", "http://127.0.0.1:3000", true],
    ["http://127.1:3000/api/mcp", "http://127.0.0.1:3000", false],
    ["https://stagekeeper.example/api/mcp", "https://stagekeeper.example", false],
  ]) {
    const input = connectionInput(root, { client: "codex", connection: { token, server: configured } });
    assert.equal(input.server, effective);
    assert.equal(input.explicitLoopbackServer, explicit);
    assert.equal(input.binding.server, effective);
    assert.equal(input.binding.project, "fixture");
    assert.deepEqual(await callTool(input, "board_list"), []);
    assert.deepEqual(await requestRunnerCredential(input), credential);

    const [mcp, issue] = requests.splice(0);
    assert.equal(mcp.url, effective + "/api/mcp");
    assert.equal(mcp.init.headers[header], explicit ? versionOf("codex") : undefined);
    assert.deepEqual(JSON.parse(mcp.init.body).params, { name: "board_list", arguments: { project: "fixture" } });
    assert.equal(issue.url, effective + "/api/runner/credential");
    assert.equal(issue.init.method, "POST");
    assert.equal(issue.init.redirect, "error");
    assert.equal(issue.init.body, undefined);
    const issuedVersion = explicit ? matchingManifestVersion() : null;
    assert.deepEqual(issue.init.headers, { Accept: "application/json", Authorization: `Bearer ${token}`,
      ...(issuedVersion ? { [header]: issuedVersion } : {}) });
  }
});
