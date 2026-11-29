import { readInstalledTemplate } from "./template-installation.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { ROLE_TOOLS, verifierPackage, readCodexRole } from "./codex-agent.mjs";
import { callTool, listTools, McpDomainError, McpInputError } from "./mcp-client.mjs";
import { checkSession, registerChild, settleChild, gitRoot } from "./local-session.mjs";
import { safeTarget } from "./file-ownership.mjs";
import { createRoleFiles, roleFileToolNames, RoleFileInputError, RoleFileRevisionError, RolePathMissingError } from "./role-files.mjs";
import { roleCommandTimeGuidance, roleCommandTool, RoleCommandInputError } from "./role-commands.mjs";
import { createRoleCommandBackend, installedRoleRuntime, verifyRoleRuntime } from "./role-command-backend.mjs";
import { createQaBrowser, withQaBrowser } from "./qa-browser.mjs";
import { QA_BROWSER_TOOLS } from "./qa/config.mjs";
import { createRoleGit, roleGitTool, RoleGitInputError, RoleGitPathMissingError } from "./role-git.mjs";
import { codexExecutable } from "./codex-executable.mjs";
import { assertCommitHandoff, assertHandoffSubmission, CommitHandoffRequired } from "./commit-handoff.mjs";
import { roleToolDiagnostic } from "./role-tool-diagnostics.mjs";
import { implementationGitTool, prepareImplementationCopy } from "./implementation-copy.mjs";
export { codexExecutable } from "./codex-executable.mjs";

export function childEnvironment(environment = process.env) {
  const allowed = new Set(["path", "pathext", "systemroot", "windir", "comspec", "temp", "tmp", "home", "userprofile", "appdata", "localappdata", "programfiles", "programfiles(x86)", "programdata", "username", "userdomain", "os", "systemdrive"]);
  return Object.fromEntries(Object.entries(environment).filter(([name]) => allowed.has(name.toLowerCase())));
}

export function rolePermissions(input, agent, key, scratch) {
  const root = input.binding.root, workspace = input.config.workspaces.find(ws => ws.agent === agent);
  const filesystem = { ":root": "deny", ...(["pm", "work-assigner"].includes(agent) ? {} : { ":minimal": "read" }), [root]: "read", [scratch]: "write", [path.join(homedir(), ".codex")]: "deny",
    [path.join(root, ".git")]: "read", [path.join(root, ".codex")]: "read", [path.join(root, ".claude")]: "deny" };
  const runnerState = gitRoot(root).directory;
  filesystem[path.dirname(runnerState)] = ["pm", "work-assigner"].includes(agent) ? "deny" : "read";
  if (process.platform === "darwin") { filesystem[path.join(root, ".git")] = "deny"; filesystem[path.dirname(runnerState)] = "deny"; }
  filesystem[runnerState] = "deny";
  if (agent === "plan-verifier") filesystem[path.join(root, "docs/agents/main-loop")] = "deny";
  if (["pm", "work-assigner"].includes(agent)) { filesystem[root] = "deny"; filesystem[scratch] = "deny"; filesystem[path.join(root, ".codex")] = "deny"; }
  if (["qa-verifier", "impl-verifier"].includes(agent)) {
    if (!key || !/^[A-Za-z0-9_-]+$/.test(key)) throw new Error("Independent verification requires a safe item key");
    filesystem[safeTarget(root, `docs/agents/${agent}/${key}.md`)] = "write";
  }
  if (workspace) {
    if (!key || !/^[A-Za-z0-9_-]+$/.test(key)) throw new Error("Workspace role requires a safe item key");
    filesystem[workspace.path === "." ? root : safeTarget(root, workspace.path)] = "write";
    filesystem[safeTarget(root, `docs/plans/${key}.md`)] = "write";
    filesystem[safeTarget(root, `docs/agents/${agent}/${key}.md`)] = "write";
    for (const other of input.config.workspaces.filter(ws => ws.agent !== agent)) {
      if (other.path === ".") throw new Error("Overlapping root workspace cannot be isolated");
      filesystem[safeTarget(root, other.path)] = "deny";
    }
    for (const scope of workspace.readOnly ?? []) filesystem[scope === "." ? root : safeTarget(root, scope)] = "read";
    for (const file of ["harness.json", "harness.lock.json", "CLAUDE.md", ".mcp.json", "docs/harness", "docs/plans/template.md", "docs/plans/verification-paths.md"]) filesystem[safeTarget(root, file)] = "read";
    filesystem[path.join(root, ".codex")] = "read";
  }
  return filesystem;
}

