import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { roleFileToolNames } from "./role-files.mjs";
import { roleCommandTool } from "./role-commands.mjs";
import { roleGitTool } from "./role-git.mjs";
import { QA_BROWSER_TOOLS } from "./qa/config.mjs";
import { PROFILE_LINE } from "./device-store.mjs";

export function childEnvironment(environment = process.env) {
  const allowed = new Set(["path", "pathext", "systemroot", "windir", "comspec", "temp", "tmp", "home", "userprofile", "appdata", "localappdata", "programfiles", "programfiles(x86)", "programdata", "username", "userdomain", "os", "systemdrive"]);
  return Object.fromEntries(Object.entries(environment).filter(([name]) => allowed.has(name.toLowerCase())));
}

export class AppServer {
  #transportObserver;

  constructor(child) {
    this.child = child; this.nextId = 0; this.pending = new Map(); this.listeners = new Set(); this.closed = false;
    this.reader = createInterface({ input: child.stdout });
    this.reader.on("line", line => {
      let parsed = false;
      try {
        const message = JSON.parse(line);
        parsed = true;
        if (message.method && message.id !== undefined) {
          this.#write({ id: message.id, error: { code: -32000, message: "Role permission escalation refused" } });
        } else if (message.id !== undefined) {
          const handler = this.pending.get(message.id);
          if (handler) { this.pending.delete(message.id); if (message.error) handler.reject(new Error("Codex App Server request refused")); else handler.resolve(message.result); }
        } else {
          if (message.method === "transport/error") this.#observe("transport-notification");
          for (const listener of this.listeners) listener(message);
        }
      } catch {
        this.#observe(parsed ? "response-handler" : "response-parse");
        this.abort(new Error("Malformed App Server response"));
      }
    });
    child.stderr.resume();
    child.stdin.on("error", error => {
      this.#observe("stdin-error", error);
      this.abort(new Error("Codex input transport failed"));
    });
    this.exited = new Promise(resolve => child.once("close", (exitCode, exitSignal) => {
      this.closed = true;
      this.#observe("process-close", child.pid ? { exitCode, exitSignal } : undefined);
      this.abort(new Error("Codex process ended")); resolve();
    }));
    child.once("error", error => {
      this.#observe("process-error", error);
      this.abort(new Error("Codex process unavailable"));
    });
  }
  observeTransport(observer) {
    this.#transportObserver = observer;
    const exited = (exitCode, exitSignal) => this.#observe("exit", { exitCode, exitSignal });
    this.child.once("exit", exited);
    return () => {
      this.#transportObserver = undefined;
      this.child.removeListener("exit", exited);
    };
  }
  #observe(cause, details) {
    try { this.#transportObserver?.(cause, details); } catch { }
  }
  #write(message) {
    const line = JSON.stringify(message) + "\n";
    try { this.child.stdin.write(line); }
    catch (error) { this.#observe("stdin-error", error); throw error; }
  }
  abort(error) { for (const request of this.pending.values()) request.reject(error); this.pending.clear(); for (const listener of this.listeners) listener({ method: "transport/error" }); }
  request(method, params, timeout = 20000) {
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new Error("App Server closed")); return; }
      const id = ++this.nextId;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("App Server request deadline exceeded")); }, timeout);
      this.pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
      this.#write({ id, method, params });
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

export function neutralHeadersHelper(platform = process.platform) {
  return platform === "win32" ? "echo {}" : "printf '{}'";
}

