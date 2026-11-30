import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { installReadyFixture } from "../../tests/plugin/template-fixture.mjs";
import { verifierPackage } from "../runtime/codex-agent.mjs";
import { supportsManagedModelHost } from "../runtime/codex-platform.mjs";
import { childEnvironment } from "../runtime/codex-server.mjs";
import { gitRoot, readState, recordedChildren, requestStop, releaseSession, startSession, stateFiles } from "../runtime/local-session.mjs";

const runtime = process.env.STAGEKEEPER_MANAGED_TEST_RUNTIME ??
  (process.platform === "darwin" && process.env.STAGEKEEPER_MACOS_RUNTIME_REQUIRED === "1"
    ? fileURLToPath(new URL("../runtime/macos/node", import.meta.url)) : undefined);
const domain = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition"];

function installFixtureClient(directory) {
  const source = new URL("../../tests/plugin/model-client-fixture.mjs", import.meta.url).href;
  const wrapper = `#!/usr/bin/env node
if (process.argv.includes("--version")) { console.log("codex-cli 1.0.0"); }
else { process.argv.splice(2, 0, "codex"); import(${JSON.stringify(source)}); }
`;
  mkdirSync(directory);
  if (process.platform === "win32") {
    const packageRoot = path.join(directory, "node_modules/@openai/codex");
    mkdirSync(path.join(packageRoot, "bin"), { recursive: true });
    writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({ name: "@openai/codex", bin: { codex: "bin/codex.js" } }));
    writeFileSync(path.join(packageRoot, "bin/codex.js"), wrapper);
    writeFileSync(path.join(directory, "codex.cmd"), '@node "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  } else {
    writeFileSync(path.join(directory, "codex"), wrapper, { mode: 0o755 });
  }
}

it("runs the Codex fixture and a native snapshot command through the installed managed-step launcher", {
  skip: !runtime || !supportsManagedModelHost(), timeout: 300000,
}, async t => {
  const windows = process.platform === "win32";
  const base = mkdtempSync(path.join(realpathSync.native(tmpdir()), "stagekeeper managed bundle "));
  let server, files, session;
  t.after(async () => {
    if (server?.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (session) {
      await requestStop(files, session);
      assert.equal((await releaseSession(files, session)).event, "released");
    }
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  });
  const bundle = path.join(base, "package"), root = path.join(base, "repo"), bin = path.join(base, "client");
  const pack = windows ? (await import("../../scripts/windows/package-windows-plugin.mjs")).packageWindowsPlugin
    : (await import("../../scripts/macos/package-plugin.mjs")).packageMacosPlugin;
  pack({ output: bundle, runtimeDirectory: runtime });
  installFixtureClient(bin);
  const config = JSON.stringify({ version: 1, language: "en", project: { name: "fixture", slug: "fixture", owner: "fixture", repo: "fixture", branch: "main" },
    workspaces: [{ id: "app", path: ".", agent: "app-dev", verify: ["npm test"] }] });
  mkdirSync(path.join(root, "docs/harness"), { recursive: true });
  writeFileSync(path.join(root, "harness.json"), config);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "fixture", scripts: { test: "node verify.cjs" } }));
  writeFileSync(path.join(root, "verify.cjs"), 'console.log("MANAGED_BUNDLE_READY");');
  const verifier = verifierPackage(path.join(bundle, "codex/skills/reconciling-proposals-with-codebase"));
  writeFileSync(path.join(root, "docs/harness/codex-package.json"), JSON.stringify({ client: "codex", protocol: "harness-runtime-v1", runbook: "a".repeat(12), verifier }));
  writeFileSync(path.join(root, "docs/harness/codex-runbook.md"), "Use the server-selected model and the snapshot check.");
  installReadyFixture(root, "codex");
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main"); git("add", "."); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Initialize test");
  const target = { client: "codex", model: "fixture-codex" };
  const modelTarget = { protocol: "role-models-v1", kind: "item", key: "ITEM-01", agent: null,
    entry: { runId: randomUUID(), entryId: randomUUID(), slotId: "accept" }, role: target, owner: target };
  const token = "hs_" + randomBytes(32).toString("base64url");
  let active = false, boardRead = false, finished = false;
  function reply(method, params) {
    if (method === "tools/list") return { tools: domain.map(name => ({ name, inputSchema: { type: "object", properties: {} } })) };
    assert.equal(method, "tools/call");
    const args = params.arguments, control = args.modelControl;
    let value;
    if (params.name === "board_get") {
      assert.ok(active); assert.equal(args.key, "ITEM-01"); boardRead = true; value = { status: "done" };
    } else {
      assert.equal(params.name, "pipeline_next");
      switch (control.action) {
        case "advice": value = { key: "ITEM-01", action: boardRead ? "done" : "accept", ...(!boardRead && { modelTarget }),
          runtime: { client: "codex", protocol: "harness-runtime-v1" }, templateProtocol: "template-release-v1" }; break;
        case "reserve": assert.equal(control.actor, "main-loop"); value = { state: "reserved", target }; break;
        case "activate": assert.equal(control.observedModel, target.model); active = true; value = { state: "running" }; break;
        case "check": assert.ok(active); value = { state: "running" }; break;
        case "finish": assert.ok(boardRead); assert.equal(control.state, "done"); finished = true; value = { state: "done" }; break;
        default: assert.fail("Unexpected model control operation");
      }
    }
    return { content: [{ type: "text", text: JSON.stringify(value) }] };
  }
  let refused;
  server = createServer(async (request, response) => {
    try {
      assert.ok(request.headers.authorization === "Bearer " + token);
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const { id, method, params } = JSON.parse(Buffer.concat(chunks));
      const result = reply(method, params);
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    } catch (error) { refused = error; response.writeHead(400).end(); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const url = "http://127.0.0.1:" + server.address().port, hash = text => createHash("sha256").update(text).digest("hex");
  const checkout = gitRoot(root);
  files = stateFiles(checkout.directory);
  const binding = { root: checkout.root, server: url, project: "fixture", tokenHash: hash(token), configHash: hash(config) };
  ({ session } = await startSession(files, binding, { client: "codex", commit: false, propose: false }));
  const env = { ...childEnvironment(), HARNESS_TOKEN: token, HARNESS_SERVER: url };
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === "PATH");
  env[pathKey] = bin + path.delimiter + env[pathKey];
  const args = ["managed-step", "--client", "codex", "--session", session, "--root", root, "--key", "ITEM-01"];
  const launcher = windows ? path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe") : path.join(bundle, "bin/harness");
  const prefix = windows ? ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(bundle, "bin/harness.ps1")] : [];
  try {
    const { stdout } = await promisify(execFile)(launcher, [...prefix, ...args], { cwd: root, env, timeout: 240000, windowsHide: true });
    assert.deepEqual(JSON.parse(stdout.trim()), { event: "model-step", runId: modelTarget.entry.runId, model: target.model });
    assert.ok(finished);
    assert.deepEqual(recordedChildren(readState(files).lock), []);
  } catch (error) { throw refused ?? error; }
});
