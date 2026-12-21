import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { installReadyFixture } from "../../tests/plugin/template-fixture.mjs";
import { runnerHost } from "./runner-client.mjs";

it("publishes each client's catalog with only the optional version header on approved local calls", async t => {
  const catalogUrl = new URL("./model-catalog.mjs", import.meta.url).href;
  const inventory = JSON.stringify([{ value: "fixture-claude", resolvedModel: "fixture-claude-model" }]);
  const modules = new Map([
    ["node:child_process", `export function execFileSync(_executable, _args, { input }) {
      return JSON.stringify({ type: "control_response", response: { request_id: JSON.parse(input).request_id,
        subtype: "success", response: { models: ${inventory} } } });
    }`],
    ["./model-process.mjs", 'export const claudeExecutable = () => "fixture-claude";'],
    ["./model-transport.mjs", 'export const discoverCodexModels = async () => ["fixture-codex"]; export const claudeModelEnvironment = () => ({}); export const checkCodexApiLogin = async () => "fixture";'],
    ["./local-session.mjs", "export const gitRoot = root => ({ root });"],
  ]);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const source = context.parentURL === catalogUrl && modules.get(specifier);
      return source ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true } : nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { syncModelCatalog } = await import(catalogUrl);
  const initial = process.env.STAGEKEEPER_LOCAL_OPERATIONS;
  t.after(() => {
    if (initial === undefined) delete process.env.STAGEKEEPER_LOCAL_OPERATIONS;
    else process.env.STAGEKEEPER_LOCAL_OPERATIONS = initial;
  });

  const root = mkdtempSync(join(realpathSync(tmpdir()), "stagekeeper-catalog-test-"));
  t.after(() => rmSync(root, { recursive: true }));
  writeFileSync(join(root, "harness.json"), JSON.stringify({ version: 1,
    project: { owner: "repo-owner", repo: "repo", branch: "main", slug: "fixture" },
    workspaces: [{ id: "app", path: ".", agent: "dev", verify: ["npm test"] }] }));
  writeFileSync(join(root, "CLAUDE.md"), "<!-- harness:runbook:start -->\nFixture runbook\n<!-- harness:runbook:end -->\n");
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return Response.json({ ok: true });
  });

  const token = "hu_" + "a".repeat(43);
  for (const [enabled, server, effective, selected] of [
    ["1", "http://127.0.0.1:4000", "http://127.0.0.1:4000", true],
    ["0", "http://127.0.0.1:4000", "http://127.0.0.1:4000", false],
    ["1", "http://127.1:4000", "http://127.0.0.1:4000", false],
    ["1", "https://example.test", "https://example.test", false],
  ]) {
    process.env.STAGEKEEPER_LOCAL_OPERATIONS = enabled;
    for (const client of ["claude", "codex"]) {
      installReadyFixture(root, client);
      const catalog = { host: runnerHost(), client,
        ...(client === "codex" ? { models: ["fixture-codex"], aliases: {} }
          : { models: ["fixture-claude", "fixture-claude-model"], aliases: { "fixture-claude": "fixture-claude-model" } }) };

      assert.deepEqual(await syncModelCatalog({ root, client, connection: { server, token } }), { event: "models-synced", ...catalog });

      const { url, init } = calls.shift();
      const version = JSON.parse(readFileSync(new URL(`../.${client}-plugin/plugin.json`, import.meta.url), "utf8")).version;
      assert.equal(url, effective + "/api/runner/models");
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      assert.deepEqual(init.headers, { "Content-Type": "application/json", Authorization: `Bearer ${token}`,
        ...(selected ? { "X-Stagekeeper-Plugin-Version": version } : {}) });
      assert.deepEqual(JSON.parse(init.body), { project: "fixture", catalog });
    }
  }
  assert.deepEqual(await syncModelCatalog({ root, client: "codex", "check-api-login": true }), { event: "codex-login-checked", accountType: "fixture" });
  assert.deepEqual(calls, []);
});