export function storedConnectionHeadersHelper(server, platform = process.platform) {
  let url = null;
  try { url = new URL(server); } catch { url = null; }
  if (!url || !["http:", "https:"].includes(url.protocol) || /['"\\\s\x00-\x1f\x7f]/.test(server)) throw new Error("Invalid Stagekeeper server for MCP registration");
  if (platform !== "win32") {
    return `unset HARNESS_TOKEN HARNESS_SERVER; ${PROFILE_LINE}; if [ -n "$HARNESS_TOKEN" ] && [ "$HARNESS_SERVER" = '${server}' ]; then printf '{"Authorization":"Bearer %s"}' "$HARNESS_TOKEN"; else printf '{}'; fi`;
  }
  const script = `$t=[Environment]::GetEnvironmentVariable('HARNESS_TOKEN','User');$s=[Environment]::GetEnvironmentVariable('HARNESS_SERVER','User');if($t -and $s -ceq '${server}'){[Console]::Out.Write('{"Authorization":"Bearer '+$t+'"}')}else{[Console]::Out.Write('{}')}`;
  return `%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`;
}

export function inheritedPolicyOverrides(config, url, tools, toolTimeoutSec = null) {
  const overrides = [];
  const servers = Object.keys(config.mcp_servers ?? {}).filter(name => name !== "harness");
  const disabled = servers.map(name => `${JSON.stringify(name)}={enabled=false}`);
  const inheritedTools = Object.keys(config.mcp_servers?.harness?.tools ?? {}).filter(name => !tools.includes(name));
  const toolPolicies = [...tools.map(name => `${JSON.stringify(name)}={approval_mode="approve"}`), ...inheritedTools.map(name => `${JSON.stringify(name)}={approval_mode="prompt"}`)].join(",");
  disabled.push(`harness={url=${JSON.stringify(url)},enabled=true,enabled_tools=${JSON.stringify(tools)},default_tools_approval_mode="prompt",tools={${toolPolicies}},bearer_token_env_var="HARNESS_ROLE_CAPABILITY",http_headers_helper=${JSON.stringify(neutralHeadersHelper())}${toolTimeoutSec === null ? "" : `,tool_timeout_sec=${toolTimeoutSec}`}}`);
  overrides.push(`mcp_servers={${disabled.join(",")}}`);
  const plugins = Object.keys(config.plugins ?? {});
  if (plugins.length) overrides.push(`plugins={${plugins.map(name => `${JSON.stringify(name)}={enabled=false}`).join(",")}}`);
  const variables = [...new Set([...Object.keys(config.shell_environment_policy?.set ?? {}), "PATH"])];
  overrides.push(`shell_environment_policy.set={${variables.map(name => `${JSON.stringify(name)}=${JSON.stringify(name.toUpperCase() === "PATH" ? roleCommandPath() : "")}`).join(",")}}`);
  return overrides;
}

export const APPROVAL_SERVER = "harness_owner";

export async function requireHelperRegistrations(server, registrations, helper, cwd) {
  await server.request("initialize", { clientInfo: { name: "stagekeeper-init", version: "1" } });
  for (const name of Object.keys(registrations)) {
    await server.request("config/value/write", { keyPath: `mcp_servers.${name}.http_headers_helper`, value: helper, mergeStrategy: "replace" });
  }
  await server.request("config/value/write", { keyPath: `mcp_servers.${APPROVAL_SERVER}.default_tools_approval_mode`, value: "prompt", mergeStrategy: "replace" });
  const { config } = await server.request("config/read", { includeLayers: false, cwd });
  const registered = name => config?.mcp_servers?.[name];
  const differs = ([name, url]) => registered(name)?.url !== url || registered(name).http_headers_helper !== helper || registered(name).bearer_token_env_var != null;
  if (Object.entries(registrations).some(differs)) throw new Error("Actual MCP registration differs");
  const approval = registered(APPROVAL_SERVER);
  const prompted = approval?.default_tools_approval_mode === "prompt" && Object.values(approval.tools ?? {}).every(tool => (tool?.approval_mode ?? "prompt") === "prompt");
  if (!prompted) throw new Error("Approval server registration does not ask before every approval");
}

const ROLE_POLICY_DIFFERS = "Effective role policy differs; no model turn started";

export class RolePolicyMismatch extends Error {
  constructor(settings) {
    super(ROLE_POLICY_DIFFERS);
    this.name = "RolePolicyMismatch";
    this.code = "codex-role-policy";
    this.settings = settings;
  }
}

export function assertRolePolicy(config, filesystem, url, agent, nativeFiles = false, nativeCommands = false, nativeGit = false, expectedTools = null, toolTimeoutSec = null) {
  if (agent === "qa-verifier" && (nativeCommands || nativeGit)) throw new Error(ROLE_POLICY_DIFFERS);
  const permission = config.permissions?.["harness-role"], actualFiles = permission?.filesystem ?? {};
  const paths = Object.fromEntries(Object.entries(actualFiles).filter(([name]) => name !== "glob_scan_max_depth"));
  const tools = expectedTools ?? [...(ROLE_TOOLS[agent] ?? ROLE_TOOLS.dev), ...(nativeFiles ? roleFileToolNames(agent) : []), ...(nativeCommands ? [roleCommandTool.name] : []), ...(nativeGit ? [roleGitTool.name] : []), ...(agent === "qa-verifier" ? QA_BROWSER_TOOLS : [])], harness = config.mcp_servers?.harness;
  const disabled = ["multi_agent", "apps", "hooks", "memories", "goals", "view_image", "request_permissions_tool"];
  const differs = [];
  const expect = (setting, matches) => { if (!matches) differs.push(setting); };
  expect("agents.enabled", config.agents?.enabled === false);
  expect("approval_policy", config.approval_policy === "never");
  expect("default_permissions", config.default_permissions === "harness-role");
  expect("sandbox_mode", config.sandbox_mode == null);
  expect("web_search", config.web_search === (["feature-scout", "work-discoverer"].includes(agent) ? "live" : "disabled"));
  expect("project_doc_max_bytes", config.project_doc_max_bytes === 0);
  expect("features.code_mode.enabled", config.features?.code_mode?.enabled === false);
  for (const name of disabled) expect(`features.${name}`, config.features?.[name] === false);
  expect("features.shell_tool", config.features?.shell_tool === (!nativeFiles && !["pm", "work-assigner", "qa-verifier"].includes(agent)));
  expect("features.unified_exec", config.features?.unified_exec === false);
  for (const [name, server] of Object.entries(config.mcp_servers ?? {})) if (name !== "harness") expect(`mcp_servers.${name}.enabled`, server?.enabled === false);
  for (const [name, plugin] of Object.entries(config.plugins ?? {})) expect(`plugins.${name}.enabled`, plugin?.enabled === false);
  if (!harness) differs.push("mcp_servers.harness");
  else {
    expect("mcp_servers.harness.enabled", harness.enabled === true);
    expect("mcp_servers.harness.url", harness.url === url);
    expect("mcp_servers.harness.enabled_tools", isDeepStrictEqual(harness.enabled_tools, tools));
    expect("mcp_servers.harness.tool_timeout_sec", toolTimeoutSec === null || harness.tool_timeout_sec === toolTimeoutSec);
    expect("mcp_servers.harness.default_tools_approval_mode", harness.default_tools_approval_mode === "prompt");
    for (const name of tools) expect(`mcp_servers.harness.tools.${name}.approval_mode`, harness.tools?.[name]?.approval_mode === "approve");
    for (const [name, policy] of Object.entries(harness.tools ?? {})) if (!tools.includes(name)) expect(`mcp_servers.harness.tools.${name}.approval_mode`, policy?.approval_mode !== "approve");
    expect("mcp_servers.harness.bearer_token_env_var", harness.bearer_token_env_var === "HARNESS_ROLE_CAPABILITY");
    expect("mcp_servers.harness.bearer_token", harness.bearer_token == null);
    expect("mcp_servers.harness.http_headers_helper", harness.http_headers_helper === neutralHeadersHelper());
    expect("mcp_servers.harness.http_headers", Object.keys(harness.http_headers ?? {}).length === 0);
    expect("mcp_servers.harness.env_http_headers", Object.keys(harness.env_http_headers ?? {}).length === 0);
  }
  if (!permission) differs.push("permissions.harness-role");
  else {
    expect("permissions.harness-role.extends", permission.extends === ":read-only");
    expect("permissions.harness-role.workspace_roots", permission.workspace_roots == null);
    expect("permissions.harness-role.filesystem", isDeepStrictEqual(paths, filesystem));
    expect("permissions.harness-role.network.enabled", permission.network?.enabled === false);
    for (const [name, value] of Object.entries(permission.network ?? {})) if (name !== "enabled") expect(`permissions.harness-role.network.${name}`, value == null);
  }
  expect("shell_environment_policy.inherit", config.shell_environment_policy?.inherit === "none");
  expect("shell_environment_policy.set.PATH", config.shell_environment_policy?.set?.PATH === roleCommandPath());
  for (const [name, value] of Object.entries(config.shell_environment_policy?.set ?? {})) if (name !== "PATH") expect(`shell_environment_policy.set.${name}`, value === (name.toUpperCase() === "PATH" ? roleCommandPath() : ""));
  if (differs.length) throw new RolePolicyMismatch(differs);
}
