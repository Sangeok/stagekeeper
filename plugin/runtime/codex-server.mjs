import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { roleFileToolNames } from "./role-files.mjs";
import { roleCommandTool } from "./role-commands.mjs";
import { roleGitTool } from "./role-git.mjs";
import { QA_BROWSER_TOOLS } from "./qa/config.mjs";

export function childEnvironment(environment = process.env) {
  const allowed = new Set(["path", "pathext", "systemroot", "windir", "comspec", "temp", "tmp", "home", "userprofile", "appdata", "localappdata", "programfiles", "programfiles(x86)", "programdata", "username", "userdomain", "os", "systemdrive"]);
  return Object.fromEntries(Object.entries(environment).filter(([name]) => allowed.has(name.toLowerCase())));
}

export class AppServer {
  constructor(child) {
    this.child = child; this.nextId = 0; this.pending = new Map(); this.listeners = new Set(); this.closed = false;
    this.reader = createInterface({ input: child.stdout });
    this.reader.on("line", line => {
      try {
        const message = JSON.parse(line);
        if (message.method && message.id !== undefined) {
          child.stdin.write(JSON.stringify({ id: message.id, error: { code: -32000, message: "Role permission escalation refused" } }) + "\n");
        } else if (message.id !== undefined) {
          const handler = this.pending.get(message.id);
          if (handler) { this.pending.delete(message.id); if (message.error) handler.reject(new Error("Codex App Server request refused")); else handler.resolve(message.result); }
        } else for (const listener of this.listeners) listener(message);
      } catch { this.abort(new Error("Malformed App Server response")); }
    });
    child.stderr.resume();
    child.stdin.on("error", () => this.abort(new Error("Codex input transport failed")));
    this.exited = new Promise(resolve => child.once("close", () => { this.closed = true; this.abort(new Error("Codex process ended")); resolve(); }));
    child.once("error", () => this.abort(new Error("Codex process unavailable")));
  }
  abort(error) { for (const request of this.pending.values()) request.reject(error); this.pending.clear(); for (const listener of this.listeners) listener({ method: "transport/error" }); }
  request(method, params, timeout = 20000) {
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new Error("App Server closed")); return; }
      const id = ++this.nextId;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("App Server request deadline exceeded")); }, timeout);
      this.pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
      this.child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }
  async close() {
    this.child.stdin.end(); if (!this.closed) this.child.kill();
    let timer;
    try { await Promise.race([this.exited, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Owned Codex process did not end; ownership retained")), 20000); })]); }
    finally { clearTimeout(timer); this.reader.close(); this.listeners.clear(); this.child.stdin.destroy(); this.child.stdout.destroy(); this.child.stderr.destroy(); if (!this.closed) this.child.unref(); }
  }
}

export function roleCommandPath(platform = process.platform) {
  if (platform !== "win32") return "/usr/local/bin:/usr/bin:/bin";
  const root = process.env.SystemRoot ?? "C:\\Windows";
  return [path.win32.join(root, "System32"), path.win32.join(root, "System32/WindowsPowerShell/v1.0"), root].join(";");
}

export function inheritedPolicyOverrides(config, url, tools, toolTimeoutSec = null) {
  const overrides = [];
  const servers = Object.keys(config.mcp_servers ?? {}).filter(name => name !== "harness");
  const disabled = servers.map(name => `${JSON.stringify(name)}={enabled=false}`);
  const approvedTools = tools.map(name => `${JSON.stringify(name)}={approval_mode="approve"}`).join(",");
  disabled.push(`harness={url=${JSON.stringify(url)},enabled=true,enabled_tools=${JSON.stringify(tools)},default_tools_approval_mode="prompt",tools={${approvedTools}},bearer_token_env_var="HARNESS_ROLE_CAPABILITY"${toolTimeoutSec === null ? "" : `,tool_timeout_sec=${toolTimeoutSec}`}}`);
  overrides.push(`mcp_servers={${disabled.join(",")}}`);
  const plugins = Object.keys(config.plugins ?? {});
  if (plugins.length) overrides.push(`plugins={${plugins.map(name => `${JSON.stringify(name)}={enabled=false}`).join(",")}}`);
  const variables = [...new Set([...Object.keys(config.shell_environment_policy?.set ?? {}), "PATH"])];
  overrides.push(`shell_environment_policy.set={${variables.map(name => `${JSON.stringify(name)}=${JSON.stringify(name.toUpperCase() === "PATH" ? roleCommandPath() : "")}`).join(",")}}`);
  return overrides;
}

export const APPROVAL_SERVER = "harness_owner";

export async function requirePromptedApprovals(server, url, cwd) {
  await server.request("initialize", { clientInfo: { name: "stagekeeper-init", version: "1" } });
  await server.request("config/value/write", { keyPath: `mcp_servers.${APPROVAL_SERVER}.default_tools_approval_mode`, value: "prompt", mergeStrategy: "replace" });
  const { config } = await server.request("config/read", { includeLayers: false, cwd });
  const registered = config?.mcp_servers?.[APPROVAL_SERVER];
  const prompted = registered?.url === url && registered.bearer_token_env_var === "HARNESS_TOKEN" && registered.default_tools_approval_mode === "prompt"
    && Object.values(registered.tools ?? {}).every(tool => (tool?.approval_mode ?? "prompt") === "prompt");
  if (!prompted) throw new Error("Approval server registration does not ask before every approval");
}

export function assertRolePolicy(config, filesystem, url, agent, nativeFiles = false, nativeCommands = false, nativeGit = false, expectedTools = null, toolTimeoutSec = null) {
  const permission = config.permissions?.["harness-role"], actualFiles = permission?.filesystem ?? {};
  const paths = Object.fromEntries(Object.entries(actualFiles).filter(([name]) => name !== "glob_scan_max_depth"));
  const tools = expectedTools ?? [...(ROLE_TOOLS[agent] ?? ROLE_TOOLS.dev), ...(nativeFiles ? roleFileToolNames(agent) : []), ...(nativeCommands ? [roleCommandTool.name] : []), ...(nativeGit ? [roleGitTool.name] : []), ...(agent === "qa-verifier" ? QA_BROWSER_TOOLS : [])], harness = config.mcp_servers?.harness;
  const disabled = ["multi_agent", "apps", "hooks", "memories", "goals", "view_image", "request_permissions_tool"];
  const featuresMatch = () => config.agents?.enabled === false && config.approval_policy === "never" && config.default_permissions === "harness-role"
    && config.sandbox_mode == null
    && config.web_search === (["feature-scout", "work-discoverer"].includes(agent) ? "live" : "disabled") && config.project_doc_max_bytes === 0 && config.features?.code_mode?.enabled === false
    && disabled.every(name => config.features?.[name] === false)
    && config.features?.shell_tool === (!nativeFiles && !["pm", "work-assigner", "qa-verifier"].includes(agent)) && config.features?.unified_exec === false
    && !(agent === "qa-verifier" && (nativeCommands || nativeGit));
  const inheritedToolsDisabled = () => Object.entries(config.mcp_servers ?? {}).every(([name, server]) => name === "harness" || server.enabled === false)
    && Object.values(config.plugins ?? {}).every(plugin => plugin.enabled === false);
  const mcpPolicyMatches = () => harness && harness.enabled === true && harness.url === url && isDeepStrictEqual(harness.enabled_tools, tools)
    && (toolTimeoutSec === null || harness.tool_timeout_sec === toolTimeoutSec)
    && harness.default_tools_approval_mode === "prompt" && tools.every(name => harness.tools?.[name]?.approval_mode === "approve")
    && Object.entries(harness.tools ?? {}).every(([name, policy]) => tools.includes(name) || policy.approval_mode !== "approve")
    && harness.bearer_token_env_var === "HARNESS_ROLE_CAPABILITY" && harness.bearer_token == null
    && Object.keys(harness.http_headers ?? {}).length === 0 && Object.keys(harness.env_http_headers ?? {}).length === 0;
  const filesystemPolicyMatches = () => permission?.extends === ":read-only" && permission.workspace_roots == null && isDeepStrictEqual(paths, filesystem)
    && permission.network?.enabled === false && Object.entries(permission.network ?? {}).every(([name, value]) => name === "enabled" || value == null);
  const shellEnvironmentMatches = () => config.shell_environment_policy?.inherit === "none" && config.shell_environment_policy?.set?.PATH === roleCommandPath()
    && Object.entries(config.shell_environment_policy?.set ?? {}).every(([name, value]) => value === (name.toUpperCase() === "PATH" ? roleCommandPath() : ""));
  if (!featuresMatch() || !inheritedToolsDisabled() || !mcpPolicyMatches() || !filesystemPolicyMatches() || !shellEnvironmentMatches()) {
    throw new Error("Effective role policy differs; no model turn started");
  }
}
