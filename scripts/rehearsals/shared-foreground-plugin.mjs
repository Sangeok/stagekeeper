import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { AppServer } from "../../plugin/runtime/codex-thread.mjs";

export async function verifyForegroundPluginLoading({ cli, env, repo, installed, pluginId }) {
  const child = spawn(cli, ["app-server", "--stdio", "--strict-config"], { cwd: repo, env, windowsHide: true, stdio: "pipe" });
  const server = new AppServer(child);
  try {
    await server.request("initialize", { clientInfo: { name: "stagekeeper_distribution", version: "1" } });
    child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n");
    const { data } = await server.request("skills/list", { cwds: [repo], forceReload: true });
    const skills = data.flatMap(group => group.skills).filter(skill => skill.pluginId === pluginId);
    const directory = path.join(installed, "codex", "skills");
    const foreground = "stagekeeper-pipeline";
    const aliases = ["harness-run", "harness-resume"];
    for (const name of [foreground, ...aliases, "harness-init", "harness-background", "reconciling-proposals-with-codebase"]) {
      const matches = skills.filter(skill => skill.name === `harness:${name}`);
      assert.equal(matches.length, 1, `Expected one installed ${name} skill`);
      assert.equal(matches[0].enabled, true, `Disabled installed ${name} skill`);
      const expected = path.join(directory, name, "SKILL.md");
      assert.equal(realpathSync.native(matches[0].path), realpathSync.native(expected), `Wrong cache for ${name}`);
    }
    for (const name of aliases) {
      const alias = path.join(directory, name);
      const reference = readFileSync(path.join(alias, "SKILL.md"), "utf8").match(/\]\((\.\.\/[^)]+\/SKILL\.md)\)/);
      assert.ok(reference, `Missing installed forwarding target for ${name}`);
      assert.equal(realpathSync.native(path.resolve(alias, reference[1])), realpathSync.native(path.join(directory, foreground, "SKILL.md")));
    }
    const hookList = await server.request("hooks/list", { cwds: [repo] });
    assert.equal(hookList.data.length, 1);
    const [{ hooks, errors }] = hookList.data;
    assert.deepEqual(errors, []);
    assert.deepEqual(hooks.filter(hook => hook.pluginId === pluginId).map(hook => hook.key), [],
      "Codex loaded Stagekeeper hooks intended for Claude Code");
  } finally {
    await server.close();
  }
}
