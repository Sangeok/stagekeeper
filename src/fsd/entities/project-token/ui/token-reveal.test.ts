import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyLock, lockFailure, missingUnits, visibleText } from "@/fsd/shared/lib/copy-lock";
import { TokenReveal, TokenRevealView } from "./token-reveal";

it("ships the public init reuse guidance through the bumped plugin package", () => {
  const skill = readFileSync("plugin/skills/init/SKILL.md", "utf8").replace(/\s+/g, " ");
  assert.match(skill, /set the same token again from secure storage/);
  assert.match(skill, /token stays valid until revoked or its chosen expiry/);
  assert.match(skill, /Never ask for the token in chat or commit it to the repository/);
  assert.match(skill, /stores the value as plain text in their user environment/);
  const plugin = JSON.parse(readFileSync("plugin/.claude-plugin/plugin.json", "utf8"));
  const codexPlugin = JSON.parse(readFileSync("plugin/.codex-plugin/plugin.json", "utf8"));
  const marketplace = JSON.parse(readFileSync(".claude-plugin/marketplace.json", "utf8"));
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
  const [major, minor, patch] = plugin.version.split(".").map(Number);
  assert.ok(major > 0 || minor > 5 || (minor === 5 && patch >= 2), "init reuse guidance requires plugin 0.5.2 or newer");
  assert.equal(codexPlugin.version, plugin.version);
  assert.ok(marketplace.plugins.some((entry: { name: string; source: string }) => entry.name === plugin.name && entry.source === "./plugin"));
});

it("renders actual Codex install/init guidance with the save-once steps and no watch claims", () => {
  const html = renderToStaticMarkup(createElement(TokenRevealView, { token: "hu_…", mcpUrl: MCP_URL, client: "codex", onClientChange: () => {} }));
  const text = visibleText(html);
  assertLocked(["token-reveal-codex", "token-reveal-codex-user"], html);
  assert.match(text, /Windows or macOS/);
  assert.match(text, /\.claude-plugin\/marketplace\.json/);
  assert.match(text, /codex plugin marketplace add \./);
  assert.match(text, /codex plugin add harness@stagekeeper-local/);
  assert.doesNotMatch(text, /codex plugin marketplace add Sangeok\/stagekeeper/);
  assert.match(text, /\$harness-init/); assert.match(text, /Start Codex/); assert.doesNotMatch(text, /harness:watch|automatic.*watch/);
  assert.match(text, /Save the token once for this machine/);
});

const MCP_URL = "http://…/api/mcp";
const reveal = (token: string) => renderToStaticMarkup(createElement(TokenReveal, { token, mcpUrl: MCP_URL }));

function assertLocked(ids: readonly string[], html: string) {
  for (const id of ids) {
    const missing = missingUnits(copyLock(id), html);
    assert.deepEqual(missing, [], lockFailure(id, missing));
  }
}

describe("TokenReveal follows product-copy.md §9", () => {
  it("shows the shared steps and the save-once steps", () => {
    assertLocked(["token-reveal-shared", "token-reveal-user"], reveal("hu_…"));
  });

  it("has no per-terminal project steps, whatever the token looks like", () => {
    for (const token of ["hu_…", "hs_…"]) {
      const text = visibleText(reveal(token));
      assert.match(text, /Save the token once for this machine/, token);
      assert.doesNotMatch(text, /This environment variable lasts only in this terminal|From the same terminal|user token to set one once/, token);
    }
  });

  it("stops at /harness:init — no server line to copy and no fifth step", () => {
    const text = visibleText(reveal("hu_…"));
    assert.doesNotMatch(text, /HARNESS_SERVER/);
    assert.doesNotMatch(text, /5\. /);
  });
});