export function boundArguments(name, args, dispatch, stepResponse) {
  if (args.project !== undefined && args.project !== dispatch.project) throw new Error("Role project mismatch");
  if (name === "agent_next") {
    if (args.agent !== undefined && args.agent !== dispatch.agent) throw new Error("Role agent mismatch");
    if (args.key != null && args.key !== dispatch.agentKey) throw new Error("Role key mismatch");
    const stepReceipt = stepResponse?.receipt;
    if (args.outcome && (!stepResponse || !isDeepStrictEqual(args.receipt, stepReceipt))) throw new McpInputError("receipt");
    const binding = stepResponse ?? dispatch;
    if (args.entry && !isDeepStrictEqual(args.entry, binding.entry)) throw new Error("Pipeline entry mismatch");
    if (args.execution && !isDeepStrictEqual(args.execution, binding.execution)) throw new Error("Pipeline execution mismatch");
    if (args.agentRunId && args.agentRunId !== binding.agentRunId) throw new Error("Agent run mismatch");
    const normalized = { ...args };
    for (const field of ["entry", "execution", "agentRunId", "outcome", "note", "receipt", "stepId"]) if (normalized[field] === null) delete normalized[field];
    return { ...normalized, agent: dispatch.agent, key: dispatch.agentKey,
      ...(args.outcome && binding.receipt ? { stepId: binding.receipt.stepId } : {}),
      ...(binding.entry ? { entry: binding.entry } : {}), ...(binding.execution ? { execution: binding.execution } : {}), ...(binding.agentRunId ? { agentRunId: binding.agentRunId } : {}), client: "codex" };
  }
  if (dispatch.key && args.key !== undefined && args.key !== dispatch.key) throw new Error("Role artifact key mismatch");
  if (name === "report_submit") {
    const stepReceipt = stepResponse?.receipt;
    if (!stepReceipt || args.actor !== dispatch.agent) throw new Error("Role report actor/run mismatch");
    if (args.runId !== undefined && args.runId !== stepReceipt.runId) throw new Error("Report run mismatch");
    return { ...args, runId: stepReceipt.runId };
  }
  if (name === "backlog_add") {
    const stepReceipt = stepResponse?.receipt;
    if (!stepReceipt || (args.runId !== undefined && args.runId !== stepReceipt.runId)) throw new Error("Scout run mismatch");
    return { ...args, runId: stepReceipt.runId };
  }
  return args;
}

