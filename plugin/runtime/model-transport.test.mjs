import assert from "node:assert/strict";
import { it } from "node:test";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { createRoleFiles } from "./role-files.mjs";
import { fileURLToPath } from "node:url";
import { rehearseRoleModelRouting } from "../../scripts/rehearsals/pipeline/rehearse-role-model-routing.mjs";
import { childEnvironment } from "./codex-server.mjs";
import { claudeModelEnvironment, codexModelEnvironment, managedProfileDenials, runIsolatedModelTurn } from "./model-transport.mjs";
import { supportsManagedModelHost } from "./codex-platform.mjs";

it("accepts the bundled Windows x64 and macOS arm64 managed runtimes", () => {
  assert.equal(supportsManagedModelHost("win32", "x64"), true) ;
  assert.equal(supportsManagedModelHost("darwin", "arm64"), true);
  assert.equal(supportsManagedModelHost("win32", "ia32"), false);
  assert.equal(supportsManagedModelHost("darwin", "x64"), false);
  assert.equal(supportsManagedModelHost("linux", "x64"), false);
});

for (const owner of ["codex", "claude"]) {
  it(`routes a ${owner} managed turn to the other client and settles both native processes`, { timeout: 130000 }, async () => {
    const fixture = fileURLToPath(new URL("../../scripts/rehearsals/support/model-client-fixture.mjs", import.meta.url));
    const result = await rehearseRoleModelRouting(owner, { claude: "fixture-claude", codex: "fixture-codex" },
      client => ({ executable: process.execPath, prefix: [fixture, client] }));
    const models = { claude: "fixture-claude-version", codex: "fixture-codex" };
    assert.equal(result.roleClient, owner === "codex" ? "claude" : "codex") ;
    assert.deepEqual([result.ownerModel, result.roleModel], [models[owner], models[result.roleClient]]);
    assert.deepEqual([result.parentCalls, result.roleCalls, result.settled], [1, 1, true]);
  });
}

it("gives only the selected Claude client its subscription credential", () => {
  const source = { USERPROFILE: "fixture-home", LANG: "en_US.UTF-8", CLAUDE_CODE_OAUTH_TOKEN: "fixture-claude", OPENAI_API_KEY: "fixture-api",
    HARNESS_TOKEN: "fixture-project", E2E_OPENAI_API_KEY: "fixture-ci", GH_TOKEN: "fixture-github", NODE_OPTIONS: "--unsafe" };
  assert.deepEqual(claudeModelEnvironment(source), { USERPROFILE: "fixture-home", LANG: "en_US.UTF-8", CLAUDE_CODE_OAUTH_TOKEN: "fixture-claude" });
  assert.deepEqual(childEnvironment(source), { USERPROFILE: "fixture-home" });
});

it("forwards the selected profile only to the managed Codex client", () => {
  const dir = path.resolve("test-login");
  const source = { HOME: "home", CODEX_HOME: dir, OPENAI_API_KEY: "test-key", CLAUDE_CODE_OAUTH_TOKEN: "test-token" };
  assert.deepEqual(codexModelEnvironment(source), { HOME: "home", CODEX_HOME: dir });
  assert.deepEqual(codexModelEnvironment({ HOME: "home" }), { HOME: "home" });
  assert.equal(claudeModelEnvironment(source).CODEX_HOME, undefined);
  assert.equal(childEnvironment(source).CODEX_HOME, undefined);
});

it("excludes a custom login directory inside a workspace from model file access", () => {
  const root = mkdtempSync(path.join(realpathSync.native(tmpdir()), "stagekeeper-login-files-"));
  try {
    const profile = path.join(root, "ci-profile");
    mkdirSync(profile);
    const files = createRoleFiles({ ":root": "deny", [root]: "write", ...managedProfileDenials(root, { CODEX_HOME: profile }) }, "main-loop");
    assert.equal(files.permission(path.join(profile, "auth.json")), "deny");
    assert.equal(files.permission(path.join(root, "source.mjs")), "write");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("stops before thread and turn start when the configured API account is missing", async () => {
  const fixture = fileURLToPath(new URL("../../scripts/rehearsals/support/model-client-fixture.mjs", import.meta.url));
  const phases = [];
  await assert.rejects(runIsolatedModelTurn({
    client: "codex", model: "fixture-codex", cwd: realpathSync.native(tmpdir()), url: "http://127.0.0.1:9", tools: ["project_get"],
    timeoutMs: 60000, onPhase: phase => phases.push(phase), onTurn: () => assert.fail("unfunded turn"),
  }, () => ({ executable: process.execPath, prefix: [fixture, "codex", "signed-out-api"] })), { code: "codex-api-login-required" });
  assert.deepEqual(phases, ["client-launch", "client-config", "account-read"]);
});
