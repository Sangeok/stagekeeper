import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isModelId } from "../lib/execution/model-selection.mjs";
import { checkCodexApiLogin, claudeModelEnvironment, discoverCodexModels } from "./model-transport.mjs";
import { claudeExecutable } from "./model-process.mjs";
import { connectionInput } from "./mcp-client.mjs";
import { runnerHost } from "./runner-client.mjs";
import { pluginVersionHeader } from "./plugin-version-header.mjs";
import { gitRoot } from "./local-session.mjs";

function claudeModels(cwd) {
  const requestId = randomUUID();
  const input = JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "initialize" } }) + "\n";
  const text = execFileSync(claudeExecutable(), ["-p", "--restricted", "--setting-sources", "", "--tools", "", "--disable-slash-commands",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--settings", '{"disableAllHooks":true}', "--no-session-persistence",
    "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], {
    cwd, env: claudeModelEnvironment(),
    timeout: 20000, maxBuffer: 2 * 1024 * 1024, encoding: "utf8", input, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
  });
  const response = text.trim().split("\n").map(line => JSON.parse(line)).find(row => row.type === "control_response" && row.response?.request_id === requestId);
  if (response?.response.subtype !== "success") throw new Error("Claude model catalog unavailable.");
  const rows = response.response.response.models;
  const models = [...new Set(rows.flatMap(row => [row.value, row.resolvedModel]).filter(isModelId))].slice(0, 200);
  return { models, aliases: Object.fromEntries(rows.filter(row => models.includes(row.value) && models.includes(row.resolvedModel)).map(row => [row.value, row.resolvedModel])) };
}

export async function syncModelCatalog(values) {
  const client = values.client;
  if (client !== "claude" && client !== "codex") throw new Error("Choose --client claude or codex.");
  const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), "stagekeeper-model-list-"));
  try {
    if (values["check-api-login"]) {
      if (client !== "codex") throw new Error("API-key login checks require the Codex client.");
      return { event: "codex-login-checked", accountType: await checkCodexApiLogin(scratch) };
    }
    const location = gitRoot(values.root ?? process.cwd());
    const input = connectionInput(location.root, { ...values, client });
    const inventory = client === "codex" ? { models: await discoverCodexModels(scratch), aliases: {} } : claudeModels(scratch);
    if (!inventory.models.length) throw new Error("No models were returned.");
    const catalog = { host: runnerHost(), client, ...inventory };
    const response = await fetch(input.server + "/api/runner/models", { method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + input.token, ...pluginVersionHeader(input.server, client, input.explicitLoopbackServer) }, body: JSON.stringify({ project: input.config.project.slug, catalog }) });
    if (!response.ok || (await response.json()).ok !== true) throw new Error("Model catalog publication refused.");
    return { event: "models-synced", ...catalog };
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
