import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { it } from "node:test";
import { assertGeneratedAgents, connectedDevice, containsSecret, helperCommand, summarize, usesTemplateReleases } from "./client-init-smoke-steps.mjs";

const currentPlugin = fileURLToPath(new URL("../../../plugin/", import.meta.url));
const freeAgents = ["app-dev", "pm", "feature-scout", "work-assigner", "work-discoverer"];

function fixture(t, agents) {
  const root = mkdtempSync(join(tmpdir(), "stagekeeper-smoke-agents-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, ".claude", "agents");
  mkdirSync(directory, { recursive: true });
  for (const agent of agents) writeFileSync(join(directory, `${agent}.md`), `# ${agent}\n`);
  return root;
}

it("checks the previous plugin's own roles before requiring new roles after an update", async t => {
  const repo = fixture(t, ["app-dev", "pm", "feature-scout"]);
  const previousPlugin = join(repo, "previous-plugin");
  mkdirSync(join(previousPlugin, "lib", "plans"), { recursive: true });
  writeFileSync(join(previousPlugin, "lib", "plans", "entitlement.mjs"), 'export const limitsFor = () => ({ agents: ["pm", "feature-scout"] });\n');
  await assertGeneratedAgents(previousPlugin, repo, "free", ["app-dev"]);
  await assert.rejects(assertGeneratedAgents(currentPlugin, repo, "free", ["app-dev"]), /missing \[work-assigner.md, work-discoverer.md\]/);
  for (const agent of ["work-assigner", "work-discoverer"]) writeFileSync(join(repo, ".claude", "agents", `${agent}.md`), `# ${agent}\n`);
  await assertGeneratedAgents(currentPlugin, repo, "free", ["app-dev"]);
});

it("accepts the current Pro roles and rejects them for Free", async t => {
  const repo = fixture(t, [...freeAgents, "plan-verifier", "doc-auditor", "qa-verifier", "impl-verifier"]);
  await assertGeneratedAgents(currentPlugin, repo, "pro", ["app-dev"]);
  await assert.rejects(assertGeneratedAgents(currentPlugin, repo, "free", ["app-dev"]), /unexpected \[doc-auditor.md, impl-verifier.md, plan-verifier.md, qa-verifier.md\]/);
});

it("rejects the wrong role even when the generated file count matches", async t => {
  const repo = fixture(t, ["app-dev", "pm", "feature-scout", "work-assigner", "unknown-role"]);
  await assert.rejects(assertGeneratedAgents(currentPlugin, repo, "free", ["app-dev"]), /missing \[work-discoverer.md\], unexpected \[unknown-role.md\]/);
});

it("runs the helper through the launcher on Windows and through node elsewhere, as the init skill says", () => {
  assert.deepEqual(helperCommand("win32", "C:/p", "init", ["--dry-run"]), {
    file: "powershell.exe",
    args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join("C:/p", "bin", "harness.ps1"), "init", "--dry-run"],
  });
  assert.deepEqual(helperCommand("darwin", "/p", "init", ["--dry-run"]), { file: "node", args: [join("/p", "bin", "harness-init.mjs"), "--dry-run"] });
});

it("accepts a device check only when it reports a connection to the smoke server made with the smoke's own HARNESS_TOKEN", () => {
  const server = "http://127.0.0.1:45000";
  const line = (fields) => JSON.stringify({ state: "connected", device: { name: "e2e smoke", os: "other" }, server, source: "env", ...fields });

  assert.deepEqual(connectedDevice(`${line({})}\n`, server), { name: "e2e smoke", os: "other" });
  assert.deepEqual(connectedDevice(`launcher note\r\n${line({})}\r\n`, `${server}/`), { name: "e2e smoke", os: "other" });
  assert.throws(() => connectedDevice(line({ state: "disconnected", reason: "revoked" }), server), /did not report a connected device/);
  assert.throws(() => connectedDevice(line({ server: "https://stagekeeper.dev" }), server), /another server/);
  assert.throws(() => connectedDevice(line({ source: "store" }), server), /saved connection/);
  assert.throws(() => connectedDevice(line({ device: { name: "", os: "other" } }), server), /no device/);
  assert.throws(() => connectedDevice("", server), /did not report a connected device/);
});

it("keeps only allowed summary fields and never a token", () => {
  const token = "hu_" + "x".repeat(43);
  const summary = summarize({ client: "claude", os: "windows-2022", scenario: "new-user", note: token, output: `Bearer ${token}` });
  assert.equal(JSON.stringify(summary).includes(token), false) ;
  assert.equal("output" in summary, false);
});

it("carries the client, system and plugin versions into the summary only when they are plain versions", () => {
  const summary = summarize({ client: "claude", os: "win32-x64", clientVersion: "2.1.322", osVersion: "10.0.20348", pluginVersion: "0.6.14" });
  assert.deepEqual(
    { clientVersion: summary.clientVersion, osVersion: summary.osVersion, pluginVersion: summary.pluginVersion },
    { clientVersion: "2.1.322", osVersion: "10.0.20348", pluginVersion: "0.6.14" },
  );

  const dropped = summarize({ client: "claude", clientVersion: "2.1.322 (Claude Code)", osVersion: "Darwin 24", pluginVersion: "latest" });
  assert.deepEqual(Object.keys(dropped).sort(), ["client", "result"]);
});

it("drops step names and failure codes that are not plain identifiers", () => {
  const token = "hu_" + "x".repeat(43);
  const summary = summarize({ steps: [{ step: "register", result: "pass" }, { step: token, result: "pass" }, { step: "generate", result: "maybe" }], failure: `write ${token}` });
  assert.deepEqual(summary.steps, [{ step: "register", result: "pass" }]);
  assert.equal("failure" in summary, false) ;
});

it("reports a token value without returning it", () => {
  const token = "hu_" + "x".repeat(43);
  assert.equal(containsSecret(`{"Authorization":"Bearer ${token}"}`, token), true);
  assert.equal(containsSecret('{"Authorization":"Bearer ${HARNESS_TOKEN}"}', token), false);
});

it("preserves explicit failure and skip and never turns missing or unfinished results into success", () => {
  for (const result of ["fail", "skip"]) assert.equal(summarize({ client: "codex", result }).result, result);
  for (const result of ["running", "cancelled", "unknown", undefined, null]) assert.equal(summarize({ result }).result, "fail");
  assert.equal(summarize({}).result, "fail");
  assert.equal(summarize({ steps: [] }).result, "fail");
  assert.equal(summarize({ steps: [{ step: "install", result: "pass" }] }).result, "pass");
  assert.equal(summarize({ result: "pass", steps: [{ step: "cleanup", result: "fail" }] }).result, "fail");
  assert.deepEqual(summarize(summarize({ client: "codex", result: "fail" })), { client: "codex", result: "fail" });
});

it("treats a plugin from 0.6.0 on as a template release client that needs the cutover before it connects", () => {
  assert.equal(usesTemplateReleases("0.5.33"), false);
  assert.equal(usesTemplateReleases("0.6.0"), true);
  assert.equal(usesTemplateReleases("0.6.2"), true);
  assert.equal(usesTemplateReleases("1.0.0"), true);
});

it("does not hide a broken current limits module behind an older installed policy", async t => {
  const repo = fixture(t, ["app-dev", "pm"]), plugin = join(repo, "plugin");
  mkdirSync(join(plugin, "lib", "plans"), { recursive: true });
  writeFileSync(join(plugin, "lib", "plans", "limits.mjs"), 'throw new Error("broken current policy");');
  writeFileSync(join(plugin, "lib", "plans", "entitlement.mjs"), 'export const limitsFor = () => ({ agents: ["pm"] });');
  await assert.rejects(assertGeneratedAgents(plugin, repo, "free", ["app-dev"]), /broken current policy/);
});
