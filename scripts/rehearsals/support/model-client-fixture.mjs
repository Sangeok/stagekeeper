import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [client, ...args] = process.argv.slice(2);
const scoutCase = ["waiting", "no-dispatch", "rejected-dispatch", "failed", "completed"].includes(args[0]) ? args[0] : null;
let callId = 0;
const send = value => process.stdout.write(JSON.stringify(value) + "\n");

async function call(url, name, id, args = {}) {
  const params = { name, arguments: args, ...(id ? { _meta: { "claudecode/toolUseId": id } } : {}) };
  const response = await fetch(url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: ++callId, method: "tools/call", params }) });
  const body = await response.json();
  assert.ok(body.result, "fixture tool call failed");
  return body.result.content[0].text;
}

async function claude() {
  const arg = name => args[args.indexOf(name) + 1];
  const instructions = process.platform === "win32" ? readFileSync(arg("--system-prompt-file"), "utf8") : arg("--system-prompt");
  assert.match(instructions, /synthetic test|independent synthetic plan reviewer/);
  const session_id = arg("--session-id"), requested = arg("--model"), model = "fixture-claude-version";
  assert.equal(requested, "fixture-claude");
  const name = arg("--allowedTools"), url = JSON.parse(arg("--mcp-config")).mcpServers.harness.url;
  for await (const line of createInterface({ input: process.stdin })) {
    const row = JSON.parse(line);
    if (row.type === "control_request") {
      send({ type: "control_response", response: { subtype: "success", request_id: row.request_id, response: { models: [{ value: requested, resolvedModel: model }] } } });
      continue;
    }
    assert.equal(row.type, "user");
    send({ type: "system", subtype: "init", session_id, tools: [name], mcp_servers: [{ name: "harness", status: "connected" }], model });
    const id = randomUUID();
    const response = call(url, name.slice("mcp__harness__".length), id);
    send({ type: "assistant", session_id, message: { model, content: [{ type: "tool_use", id, name, input: {} }] } });
    const report = await response;
    send({ type: "result", subtype: "success", session_id, result: report, modelUsage: { [model]: {} } });
  }
}

async function codex() {
  const settings = args.filter((_, i) => args[i - 1] === "-c");
  const apiLogin = scoutCase || args.includes("signed-out-api");
  let accountChecked = false;
  const config = apiLogin ? { forced_login_method: "api", model_provider: "openai" } : {};
  for (const setting of settings) {
    const split = setting.indexOf("="), keys = setting.slice(0, split).split("."), value = setting.slice(split + 1);
    let parent = config;
    for (const key of keys.slice(0, -1)) parent = parent[key] ??= {};
    if (keys[0] === "mcp_servers") {
      const url = JSON.parse(/url=("[^"]+")/.exec(value)[1]), tools = JSON.parse(/enabled_tools=(\[[^\]]*\])/.exec(value)[1]);
      parent.mcp_servers = { harness: { url, enabled_tools: tools, enabled: value.includes("enabled=true"), tool_timeout_sec: 900,
        bearer_token_env_var: "HARNESS_ROLE_CAPABILITY", default_tools_approval_mode: "prompt", tools: Object.fromEntries(tools.map(name => [name, { approval_mode: "approve" }])) } };
    } else {
      const json = value.startsWith("{") ? value.replace(/"=/g, '":') : value;
      parent[keys.at(-1)] = JSON.parse(json);
    }
  }
  const threadId = randomUUID(), turnId = randomUUID();
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    let result;
    switch (method) {
      case "initialize": result = {}; break;
      case "config/read": result = { config }; break;
      case "account/read":
        assert.equal(params.refreshToken, false);
        accountChecked = true;
        result = { account: args.includes("signed-out-api") ? null : { type: "apiKey" }, requiresOpenaiAuth: true };
        break;
      case "skills/list": result = { data: [] }; break;
      case "thread/start":
        if (apiLogin) assert.ok(accountChecked);
        assert.equal(params.model, scoutCase ? "gpt-6.1-terra" : "fixture-codex");
        result = { model: params.model, thread: { id: threadId } }; break;
      case "turn/start": {
        send({ id, result: { turn: { id: turnId } } });
        const { url, enabled_tools } = config.mcp_servers.harness;
        let report;
        if (scoutCase && enabled_tools.includes("resident_dispatch")) {
          if (scoutCase === "no-dispatch") report = "Finished without requesting a role.";
          else if (scoutCase === "rejected-dispatch") {
            await assert.rejects(call(url, "resident_dispatch", null, { requiredVerificationPaths: ["fixture"] }), /fixture tool call failed/);
            report = "Role briefing refused.";
          } else {
            try { report = await call(url, "resident_dispatch"); }
            catch (error) { if (scoutCase !== "failed") throw error; report = "Scout failed"; }
          }
        } else if (scoutCase) {
          assert.notEqual(scoutCase, "waiting");
          assert.ok(enabled_tools.includes("backlog_add"));
          if (scoutCase === "failed") {
            send({ method: "error", params: { threadId, turnId, willRetry: false, error: { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } } } } });
            send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { codexErrorInfo: { httpConnectionFailed: {} } } } } });
            continue;
          }
          const { receipt } = JSON.parse(await call(url, "agent_next"));
          await call(url, "backlog_add", null, { type: "feat", title: "Provide the ready message", area: ".", source: "README.md requires a named message export.", runId: receipt.runId });
          const next = JSON.parse(await call(url, "agent_next", null, { outcome: "ok", receipt, note: "Recorded the README feature." }));
          assert.equal(next.done, true);
          report = "Recorded the README feature.";
        } else if (enabled_tools.includes("role_command_exec")) {
          const command = JSON.parse(await call(url, "role_command_exec", null, { command: "npm test", cwd: "." }));
          assert.equal(command.exitCode, 0);
          assert.match(command.stdout, /MANAGED_BUNDLE_READY/);
          assert.equal(command.quiescent, true);
          report = await call(url, "board_get", null, { key: "ITEM-01" });
        } else {
          report = await call(url, enabled_tools[0]);
        }
        send({ method: "item/completed", params: { threadId, item: { type: "agentMessage", text: report } } });
        send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
        continue;
      }
      default: throw Error("Unexpected request");
    }
    send({ id, result });
  }
}

await (client === "codex" ? codex() : claude());
