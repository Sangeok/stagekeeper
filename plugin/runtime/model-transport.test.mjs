import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { rehearseRoleModelRouting } from "../../scripts/rehearsals/pipeline/rehearse-role-model-routing.mjs";
import { childEnvironment } from "./codex-server.mjs";
import { claudeModelEnvironment } from "./model-transport.mjs";
import { supportsManagedModelHost } from "./codex-platform.mjs";

it("accepts the bundled Windows x64 and macOS arm64 managed runtimes", () => {
  assert.equal(supportsManagedModelHost("win32", "x64"), true);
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
    assert.equal(result.roleClient, owner === "codex" ? "claude" : "codex");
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