export async function roleBridge(input, files, session, dispatch, operations = { listTools, callTool, checkSession }, fileBroker = null) {
  const logical = ROLE_TOOLS[dispatch.agent] ? dispatch.agent : "dev", domainNames = ROLE_TOOLS[logical];
  const domainTools = (await operations.listTools(input)).filter(tool => domainNames.includes(tool.name));
  if (domainTools.length !== domainNames.length || new Set(domainTools.map(tool => tool.name)).size !== domainNames.length) throw new Error("Role MCP allowlist incomplete");
  const noteLimit = domainTools.find(tool => tool.name === "agent_next")?.inputSchema?.properties?.note?.maxLength;
  const localTools = (fileBroker?.tools ?? []).map(tool => ({ ...tool, inputSchema: { type: "object", ...tool.inputSchema,
    properties: { ...tool.inputSchema?.properties, project: { type: "string", description: "Optional project slug; must match this role's bound project." } } } }));
  const presentedDomainTools = domainTools.map(tool => tool.name === "agent_next" && Number.isInteger(noteLimit) && noteLimit >= 0 && noteLimit <= 10000
    ? { ...tool, description: `${tool.description ?? ""} Each note must be at most ${noteLimit} characters; put detailed evidence in the report. Input validation errors may be corrected within the same current receipt and binding.` }
    : tool);
  const tools = [...presentedDomainTools, ...localTools], names = tools.map(tool => tool.name);
  if (new Set(names).size !== names.length) throw new Error("Role tool names conflict");
  const capability = randomUUID(); let stepResponse = null, done = false, requests = 0, pending = 0, queued = 0;
  const controller = new AbortController();
  let queue = Promise.resolve();
  const handlers = new Set();
  async function executeTool(message) {
    if (controller.signal.aborted || done || !names.includes(message.params?.name) || (!stepResponse && message.params.name !== "agent_next")) throw new Error("Role tool or run closed");
    const ownership = await operations.checkSession(files, session, input.binding);
    if (ownership.event !== "owned" || ownership.lifecycle !== "active" || ownership.client !== "codex") throw new Error("Role session no longer active");
    const name = message.params.name;
    if (operations.callTool === callTool) readInstalledTemplate(input.binding.root, "codex", dispatch.agent);
    if (controller.signal.aborted) throw new Error("Role bridge stopped");
    let args = domainNames.includes(name) ? boundArguments(name, message.params.arguments ?? {}, dispatch, stepResponse) : message.params.arguments;
    if (name === "agent_next" && args.note !== undefined && Number.isInteger(noteLimit) && noteLimit >= 0 && noteLimit <= 10000
      && (typeof args.note !== "string" || args.note.length > noteLimit)) throw new McpInputError("note", noteLimit);
    if (!domainNames.includes(name) && args && Object.hasOwn(args, "project")) {
      if (args.project !== dispatch.project) throw new Error("Local role project mismatch");
      args = { ...args }; delete args.project;
    }
    assertHandoffSubmission(input.binding.root, dispatch, name, args, stepResponse);
    if (dispatch.agent === "qa-verifier" && name === "agent_next" && args.outcome === "ok" && stepResponse?.step === "verify" && !fileBroker?.qaVerified()) throw new Error("QA verify requires actual browser, snapshot, console and network observations");
    const value = domainNames.includes(name) ? await operations.callTool(input, name, args, controller.signal) : await fileBroker.call(name, args, controller.signal);
    if (controller.signal.aborted) throw new Error("Role response arrived after stop");
    if (!domainNames.includes(name)) {
      const current = await operations.checkSession(files, session, input.binding);
      if (current.event !== "owned" || current.lifecycle !== "active" || current.client !== "codex") throw new Error("Local role result arrived after ownership ended");
    }
    if (name === "agent_next") {
      if (dispatch.commitHandoff && ["qa-verifier", "impl-verifier"].includes(dispatch.agent) && !value.done
        && !["report", "failed-report", "blocked-report"].includes(value.step)) throw new Error("Report-only continuation requires a current report step");
      if (typeof value.done !== "boolean" || (!value.done && (!value.receipt?.runId || !Number.isInteger(value.receipt.revision) || value.receipt.stepId !== value.step))
        || (dispatch.entry && !isDeepStrictEqual(value.entry, dispatch.entry))
        || (dispatch.execution && !isDeepStrictEqual(value.execution, dispatch.execution))
        || (dispatch.templateRelease && !isDeepStrictEqual(value.templateRelease, dispatch.templateRelease))
        || (!value.done && dispatch.agentRunId && value.receipt.runId !== dispatch.agentRunId)
        || (!value.done && dispatch.entry && value.agentRunId !== value.receipt.runId)) throw new Error("Role response binding mismatch");
      stepResponse = value; done = value.done === true;
    }
    return value?.mcpResult ?? { content: [{ type: "text", text: JSON.stringify(value) }], isError: false };
  }
  async function enqueueTool(message) {
    if (++requests > 100 || queued >= 32 || controller.signal.aborted) throw new Error("Role request limit or stop");
    queued++;
    const task = queue.then(() => executeTool(message));
    queue = task.catch(() => {});
    try { return await task; } finally { queued--; }
  }
  async function handleRequest(request, response) {
    if (request.url !== `/mcp/${capability}`) { response.writeHead(404); response.end(); return; }
    if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }); response.end(); return; }
    pending++; let requestId = null, requestTool = null;
    try {
      if (pending > 32 || controller.signal.aborted) throw new Error("Role request limit or stop");
      const chunks = []; let bytes = 0;
      for await (const chunk of request) { if ((bytes += chunk.length) > 65536) throw new Error("Bridge request too large"); chunks.push(chunk); }
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      requestId = message.id ?? null;
      if (message.method === "tools/call") requestTool = names.includes(message.params?.name) ? message.params.name : "unknown";
      let result;
      if (message.method === "initialize") result = { protocolVersion: message.params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "harness-role", version: "1" } };
      else if (message.method?.startsWith("notifications/")) { response.writeHead(202); response.end(); return; }
      else if (message.method === "tools/list") result = { tools };
      else if (message.method === "tools/call") result = await enqueueTool(message);
      else throw new Error("Unsupported role bridge method");
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    } catch (error) {
      if (requestTool !== null) {
        try { await operations.record?.(roleToolDiagnostic(logical, requestTool, error)); } catch { }
      }
      if (response.destroyed) return;
      let domainFailure = null;
      if (error instanceof McpDomainError && !controller.signal.aborted) {
        try {
          const current = await operations.checkSession(files, session, input.binding);
          if (!controller.signal.aborted && current.event === "owned" && current.lifecycle === "active" && current.client === "codex") domainFailure = error.body;
        } catch { domainFailure = null; }
      }
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: requestId, ...(domainFailure
        ? { result: { isError: true, content: [{ type: "text", text: JSON.stringify(domainFailure) }] } }
        : { error: error instanceof RoleFileInputError || error instanceof RoleCommandInputError || error instanceof RoleGitInputError || error instanceof McpInputError
        ? { code: -32602, message: error.message }
        : error instanceof RolePathMissingError || error instanceof RoleGitPathMissingError ? { code: -32004, message: error.message }
        : error instanceof RoleFileRevisionError ? { code: -32005, message: error.message }
        : error instanceof CommitHandoffRequired ? { code: -32006, message: error.message }
        : { code: -32000, message: "Role request refused; stop without bypassing permissions or ownership." } }) }));
    } finally { pending--; }
  }
  const server = createServer((request, response) => {
    const task = handleRequest(request, response);
    handlers.add(task);
    void task.finally(() => handlers.delete(task)).catch(() => response.destroy());
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}/mcp/${capability}`, result: () => ({ done, receipt: stepResponse }),
    abort: () => controller.abort(),
    close: async () => {
      controller.abort(); server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await Promise.allSettled([...handlers]);
      await fileBroker?.close();
      if (pending || queued) throw new Error("Role requests still pending");
    } };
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

export function stageVerifierPackage(verifier, scratch) {
  const root = path.join(scratch, ".agents/skills/reconciling-proposals-with-codebase");
  mkdirSync(path.dirname(root), { recursive: true });
  cpSync(path.dirname(verifier.path), root, { recursive: true, errorOnExist: true, force: false });
  const staged = verifierPackage(root), current = verifierPackage(path.dirname(verifier.path));
  if (staged.checksum !== verifier.checksum || current.checksum !== verifier.checksum || staged.files !== verifier.files) {
    throw new Error("Verifier package changed while staging; no model turn started");
  }
  return staged;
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

export class RoleExecutionUnavailable extends Error {
  constructor() {
    super("Role sandbox execution unavailable; no model turn started. Stagekeeper must fix runtime compatibility. Keep role permissions and unresolved ownership; do not request WSL, another client login or repeated initialization.");
    this.name = "RoleExecutionUnavailable";
    this.code = "codex-role-execution-unavailable";
  }
}

export async function verifyRoleExecution(server, scratch, agent, platform = process.platform, fileBroker = null) {
  if (["pm", "work-assigner"].includes(agent)) return;
  const marker = "harness-role-execution-ready";
  if (fileBroker) {
    try {
      const target = path.join(scratch, `execution-probe-${randomUUID()}.txt`);
      const written = fileBroker.call("role_file_write", { path: target, content: marker, expectedHash: null });
      const read = fileBroker.call("role_file_read", { path: target });
      if (read.text !== marker || read.hash !== written.hash) throw new Error("Native file probe differs");
      let refused = false;
      try { fileBroker.call("role_file_list", { path: path.parse(scratch).root }); } catch { refused = true; }
      if (!refused) throw new Error("Native file root denial differs");
      return;
    } catch { throw new RoleExecutionUnavailable(); }
  }
  const command = platform === "win32"
    ? [path.join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", `[Console]::Write('${marker}')`]
    : ["/bin/sh", "-c", `command -v cat >/dev/null && printf '${marker}'`];
  let result;
  try { result = await server.request("command/exec", { command, cwd: scratch, timeoutMs: 10000, outputBytesCap: 1024 }, 15000); }
  catch { throw new RoleExecutionUnavailable(); }
  if (result.exitCode !== 0 || result.stdout?.trim() !== marker) {
    throw new RoleExecutionUnavailable();
  }
}

export async function inspectHostPolicy(cli, config, scratch, files, session, binding, url, tools, toolTimeoutSec = null) {
  const child = spawn(cli.executable, [...cli.prefix, ...config.flatMap(value => ["-c", value]), "app-server", "--stdio", "--strict-config"], { cwd: scratch, env: childEnvironment(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const server = new AppServer(child), identity = { pid: child.pid, nonce: randomUUID() };
  let registered = false;
  try {
    if (!child.pid) throw new Error("Codex policy inspection did not start");
    await registerChild(files, session, binding, identity); registered = true;
    await server.request("initialize", { clientInfo: { name: "stagekeeper-policy-preflight", version: "1" } });
    const result = await server.request("config/read", { includeLayers: false, cwd: scratch });
    return inheritedPolicyOverrides(result.config, url, tools, toolTimeoutSec);
  } finally {
    await server.close();
    if (registered && server.closed) await settleChild(files, session, identity);
  }
}

export async function dispatchFreshRole(input, files, session, dispatch, operations = {}) {
  const runtime = { codexExecutable, verifierPackage, createRoleFiles, installedRoleRuntime, verifyRoleRuntime,
    createRoleCommandBackend, createRoleGit, createQaBrowser, prepareImplementationCopy, roleBridge, inspectHostPolicy, spawn,
    createAppServer: child => new AppServer(child), checkSession, listTools, callTool,
    record: event => process.stderr.write(JSON.stringify(event) + "\n"), ...operations };
  runtime.signal?.throwIfAborted();
  const owned = await runtime.checkSession(files, session, input.binding);
  if (owned.event !== "owned" || owned.lifecycle !== "active" || owned.client !== "codex") throw new Error("Active Codex session required");
  assertCommitHandoff(input.binding.root, dispatch);
  const reportOnly = ["qa-verifier", "impl-verifier"].includes(dispatch.agent) && dispatch.commitHandoff?.path === `docs/agents/${dispatch.agent}/${dispatch.key}.md`;
  if (!/^[a-z][a-z0-9-]*$/.test(dispatch.agent)) throw new Error("Invalid role");
  const role = readFileSync(safeTarget(input.binding.root, `.codex/agents/${dispatch.agent}.toml`), "utf8");
  const roleConfig = readCodexRole(role, ROLE_TOOLS[dispatch.agent] ? dispatch.agent : "dev", dispatch.agent);
  const cli = runtime.codexExecutable();
  const verifier = runtime.verifierPackage();
  const expected = JSON.parse(readFileSync(path.join(input.binding.root, "docs/harness/codex-package.json"), "utf8")).verifier;
  if (verifier.path !== expected.path || verifier.checksum !== expected.checksum) throw new Error("Verifier package changed; rerun $harness-init");
  let fileBroker = null, bridge = null, server = null, hostChild, implementationCopy = null;
  let registered = false, threadId, turnId, terminalTurnId, settled = false, turnRequested = false, monitor, ownershipTimer, ownershipPending, complete;
  let monitorStopped = false, interruptRequested = false, interruptPending; const reports = [];
  const interrupt = () => {
    bridge?.abort();
    if (interruptRequested || !threadId || !turnId || settled || server?.closed) return interruptPending;
    interruptRequested = true;
    interruptPending = server.request("turn/interrupt", { threadId, turnId });
    void interruptPending.catch(() => {});
    return interruptPending;
  };
  const abortRole = () => { void interrupt()?.catch(() => {}); };
  runtime.signal?.addEventListener("abort", abortRole, { once: true });
  try {
    const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), "harness-role-")), filesystem = rolePermissions(input, dispatch.agent, dispatch.key, scratch);
    if (reportOnly) filesystem[safeTarget(input.binding.root, dispatch.commitHandoff.path)] = "read";
    const roleVerifier = dispatch.agent === "plan-verifier" ? stageVerifierPackage(verifier, scratch) : null;
    if (roleVerifier) filesystem[path.dirname(roleVerifier.path)] = "read";
    const nativeFiles = ["win32", "darwin"].includes(process.platform) || dispatch.agent === "qa-verifier";
    let nativeFileBroker = nativeFiles ? runtime.createRoleFiles(filesystem, dispatch.agent) : null;
    fileBroker = nativeFileBroker;
    let nativeRuntime = null;
    if (nativeFiles && !reportOnly && !["pm", "work-assigner", "qa-verifier"].includes(dispatch.agent)) {
      try { nativeRuntime = runtime.installedRoleRuntime(); } catch (error) { if (error.code !== "ENOENT" || process.platform === "darwin") throw error; }
    }
    const commandLifecycle = { onSpawn: identity => registerChild(files, session, input.binding, identity), onSettled: identity => settleChild(files, session, identity),
      beforeActivate: async () => { runtime.signal?.throwIfAborted(); const state = await runtime.checkSession(files, session, input.binding); if (state.event !== "owned" || state.lifecycle !== "active") throw new Error("Native command owner no longer active"); } };
    if (nativeRuntime) { try { await runtime.verifyRoleRuntime(nativeRuntime, commandLifecycle); } catch { await commandLifecycle.beforeActivate(); throw new RoleExecutionUnavailable(); } }
    if (dispatch.agent === "impl-verifier" && !reportOnly) {
      if (!nativeRuntime || !dispatch.implementation?.targetCommit) throw new Error("Implementation verification requires its native runtime and bound target commit");
      implementationCopy = await runtime.prepareImplementationCopy({ root: input.binding.root, targetCommit: dispatch.implementation.targetCommit,
        planCommit: dispatch.planCommit, fileBroker: nativeFileBroker, lifecycle: commandLifecycle, signal: runtime.signal });
      filesystem[implementationCopy.copy] = "write";
      nativeFileBroker = runtime.createRoleFiles(filesystem, dispatch.agent); fileBroker = nativeFileBroker;
    }
    const commandBroker = nativeRuntime ? await runtime.createRoleCommandBackend({ root: implementationCopy?.copy ?? input.binding.root, scratch, agent: dispatch.agent, fileBroker: nativeFileBroker, runtime: nativeRuntime }, commandLifecycle) : nativeFileBroker;
    fileBroker = commandBroker;
    const nativeGit = nativeFiles && !["pm", "work-assigner", "qa-verifier", "impl-verifier"].includes(dispatch.agent);
    let localFiles = nativeGit ? runtime.createRoleGit({ root: input.binding.root, agent: dispatch.agent, fileBroker: nativeFileBroker, backend: commandBroker,
      planCommit: dispatch.planCommit ?? null, commitHandoff: dispatch.commitHandoff ?? null, commonDirectory: path.dirname(path.dirname(files.lock)) }, commandLifecycle) : commandBroker;
    if (implementationCopy) localFiles = { tools: [...commandBroker.tools, implementationGitTool],
      call: (name, args, signal) => name === implementationGitTool.name ? implementationCopy.call(args) : commandBroker.call(name, args, signal),
      close: () => commandBroker.close() };
    fileBroker = localFiles;
    if (dispatch.agent === "qa-verifier" && !reportOnly) fileBroker = withQaBrowser(localFiles, await runtime.createQaBrowser(input.config.qa ?? undefined));
    const tools = [...(ROLE_TOOLS[dispatch.agent] ?? ROLE_TOOLS.dev), ...(fileBroker?.tools.map(tool => tool.name) ?? [])];
    bridge = await runtime.roleBridge(input, files, session, { ...dispatch, project: input.config.project.slug },
      { listTools: runtime.listTools, callTool: runtime.callTool, checkSession: runtime.checkSession, record: runtime.record }, fileBroker);
    runtime.signal?.throwIfAborted();
    const config = [
      'approval_policy="never"', 'agents.enabled=false', 'features.multi_agent=false', 'features.apps=false', 'features.hooks=false', 'features.memories=false', 'features.goals=false', 'features.view_image=false', 'features.request_permissions_tool=false', 'features.code_mode.enabled=false', `web_search=${JSON.stringify(["feature-scout", "work-discoverer"].includes(dispatch.agent) ? "live" : "disabled")}`, 'project_doc_max_bytes=0',
      `features.shell_tool=${!nativeFiles && !["pm", "work-assigner", "qa-verifier"].includes(dispatch.agent)}`, 'features.unified_exec=false', 'default_permissions="harness-role"', 'permissions.harness-role.extends=":read-only"',
      `permissions.harness-role.filesystem={${Object.entries(filesystem).map(([file, access]) => `${JSON.stringify(file)}=${JSON.stringify(access)}`).join(",")}}`, 'permissions.harness-role.network.enabled=false',
      `mcp_servers={harness={url=${JSON.stringify(bridge.url)},enabled_tools=${JSON.stringify(tools)}}}`, 'shell_environment_policy.inherit="none"',
    ];
    const roleToolTimeout = nativeRuntime ? 900 : null;
    const inherited = await runtime.inspectHostPolicy(cli, config, scratch, files, session, input.binding, bridge.url, tools, roleToolTimeout);
    const child = runtime.spawn(cli.executable, [...cli.prefix, ...[...config, ...inherited].flatMap(value => ["-c", value]), "app-server", "--stdio", "--strict-config"], { cwd: scratch, env: { ...childEnvironment(), HARNESS_ROLE_CAPABILITY: randomUUID() }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    hostChild = { pid: child.pid, nonce: randomUUID() }; server = runtime.createAppServer(child);
    if (!child.pid) throw new Error("Codex process did not start");
    await registerChild(files, session, input.binding, hostChild); registered = true;
    await server.request("initialize", { clientInfo: { name: "stagekeeper-role", version: "1" }, capabilities: { experimentalApi: true } });
    child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n");
    const effective = await server.request("config/read", { includeLayers: false, cwd: scratch });
    assertRolePolicy(effective.config, filesystem, bridge.url, dispatch.agent, nativeFiles, nativeRuntime !== null, nativeGit, tools, roleToolTimeout);
    await verifyRoleExecution(server, scratch, dispatch.agent, process.platform, nativeFileBroker);
    const inventory = await server.request("skills/list", { cwds: [scratch], forceReload: true });
    const skills = (inventory.data ?? []).flatMap(value => value.skills ?? []);
    const isRoleVerifier = skill => roleVerifier !== null && skill.name === "reconciling-proposals-with-codebase" && realpathSync(skill.path) === realpathSync(roleVerifier.path);
    if (roleVerifier && skills.filter(isRoleVerifier).length !== 1) throw new Error("Actual staged verifier loader path differs");
    const nativeInstructions = nativeFiles && !["pm", "work-assigner"].includes(dispatch.agent) ? "\nNative file operations use only mcp__harness__role_file_read/list/search/write with absolute paths. role_file_read accepts maxLines 1..500 (default 200); follow nextLine until null to read the full file. Invalid read pagination (-32602) may be corrected within those bounds; permission or ownership refusals must not be bypassed. File writes require the current hash (null only for an absent file). These operations preserve role filesystem permissions. Literal search reports incomplete/truncated/skipped scans; finish reading the affected files before claiming a complete review. "
      + (nativeRuntime ? "Run build/test commands through mcp__harness__role_command_exec using relative paths in its fresh disposable repository snapshot. For repository-root cwd, omit cwd or use an empty string or exactly .; " + roleCommandTimeGuidance + " Invalid command parameters (-32602) may be corrected within those bounds without changing permissions. STAGEKEEPER_ROLE_SCRATCH points to a fresh copy of the supplied role scratch, including any prepared verification sketches and staged skill files. Original absolute repository/scratch paths cannot be used by commands. It excludes Git metadata, .env files and denied paths; no owner environment or network is available. All snapshot writes and generated outputs are discarded. Edit originals through guarded file tools and run a fresh command afterward. Record the snapshot hash and omissions in verification evidence; a zero exit alone does not cover omitted dependencies or original files changed afterward. Timeout, stop and output-limit are blocked/failed, never passed. " : "Shell commands, builds and tests are unavailable in this backend: report requested command checks as blocked, never passed. ")
      + (nativeGit ? "Git read checks use mcp__harness__role_git_read, never role_command_exec. Translate git diff/status/show/rev-parse checks in the supplied role or skill to its fixed operations. Select concrete permitted absolute file paths through file tools; directories, wildcards and repository-wide claims are unavailable. show/diff accept HEAD, the exact supplied planCommit, or commitHandoff.commit for its one confirmed path; show reads one file. diff compares committed content with current original bytes. status uses a private index copy and explicit files; ignore rules, rename tracking, filters and line-ending conversion are unavailable. Record its head, ref, file hashes and explicit-files scope. Original Git metadata stays private and unchanged; commit remains an owner handoff. " : "")
      + "Do not request WSL, another login, or permission escalation. Load the supplied verifier SKILL.md and its referenced files through role_file_read when required." : "";
    const handoffInstructions = dispatch.commitHandoff ? "\nThe briefing contains commitHandoff verified by the helper. This is a resume after the owner already committed that artifact, not a request to prepare it again. First call agent_next without outcome on the bound existing run. Read commitHandoff.absolutePath and continue at the current step's submission after commit. Use the relative commitHandoff.path and its exact commit for plan_submit or report_submit. commitPermission:false forbids creating a commit; it does not forbid submitting this already committed artifact. Do not rewrite it or request the same handoff again. If a real defect requires an edit, report the changed evidence and stop for a new owner commit; never submit changed bytes with the old commit."
      + (reportOnly ? " This is report recording only, including failed/blocked reports. The helper has verified these artifact bytes against the supplied commit. The report is read-only; no command, browser or verification copy is supplied. Do not repeat baseline, mutation or browser checks. Record the prepared verdict unchanged with report_submit and finish the current report step." : "") : "\nNo helper-confirmed commitHandoff was supplied. Perform the current server step. Existing planPath and planCommit describe prior context, not an artifact authorized for unchanged resubmission. When the current step is plan, execute the full planning procedure using current backlog evidence and owner feedback, prepare the required plan, and request its commit handoff. Do not treat commitHandoffPermission as confirmation of a handoff.";
    const implementationInstructions = implementationCopy ? "\nThis Codex adapter supplies implementation.copy as the detached verification copy and implementation.targetCommit as its resolved commit. The owner's repository is read-only except your report. Translate every git -C <copy> operation to implementation_git: identity for rev-parse and ancestry, changes for plan-to-target file lists, show for committed file contents, history for a file's commits, restore with ref plan or target for copy-only mutations, and status for differences from target. No raw Git command is needed. role_command_exec runs a fresh snapshot of this verification copy, not the owner's repository; run the configured verify commands using relative cwd. Make persistent mutation changes only in implementation.copy through implementation_git or guarded file tools. Build outputs are discarded after each command. Run and inspect baseline, required mutation assertion failures and restored baseline as the server instructions require. implementation.omitted lists protected files excluded before copying, including client metadata; implementation_git status compares permitted target files and reports those omissions separately. Missing protected metadata alone is not a restoration defect. If a planned product file or a required test dependency is omitted, report blocked. Keep the original verification/report procedure and never treat a blocked check as a pass." : "";
    const entryInstructions = "\nThe installed harness-codex fresh-thread helper has already created this role and checked its session, installation, effective permissions and execution backend. You are inside that helper now. Do not locate or invoke harness-codex, harness-session, prepare, or another client entry point; those are the caller's responsibility. Use the supplied briefing and MCP bridge. Your first MCP call must be mcp__harness__agent_next for the bound current run, without an outcome. A CLI helper not appearing in your role tools is expected and is not a missing dependency.";
    const thread = await server.request("thread/start", { cwd: scratch, ephemeral: true, baseInstructions: "You are a Stagekeeper role in a new independent context. Use only the supplied role and current server instructions. No parent conversation is provided.", developerInstructions: roleConfig.developer_instructions + nativeInstructions + implementationInstructions + handoffInstructions + entryInstructions, config: { "skills.config": skills.map(skill => ({ path: skill.path, enabled: isRoleVerifier(skill) })) } });
    threadId = thread.thread?.id;
    if (!threadId) throw new Error("Fresh thread identity missing");
    const completion = new Promise((resolve, reject) => { complete = message => {
      const item = message.params?.item;
      if (message.method === "item/completed" && message.params?.threadId === threadId && item?.type === "agentMessage" && item.phase !== "commentary" && typeof item.text === "string") reports.push(item.text);
      if (message.method === "transport/error") reject(new Error("Role transport failed"));
      if (message.method === "turn/completed" && message.params?.threadId === threadId) {
        if (turnId && message.params.turn?.id !== turnId) return;
        terminalTurnId = message.params.turn?.id;
        settled = true; if (message.params.turn?.status === "completed") resolve(); else reject(new Error("Role turn failed or interrupted"));
      }
    }; server.listeners.add(complete); });
    void completion.catch(() => {});
    runtime.signal?.throwIfAborted();
    const briefing = { project: input.config.project.slug, repository: input.binding.root, scratch, agent: dispatch.agent, key: dispatch.agentKey ?? null, boardKey: dispatch.key ?? null, planPath: dispatch.planPath, planCommit: dispatch.planCommit, executionMode: dispatch.commitHandoff ? "commit-handoff" : "step", commitHandoff: dispatch.commitHandoff ?? null, requiredVerificationPaths: dispatch.requiredVerificationPaths, qaBriefing: dispatch.qaBriefing,
      ...(implementationCopy ? { implementation: { targetCommit: implementationCopy.targetCommit, copy: implementationCopy.copy, omitted: implementationCopy.omitted, snapshotHash: implementationCopy.snapshot.snapshotHash } } : {}),
      entry: dispatch.entry ?? null, execution: dispatch.execution ?? null, installation: input.installation, templateRelease: dispatch.templateRelease, agentRunId: dispatch.agentRunId ?? null, commitPermission: false, commitHandoffPermission: owned.policy.commit, verifierPath: roleVerifier?.path };
    await runtime.record?.({ event: "role-briefing", agent: dispatch.agent, executionMode: briefing.executionMode, handoffConfirmed: briefing.commitHandoff !== null });
    runtime.signal?.throwIfAborted();
    turnRequested = true;
    const turn = await server.request("turn/start", { threadId, input: [{ type: "text", text: JSON.stringify(briefing) }] });
    turnId = turn.turn?.id;
    if (!turnId) throw new Error("Active turn identity missing");
    if (terminalTurnId && terminalTurnId !== turnId) { settled = false; throw new Error("Role terminal identity differs"); }
    if (runtime.signal?.aborted) await interrupt();
    const deadline = new Promise((_, reject) => { monitor = setTimeout(() => reject(new Error("Role turn deadline exceeded")), (reportOnly ? 2 : 15) * 60000); });
    const monitorOwnership = async () => {
      try { const state = await runtime.checkSession(files, session, input.binding); if (runtime.signal?.aborted || state.event !== "owned" || state.lifecycle !== "active") await interrupt(); }
      catch { bridge.abort(); if (!server.closed) server.child.kill(); }
      if (!monitorStopped && !settled) ownershipTimer = setTimeout(() => { ownershipPending = monitorOwnership(); }, 1000);
    };
    ownershipTimer = setTimeout(() => { ownershipPending = monitorOwnership(); }, 1000);
    await Promise.race([completion, deadline]);
    const result = bridge.result();
    if (!result.receipt) throw new Error("Role did not execute agent_next; no completion claimed");
    const report = reports.join("\n\n");
    if (report.length > 1024 * 1024 || report.includes(input.token) || /\b(?:hs_|hu_|ho_)[A-Za-z0-9_-]+/.test(report)) throw new Error("Role report unsafe or too large");
    return { event: result.done ? "done" : "paused", threadId, report, ...result };
  } finally {
    runtime.signal?.removeEventListener("abort", abortRole);
    clearTimeout(monitor);
    monitorStopped = true; clearTimeout(ownershipTimer);
    let processEnded = false;
    try {
      await ownershipPending;
      if (threadId && turnId && !settled && !server.closed) {
        await interrupt()?.catch(() => {});
        const limit = Date.now() + 20000;
        while (!settled && !server.closed && Date.now() < limit) await new Promise(resolve => setTimeout(resolve, 25));
      }
    } finally {
      try { if (server) { await server.close(); processEnded = true; } }
      finally { try { if (bridge) await bridge.close(); else await fileBroker?.close(); } finally { await implementationCopy?.close(); } }
    }
    if (registered && processEnded && server.closed && (!turnRequested || settled)) await settleChild(files, session, hostChild);
  }
}
