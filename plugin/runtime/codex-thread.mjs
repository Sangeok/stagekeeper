import { managedProfileDenials, runIsolatedModelTurn } from "./model-transport.mjs";
import { withModelAttempt } from "./model-attempt.mjs";
import { parseRole } from "./codex-agent.mjs";
import { fileURLToPath } from "node:url";
import { connectionInput } from "./mcp-client.mjs";
import { readInstalledTemplate } from "./template-installation.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { AppServer, childEnvironment, assertRolePolicy, inheritedPolicyOverrides } from "./codex-server.mjs";
export { AppServer, childEnvironment, assertRolePolicy, inheritedPolicyOverrides, roleCommandPath } from "./codex-server.mjs";
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { ROLE_TOOLS, codexRoleFile, verifierPackage, readCodexRole } from "./codex-agent.mjs";
import { callTool, listTools, McpDomainError, McpInputError } from "./mcp-client.mjs";
import { checkSession, readGuardOwnerWriteDiagnostic, registerChild, settleChild, settleMacosCommandChild, gitRoot, WatchFailure } from "./local-session.mjs";
import { safeTarget } from "./file-ownership.mjs";
import { createRoleFiles, expectedAbsentRead, isExpectedAbsentRead, isInitialFileAbsence, RoleFileInputError, RoleFileRevisionError, RolePathMissingError } from "./role-files.mjs";
import { roleFileAbsencePolicy } from "./codex-role-file-absence.mjs";
import { roleCommandLengthGuidance, roleCommandTimeGuidance, RoleCommandInputError } from "./role-commands.mjs";
import { createRoleCommandBackend, installedRoleRuntime, verifyRoleRuntime } from "./role-command-backend.mjs";
import { createQaBrowser, withQaBrowser } from "./qa-browser.mjs";
import { createRoleGit, RoleGitInputError, RoleGitPathMissingError } from "./role-git.mjs";
import { codexExecutable } from "./codex-executable.mjs";
import { assertCommitHandoff, assertHandoffSubmission, CommitHandoffRequired } from "./commit-handoff.mjs";
import { createFileReadDiagnostics, markQaAgentNext, qaAgentNextDiagnostic, recordFileDiagnostic as recordSafeDiagnostic, roleToolDiagnostic } from "./role-tool-diagnostics.mjs";
import { ROLE_TRANSPORT_DIAGNOSTIC, roleTransportDiagnosticRow, roleTransportSystemCode } from "./role-transport-diagnostics.mjs";
import { readStateDiagnostic, stateDiagnostic } from "./state-diagnostics.mjs";
import { implementationGitTool, prepareImplementationCopy } from "./implementation-copy.mjs";
import { isQaReportRecovery, qaAgentNextArguments, qaAgentNextClose, qaAgentNextRead, qaAgentNextTool } from "./qa-agent-next.mjs";
import { qaInputInstructions, qaInputPaths } from "./qa/input-paths.mjs";
import { hidePlanHandoffInput, isPlanHandoffRoleTool } from "./resident-git-recovery.mjs";
export { codexExecutable } from "./codex-executable.mjs";

export function rolePermissions(input, agent, key, scratch, managed = false) {
  const root = input.binding.root, workspace = input.config.workspaces.find(ws => ws.agent === agent);
  const filesystem = { ":root": "deny", ...(["pm", "work-assigner"].includes(agent) ? {} : { ":minimal": "read" }), [root]: "read", [scratch]: "write", [path.join(homedir(), ".codex")]: "deny",
    [path.join(root, ".git")]: "read", [path.join(root, ".codex")]: "read", [path.join(root, ".claude")]: "deny" };
  const runnerState = gitRoot(root).directory;
  filesystem[path.dirname(runnerState)] = ["pm", "work-assigner"].includes(agent) ? "deny" : "read";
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
  if (managed || process.platform === "darwin") {
    filesystem[path.join(root, ".git")] = "deny";
    filesystem[path.dirname(runnerState)] = "deny";
  }
  if (managed) Object.assign(filesystem, managedProfileDenials(root));
  return filesystem;
}

const auditFields = new Set(["agent", "outcome", "receipt", "note"]);
const isBoundAudit = dispatch => dispatch.agent === "doc-auditor" && dispatch.key && dispatch.entry;
const isQaHandoff = dispatch => dispatch.agent === "qa-verifier" && dispatch.commitHandoff != null;
const qaFields = new Set(["qa", "project", "actor", "key", "path", "commit", "runId"]);

function qaReportTool(tool) {
  const status = { type: "string", enum: ["pass", "fail", "blocked"] };
  const scenario = { type: "object", additionalProperties: false, required: ["id", "status", "expected", "actual", "evidence"],
    properties: { id: { type: "string" }, status, expected: { type: "string" }, actual: { type: "string" },
      evidence: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 10 } } };
  const qa = { type: "object", additionalProperties: false, required: ["verdict", "targetCommit", "baseUrl", "scenarios"],
    properties: { verdict: status, targetCommit: { type: "string", description: "The implementation commit observed during QA." },
      baseUrl: { type: ["string", "null"] }, scenarios: { type: "array", items: scenario, minItems: 1, maxItems: 50 } } };
  return { ...tool, description: "Submit the prepared QA evidence unchanged. The helper supplies the confirmed report path, report commit, role, item and run.",
    inputSchema: { type: "object", properties: { qa }, required: ["qa"], additionalProperties: false } };
}

function auditTool(tool) {
  const properties = Object.fromEntries(Object.entries(tool.inputSchema?.properties ?? {}).filter(([name]) => auditFields.has(name)));
  return { ...tool, description: "This audit is already bound. Call agent_next with agent doc-auditor only to read. Submit the current receipt with each outcome. Return to the parent if the assignment has changed.",
    inputSchema: { type: "object", properties, required: ["agent"], additionalProperties: false } };
}

export function boundArguments(name, args, dispatch, stepResponse) {
  if (args.project !== undefined && args.project !== dispatch.project) throw new Error("Role project mismatch");
  if ((name === "board_get" || name === "plan_submit") && Object.hasOwn(args, "planHandoff")) throw new McpInputError();
  if (name === "plan_submit" && Object.hasOwn(args, "commit") && typeof args.commit !== "string") throw new McpInputError();
  if (name === "agent_next") {
    if (args.agent !== undefined && args.agent !== dispatch.agent) throw new Error("Role agent mismatch");
    if (args.key != null && args.key !== dispatch.agentKey) throw new Error("Role key mismatch");
    const stepReceipt = stepResponse?.receipt;
    if (args.outcome && (!stepResponse || !isDeepStrictEqual(args.receipt, stepReceipt))) throw new McpInputError("receipt");
    const binding = stepResponse ?? dispatch;
    if (args.entry && !isDeepStrictEqual(args.entry, binding.entry)) throw new Error("Pipeline entry mismatch");
    if (args.execution && !isDeepStrictEqual(args.execution, binding.execution)) throw new Error("Pipeline execution mismatch");
    if (args.agentRunId && args.agentRunId !== binding.agentRunId) throw new Error("Agent run mismatch");
    if (isBoundAudit(dispatch)) {
      if (args.modelProof !== undefined || args.dispatchRef !== undefined || args.execution != null
        || (args.stepId != null && args.stepId !== stepReceipt?.stepId)
        || (!args.outcome && (args.receipt != null || args.note != null))) throw new McpInputError();
      return { agent: dispatch.agent, entry: dispatch.entry, client: dispatch.roleClient ?? "codex",
        ...(binding.agentRunId && { agentRunId: binding.agentRunId }),
        ...(args.outcome && { outcome: args.outcome, receipt: stepReceipt, stepId: stepReceipt.stepId, note: args.note }) };
    }
    const normalized = { ...args };
    for (const field of ["entry", "execution", "agentRunId", "outcome", "note", "receipt", "stepId"]) if (normalized[field] === null) delete normalized[field];
    return { ...normalized, agent: dispatch.agent, key: dispatch.agentKey,
      ...(args.outcome && binding.receipt ? { stepId: binding.receipt.stepId } : {}),
      ...(binding.entry ? { entry: binding.entry } : {}), ...(binding.execution ? { execution: binding.execution } : {}), ...(binding.agentRunId ? { agentRunId: binding.agentRunId } : {}), client: dispatch.roleClient ?? "codex" };
  }
  if (dispatch.key && args.key !== undefined && args.key !== dispatch.key) throw new Error("Role artifact key mismatch");
  if (name === "report_submit") {
    const stepReceipt = stepResponse?.receipt;
    const bound = isQaHandoff(dispatch);
    const actor = bound && args.actor === undefined ? dispatch.agent : args.actor;
    if (!stepReceipt || actor !== dispatch.agent) throw new Error("Role report actor/run mismatch");
    if (args.runId !== undefined && args.runId !== stepReceipt.runId) throw new Error("Report run mismatch");
    if (bound) {
      if (!args.qa || typeof args.qa !== "object" || Array.isArray(args.qa) || Object.keys(args).some(field => !qaFields.has(field))) throw new McpInputError();
      const { path, commit } = dispatch.commitHandoff;
      return { actor: dispatch.agent, key: dispatch.key, path, commit, ...args, runId: stepReceipt.runId };
    }
    return { ...args, runId: stepReceipt.runId };
  }
  if (name === "backlog_add") {
    const stepReceipt = stepResponse?.receipt;
    if (!stepReceipt || (args.runId !== undefined && args.runId !== stepReceipt.runId)) throw new Error("Scout run mismatch");
    return { ...args, runId: stepReceipt.runId };
  }
  return args;
}

function roleToolErrorCode(error) {
  if (error instanceof RoleFileInputError || error instanceof RoleCommandInputError || error instanceof RoleGitInputError || error instanceof McpInputError) return -32602;
  if (error instanceof RolePathMissingError || error instanceof RoleGitPathMissingError) return -32004;
  if (error instanceof RoleFileRevisionError) return -32005;
  if (error instanceof CommitHandoffRequired) return -32006;
  return -32000;
}

export async function roleBridge(input, files, session, dispatch, operations = { listTools, callTool, checkSession }, fileBroker = null) {
  const ownerClient = dispatch.ownerClient ?? "codex", roleClient = dispatch.roleClient ?? "codex";
  const logical = ROLE_TOOLS[dispatch.agent] ? dispatch.agent : "dev";
  const domainNames = operations.settlingPlanHandoff ? ROLE_TOOLS[logical].filter(isPlanHandoffRoleTool) : ROLE_TOOLS[logical];
  const domainTools = (await operations.listTools(input)).filter(tool => domainNames.includes(tool.name));
  if (domainTools.length !== domainNames.length || new Set(domainTools.map(tool => tool.name)).size !== domainNames.length) throw new Error("Role MCP allowlist incomplete");
  const noteLimit = domainTools.find(tool => tool.name === "agent_next")?.inputSchema?.properties?.note?.maxLength;
  const boundedNote = Number.isInteger(noteLimit) && noteLimit >= 0 && noteLimit <= 10000;
  const qaRecovery = isQaReportRecovery(input, dispatch, operations);
  const qaNoteLimit = boundedNote ? noteLimit : 500;
  const localTools = (fileBroker?.tools ?? []).filter(tool => !operations.settlingPlanHandoff || isPlanHandoffRoleTool(tool.name))
    .map(tool => ({ ...tool, inputSchema: { type: "object", ...tool.inputSchema,
    properties: { ...tool.inputSchema?.properties, project: { type: "string", description: "Optional project slug; must match this role's bound project." } } } }));
  const presentedDomainTools = domainTools.map(tool => tool.name === "report_submit" && isQaHandoff(dispatch) ? qaReportTool(tool)
    : tool.name === "agent_next" && qaRecovery ? qaAgentNextTool(tool, qaNoteLimit)
    : tool.name === "agent_next" && isBoundAudit(dispatch) ? auditTool(tool)
    : tool.name === "agent_next" && boundedNote
    ? { ...tool, description: `${tool.description ?? ""} Each note must be at most ${noteLimit} characters; put detailed evidence in the report. Input validation errors may be corrected within the same current receipt and binding.` }
    : hidePlanHandoffInput(tool));
  const tools = [...presentedDomainTools, ...localTools], names = tools.map(tool => tool.name);
  if (new Set(names).size !== names.length) throw new Error("Role tool names conflict");
  const absence = roleFileAbsencePolicy(input, dispatch, roleClient, names, operations.roleFilePermission);
  const capability = randomUUID(); let stepResponse = null, done = false, requests = 0, pending = 0, queued = 0;
  let absenceApproved = false, handedOff = false;
  let implementationAgent = operations.fileReadImplementationAgent ?? dispatch.agent;
  const fileReads = roleClient === "codex" && typeof input.binding.root === "string" && names.includes("role_file_read")
    ? createFileReadDiagnostics(() => ({ root: input.binding.root, scratch: operations.scratch, config: input.config,
      agent: dispatch.agent, key: dispatch.key, implementationAgent, stage: stepResponse?.step, qaInputPaths: operations.qaInputPaths }), operations.record)
    : null;
  const controller = new AbortController();
  let queue = Promise.resolve();
  const handlers = new Set();
  async function executeTool(message, progress) {
    const { qaNext } = progress;
    if (controller.signal.aborted || done || !names.includes(message.params?.name) || (!stepResponse && message.params.name !== "agent_next")) throw new Error("Role tool or run closed");
    markQaAgentNext(qaNext, "access", "ownership");
    const ownership = await operations.checkSession(files, session, input.binding);
    if (ownership.event !== "owned" || ownership.lifecycle !== "active" || ownership.client !== ownerClient) throw new Error("Role session no longer active");
    const name = message.params.name;
    const modelProof = await operations.authorizeTool?.(name, message.params.arguments ?? {}, message);
    if (operations.callTool === callTool) readInstalledTemplate(input.binding.root, roleClient, dispatch.agent);
    if (controller.signal.aborted) throw new Error("Role bridge stopped");
    progress.stage = "arguments";
    markQaAgentNext(qaNext, "arguments");
    const supplied = message.params.arguments;
    let args = qaNext ? qaAgentNextArguments(supplied === undefined ? {} : supplied, input, dispatch, stepResponse, qaNoteLimit)
      : domainNames.includes(name) ? boundArguments(name, supplied ?? {}, dispatch, stepResponse) : supplied;
    if (name === "agent_next" && !qaNext && args.note !== undefined && boundedNote
      && (typeof args.note !== "string" || args.note.length > noteLimit)) throw new McpInputError("note", noteLimit);
    if (!domainNames.includes(name) && args && Object.hasOwn(args, "project")) {
      if (args.project !== dispatch.project) throw new Error("Local role project mismatch");
      args = { ...args }; delete args.project;
    }
    if (operations.authorizeTool && name === "agent_next" && args.outcome === "handoff" && dispatch.key) {
      const expected = dispatch.entry?.slotId === "plan" ? `docs/plans/${dispatch.key}.md` : `docs/agents/${dispatch.agent}/${dispatch.key}.md`;
      if (args.note !== expected && args.note !== safeTarget(input.binding.root, expected)) throw new RoleFileInputError(`For this commit handoff, send the artifact path alone as note: ${expected}`);
    }
    progress.stage = "handoff";
    markQaAgentNext(qaNext, "guard");
    assertHandoffSubmission(input.binding.root, dispatch, name, args, stepResponse);
    if (dispatch.agent === "qa-verifier" && name === "agent_next" && args.outcome === "ok" && stepResponse?.step === "verify" && !fileBroker?.qaVerified()) throw new Error("QA verify requires actual browser, snapshot, console and network observations");
    progress.stage = "call";
    const callInput = modelProof ? { ...input, modelProof } : input;
    if (name === "agent_next") absenceApproved = false;
    let value;
    try {
      value = qaNext ? await operations.callTool(callInput, name, args, controller.signal, qaNext)
        : domainNames.includes(name) ? await operations.callTool(callInput, name, args, controller.signal) : await fileBroker.call(name, args, controller.signal);
    } catch (error) {
      if (name !== "role_file_read" || !absenceApproved || !isInitialFileAbsence(error) || !absence.allowsRead(args)) throw error;
      value = expectedAbsentRead(absence.target);
    }
    markQaAgentNext(qaNext, "response", "ownership");
    if (controller.signal.aborted) throw new Error("Role response arrived after stop");
    markQaAgentNext(qaNext, "response", "response");
    if (!domainNames.includes(name)) {
      const current = await operations.checkSession(files, session, input.binding);
      if (controller.signal.aborted && isExpectedAbsentRead(value)) throw new Error("Role response arrived after stop");
      if (current.event !== "owned" || current.lifecycle !== "active" || current.client !== ownerClient) throw new Error("Local role result arrived after ownership ended");
    }
    if (fileReads && name === "board_get" && dispatch.key && value?.backlogItem?.key === dispatch.key && args.key === dispatch.key) implementationAgent = value.agent;
    fileReads?.settled(name, args, value);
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
      handedOff ||= args.outcome === "handoff";
      absenceApproved = !handedOff && absence?.allowsStep(value) === true;
    }
    return value?.mcpResult ?? { content: [{ type: "text", text: JSON.stringify(value) }], isError: false };
  }
  async function enqueueTool(message, progress) {
    if (++requests > 100 || queued >= 32 || controller.signal.aborted) {
      markQaAgentNext(progress.qaNext, "access", "closed");
      throw new Error("Role request limit or stop");
    }
    queued++;
    const task = queue.then(async () => {
      try { return await executeTool(message, progress); }
      catch (error) {
        if (message.params?.name === "role_file_read") fileReads?.failed(message.params.arguments, roleToolErrorCode(error));
        throw error;
      }
    });
    queue = task.catch(() => {});
    try { return await task; } finally { queued--; }
  }
  async function handleRequest(request, response) {
    if (request.url !== `/mcp/${capability}`) { response.writeHead(404); response.end(); return; }
    if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }); response.end(); return; }
    const progress = { stage: "access" };
    const recordQaNext = (error, complete) => {
      if (!progress.qaNext) return;
      try { void Promise.resolve(operations.record?.(qaAgentNextDiagnostic(progress.qaNext, error, complete))).catch(() => {}); } catch { }
    };
    pending++; let requestId = null, requestTool = null;
    try {
      if (pending > 32 || controller.signal.aborted) throw new Error("Role request limit or stop");
      const chunks = []; let bytes = 0;
      for await (const chunk of request) { if ((bytes += chunk.length) > 65536) throw new Error("Bridge request too large"); chunks.push(chunk); }
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      requestId = message.id ?? null;
      if (message.method === "tools/call") requestTool = names.includes(message.params?.name) ? message.params.name : "unknown";
      if (qaRecovery && requestTool === "agent_next") {
        const args = message.params.arguments;
        progress.qaNext = { operation: args && Object.hasOwn(args, "outcome") ? "close" : "read", stage: "access", reason: null, transportAttempted: false };
      }
      let result;
      if (message.method === "initialize") result = { protocolVersion: message.params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "harness-role", version: "1" } };
      else if (message.method?.startsWith("notifications/")) { response.writeHead(202); response.end(); return; }
      else if (message.method === "tools/list") result = { tools };
      else if (message.method === "tools/call") result = await enqueueTool(message, progress);
      else throw new Error("Unsupported role bridge method");
      const body = JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
      response.writeHead(200, { "Content-Type": "application/json" });
      recordQaNext(undefined, true);
      response.end(body);
    } catch (error) {
      if (requestTool !== null) {
        try {
          const diagnostic = roleToolDiagnostic(logical, requestTool, error);
          if (isQaHandoff(dispatch) && requestTool === "report_submit") diagnostic.stage = progress.stage;
          if (progress.qaNext && diagnostic.reason === "unclassified") diagnostic.reason = qaAgentNextDiagnostic(progress.qaNext, error).reason;
          await operations.record?.(diagnostic);
        } catch { }
      }
      if (response.destroyed) { recordQaNext(error); return; }
      let domainFailure = null;
      if (error instanceof McpDomainError && !controller.signal.aborted) {
        try {
          const current = await operations.checkSession(files, session, input.binding);
          if (!controller.signal.aborted && current.event === "owned" && current.lifecycle === "active" && current.client === ownerClient) domainFailure = error.body;
        } catch { domainFailure = null; }
        if (!domainFailure && progress.qaNext?.transportAttempted) markQaAgentNext(progress.qaNext, "response", "ownership");
      }
      recordQaNext(error);
      const code = roleToolErrorCode(error);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: requestId, ...(domainFailure
        ? { result: { isError: true, content: [{ type: "text", text: JSON.stringify(domainFailure) }] } }
        : { error: { code, message: code === -32000 ? "Role request refused; stop without bypassing permissions or ownership." : error.message } }) }));
    } finally { pending--; }
  }
  const server = createServer((request, response) => {
    const task = handleRequest(request, response);
    handlers.add(task);
    void task.finally(() => handlers.delete(task)).catch(() => response.destroy());
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}/mcp/${capability}`, result: () => ({ done, receipt: stepResponse }),
    absenceInstructions: absence?.instructions ?? "",
    abort: () => controller.abort(),
    close: async () => {
      controller.abort(); server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await Promise.allSettled([...handlers]);
      fileReads?.clear();
      await fileBroker?.close();
      if (pending || queued) throw new Error("Role requests still pending");
    } };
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
    createRoleCommandBackend, createRoleGit, createQaBrowser, prepareImplementationCopy, roleBridge, verifyRoleExecution, inspectHostPolicy, spawn,
    createAppServer: child => new AppServer(child), checkSession, listTools, callTool,
    record: event => process.stderr.write(JSON.stringify(event) + "\n"), ...operations };
  runtime.signal?.throwIfAborted();
  const owned = await runtime.checkSession(files, session, input.binding);
  if (dispatch.modelTarget && !operations.modelAttempt) {
    return withModelAttempt({ input, files, session, target: dispatch.modelTarget, actor: dispatch.agent, parent: operations.parentAttempt, dispatchReceipt: operations.dispatchReceipt }, handle => {
      handle.onPhase?.("role-initialization");
      const roleInput = connectionInput(input.binding.root, { server: input.server, client: handle.client,
        explicitLoopbackServer: input.explicitLoopbackServer === true });
      if (!isDeepStrictEqual(input.binding, roleInput.binding)) throw new Error("Role installation belongs to another checkout.");
      return dispatchFreshRole({ ...roleInput, modelWrites: handle.write }, files, session, { ...dispatch, ownerClient: owned.client, roleClient: handle.client,
        templateRelease: dispatch.modelTarget.roleTemplateRelease ?? dispatch.templateRelease }, { ...operations, modelAttempt: handle });
    });
  }
  if (owned.event !== "owned" || owned.lifecycle !== "active" || owned.client !== (dispatch.ownerClient ?? "codex")) throw new Error("Active Codex session required");
  assertCommitHandoff(input.binding.root, dispatch);
  const reportOnly = ["qa-verifier", "impl-verifier"].includes(dispatch.agent) && dispatch.commitHandoff?.path === `docs/agents/${dispatch.agent}/${dispatch.key}.md`;
  const settlingPlanHandoff = operations.settlingPlanHandoff === true;
  const qaRecovery = isQaReportRecovery(input, dispatch, operations);
  if (!/^[a-z][a-z0-9-]*$/.test(dispatch.agent)) throw new Error("Invalid role");
  const isClaude = dispatch.roleClient === "claude";
  const roleFile = isClaude ? `.claude/agents/${dispatch.agent}.md` : codexRoleFile(dispatch.agent);
  const roleTarget = safeTarget(input.binding.root, roleFile);
  if (!isClaude && !existsSync(roleTarget)) readInstalledTemplate(input.binding.root, "codex", dispatch.agent);
  const role = readFileSync(roleTarget, "utf8");
  const roleConfig = isClaude ? { developer_instructions: parseRole(role).instruction } : readCodexRole(role, ROLE_TOOLS[dispatch.agent] ? dispatch.agent : "dev", dispatch.agent);
  const cli = operations.modelAttempt ? null : runtime.codexExecutable();
  const verifier = isClaude ? runtime.verifierPackage(fileURLToPath(new URL("../skills/reconciling-proposals-with-codebase/", import.meta.url))) : runtime.verifierPackage();
  if (!isClaude) {
    const expected = JSON.parse(readFileSync(path.join(input.binding.root, "docs/harness/codex-package.json"), "utf8")).verifier;
    if (verifier.path !== expected.path || verifier.checksum !== expected.checksum) throw new Error("Verifier package changed; rerun $harness-init");
  }
  let fileBroker = null, bridge = null, server = null, hostChild, implementationCopy = null;
  let registered = false, threadId, turnId, terminalTurnId, settled = false, turnRequested = false, monitor, ownershipTimer, ownershipPending, complete;
  let monitorStopped = false, interruptRequested = false, interruptPending; const reports = [];
  let firstFailure, stopObservingTransport, spawnFailed = false, stopRequested = false, monitorTerminationRequested = false, processExited = false;
  let exitCode = null, exitSignal = null;
  const matchingTerminal = () => Boolean(settled && turnId && terminalTurnId === turnId);
  const observeFailure = (cause, error) => {
    if (firstFailure || stopRequested || runtime.signal?.aborted || matchingTerminal()
      || (monitorStopped && !(spawnFailed && cause === "process-error"))) return;
    const firstCause = processExited ? "process-exit" : cause;
    firstFailure = { firstCause, systemCode: null, ownership: null, priorTerminal: settled ? terminalTurnId : undefined };
    try {
      if (!(error instanceof Error)) return;
      if (firstCause === "ownership-check") {
        const ownerWrite = readGuardOwnerWriteDiagnostic(error);
        if (ownerWrite) firstFailure.ownership = ownerWrite;
        else {
          const trusted = error instanceof WatchFailure && error.diagnostic;
          const state = trusted ? readStateDiagnostic(error) : stateDiagnostic("operation", undefined, error);
          if (trusted || state.systemCode) firstFailure.ownership = state;
        }
      } else {
        firstFailure.systemCode = roleTransportSystemCode(firstCause, error.code);
      }
    } catch { }
  };
  const observeTransport = (cause, details) => {
    if (cause === "exit") { processExited = true; ({ exitCode, exitSignal } = details); return; }
    if (cause === "process-close" && !processExited && details) ({ exitCode, exitSignal } = details);
    if (cause !== "transport-notification" || complete) observeFailure(cause, details);
  };
  const interrupt = () => {
    bridge?.abort();
    if (interruptRequested || !threadId || !turnId || settled || server?.closed) return interruptPending;
    interruptRequested = true;
    interruptPending = server.request("turn/interrupt", { threadId, turnId });
    void interruptPending.catch(() => {});
    return interruptPending;
  };
  const abortRole = () => { stopRequested = true; void interrupt()?.catch(() => {}); };
  runtime.signal?.addEventListener("abort", abortRole, { once: true });
  try {
    const scratch = mkdtempSync(path.join(realpathSync.native(tmpdir()), "harness-role-")), filesystem = rolePermissions(input, dispatch.agent, dispatch.key, scratch, Boolean(operations.modelAttempt));
    if (reportOnly) filesystem[safeTarget(input.binding.root, dispatch.commitHandoff.path)] = "read";
    if (settlingPlanHandoff) {
      for (const [target, permission] of Object.entries(filesystem)) {
        if (permission === "write" && target !== scratch) filesystem[target] = "read";
      }
    }
    const roleVerifier = dispatch.agent === "plan-verifier" ? stageVerifierPackage(verifier, scratch) : null;
    if (roleVerifier) filesystem[path.dirname(roleVerifier.path)] = "read";
    const nativeFiles = settlingPlanHandoff || ["win32", "darwin"].includes(process.platform) || dispatch.agent === "qa-verifier";
    let nativeFileBroker = nativeFiles ? runtime.createRoleFiles(filesystem, dispatch.agent) : null;
    fileBroker = nativeFileBroker;
    let nativeRuntime = null;
    if (nativeFiles && !reportOnly && !settlingPlanHandoff && !["pm", "work-assigner", "qa-verifier"].includes(dispatch.agent)) {
      try { nativeRuntime = runtime.installedRoleRuntime(); } catch (error) { if (operations.modelAttempt || error.code !== "ENOENT" || process.platform === "darwin") throw error; }
    }
    const commandLifecycle = { onSpawn: identity => registerChild(files, session, input.binding, identity), onSettled: identity => settleChild(files, session, identity),
      ...(owned.client === "codex" ? {
        onMacosCommandSettled: (child, onWriteFailure) => settleMacosCommandChild(files, session, input.binding, child, onWriteFailure),
        onMacosCommandDiagnostic: runtime.record,
      } : {}),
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
    const tools = [...(ROLE_TOOLS[dispatch.agent] ?? ROLE_TOOLS.dev), ...(fileBroker?.tools.map(tool => tool.name) ?? [])]
      .filter(name => !settlingPlanHandoff || isPlanHandoffRoleTool(name));
    const qaPaths = qaInputPaths(input, dispatch, operations.qaInputs, nativeFileBroker);
    bridge = await runtime.roleBridge(input, files, session, { ...dispatch, project: input.config.project.slug },
      { listTools: runtime.listTools, callTool: runtime.callTool, checkSession: runtime.checkSession, record: runtime.record, authorizeTool: operations.modelAttempt?.authorize, qaReportRecovery: qaRecovery, settlingPlanHandoff,
        scratch, roleFilePermission: nativeFileBroker?.permission, fileReadImplementationAgent: operations.fileReadImplementationAgent, qaInputPaths: qaPaths }, fileBroker);
    runtime.signal?.throwIfAborted();
    const config = [
      'approval_policy="never"', 'agents.enabled=false', 'features.multi_agent=false', 'features.apps=false', 'features.hooks=false', 'features.memories=false', 'features.goals=false', 'features.view_image=false', 'features.request_permissions_tool=false', 'features.code_mode.enabled=false', `web_search=${JSON.stringify(["feature-scout", "work-discoverer"].includes(dispatch.agent) ? "live" : "disabled")}`, 'project_doc_max_bytes=0',
      `features.shell_tool=${!nativeFiles && !["pm", "work-assigner", "qa-verifier"].includes(dispatch.agent)}`, 'features.unified_exec=false', 'default_permissions="harness-role"', 'permissions.harness-role.extends=":read-only"',
      `permissions.harness-role.filesystem={${Object.entries(filesystem).map(([file, access]) => `${JSON.stringify(file)}=${JSON.stringify(access)}`).join(",")}}`, 'permissions.harness-role.network.enabled=false',
      `mcp_servers={harness={url=${JSON.stringify(bridge.url)},enabled_tools=${JSON.stringify(tools)}}}`, 'shell_environment_policy.inherit="none"',
    ];
    const roleToolTimeout = nativeRuntime ? 900 : null;
    const commandInstructions = !isClaude && tools.includes("role_command_exec") ? "\n" + roleCommandLengthGuidance : "";
    const qaInstructions = qaPaths ? qaInputInstructions : "";
    const nativeInstructions = settlingPlanHandoff
      ? "\nRead the committed plan and use plan_submit with its exact relative path and commit string. Then finish the original role with its current agent_next receipt. Repository changes and commands are unavailable during this handoff."
      : nativeFiles && !["pm", "work-assigner"].includes(dispatch.agent) ? "\nNative file operations use only mcp__harness__role_file_read/list/search/write with absolute paths. role_file_read accepts maxLines 1..500 (default 200); follow nextLine until null to read the full file. Invalid read pagination (-32602) may be corrected within those bounds; permission or ownership refusals must not be bypassed. File writes require the current hash (null only for an absent file). These operations preserve role filesystem permissions. Literal search reports incomplete/truncated/skipped scans; finish reading the affected files before claiming a complete review. "
      + (nativeRuntime ? "Run build/test commands through mcp__harness__role_command_exec using relative paths in its fresh disposable repository snapshot. For repository-root cwd, omit cwd or use an empty string or exactly .; " + roleCommandTimeGuidance + " Invalid command parameters (-32602) may be corrected within those bounds without changing permissions. STAGEKEEPER_ROLE_SCRATCH points to a fresh copy of the supplied role scratch, including any prepared verification sketches and staged skill files. Original absolute repository/scratch paths cannot be used by commands. It excludes Git metadata, .env files and denied paths; no owner environment or network is available. All snapshot writes and generated outputs are discarded. Edit originals through guarded file tools and run a fresh command afterward. Record the snapshot hash and omissions in verification evidence; a zero exit alone does not cover omitted dependencies or original files changed afterward. Timeout, stop and output-limit are blocked/failed, never passed. " : "Shell commands, builds and tests are unavailable in this backend: report requested command checks as blocked, never passed. ")
      + (nativeGit ? "Git read checks use mcp__harness__role_git_read, never role_command_exec. Translate git diff/status/show/rev-parse checks in the supplied role or skill to its fixed operations. Select concrete permitted absolute file paths through file tools; directories, wildcards and repository-wide claims are unavailable. show/diff accept HEAD, the exact supplied planCommit, or commitHandoff.commit for its one confirmed path; show reads one file. diff compares committed content with current original bytes. status uses a private index copy and explicit files; ignore rules, rename tracking, filters and line-ending conversion are unavailable. Record its head, ref, file hashes and explicit-files scope. Original Git metadata stays private and unchanged; commit remains an owner handoff. " : "")
      + "Do not request WSL, another login, or permission escalation. Load the supplied verifier SKILL.md and its referenced files through role_file_read when required." : "";
    const submission = isQaHandoff(dispatch)
      ? "Call report_submit with only qa. Preserve the prepared verdict, scenarios and evidence. qa.targetCommit identifies the observed implementation build. The helper binds the separate report commit, relative path, actor, key and run."
      : "Use the relative commitHandoff.path and its exact commit for plan_submit or report_submit.";
    const handoffInstructions = dispatch.commitHandoff ? "\nThe briefing contains commitHandoff verified by the helper. This is a resume after the owner already committed that artifact, not a request to prepare it again. " + (qaRecovery ? qaAgentNextRead : "First call agent_next without outcome on the bound existing run.") + " Read commitHandoff.absolutePath and continue at the current step's submission after commit. " + submission + " commitPermission:false forbids creating a commit; it does not forbid submitting this already committed artifact. Do not rewrite it or request the same handoff again. If a real defect requires an edit, report the changed evidence and stop for a new owner commit; never submit changed bytes with the old commit."
      + (reportOnly ? " This is report recording only, including failed/blocked reports. The helper has verified these artifact bytes against the supplied commit. The report is read-only; no command, browser or verification copy is supplied. Do not repeat baseline, mutation or browser checks. Record the prepared verdict unchanged with report_submit and finish the current report step." : "") : "\nNo helper-confirmed commitHandoff was supplied. Perform the current server step. Existing planPath and planCommit describe prior context, not an artifact authorized for unchanged resubmission. When the current step is plan, execute the full planning procedure using current backlog evidence and owner feedback, prepare the required plan, and request its commit handoff. Do not treat commitHandoffPermission as confirmation of a handoff.";
    const absenceInstructions = bridge.absenceInstructions ?? "";
    const implementationInstructions = implementationCopy ? "\nThis Codex adapter supplies implementation.copy as the detached verification copy and implementation.targetCommit as its resolved commit. The owner's repository is read-only except your report. Translate every git -C <copy> operation to implementation_git: identity for rev-parse and ancestry, changes for plan-to-target file lists, show for committed file contents, history for a file's commits, restore with ref plan or target for copy-only mutations, and status for differences from target. No raw Git command is needed. role_command_exec runs a fresh snapshot of this verification copy, not the owner's repository; run the configured verify commands using relative cwd. Make persistent mutation changes only in implementation.copy through implementation_git or guarded file tools. Build outputs are discarded after each command. Run and inspect baseline, required mutation assertion failures and restored baseline as the server instructions require. implementation.omitted lists protected files excluded before copying, including client metadata; implementation_git status compares permitted target files and reports those omissions separately. Missing protected metadata alone is not a restoration defect. If a planned product file or a required test dependency is omitted, report blocked. Keep the original verification/report procedure and never treat a blocked check as a pass." : "";
    const entryInstructions = "\nThe installed harness-codex fresh-thread helper has already created this role and checked its session, installation, effective permissions and execution backend. You are inside that helper now. Do not locate or invoke harness-codex, harness-session, prepare, or another client entry point; those are the caller's responsibility. Use the supplied briefing and MCP bridge. "
      + (qaRecovery ? `Use mcp__harness__agent_next with {} for the first call. ${qaAgentNextClose}` : "Your first MCP call must be mcp__harness__agent_next for the bound current run, without an outcome.")
      + " A CLI helper not appearing in your role tools is expected and is not a missing dependency.";
    const planPath = qaPaths ? qaPaths.plan && operations.qaInputs.plan.path : dispatch.planPath;
    const briefing = { project: input.config.project.slug, repository: input.binding.root, scratch, agent: dispatch.agent, key: dispatch.agentKey ?? null, boardKey: dispatch.key ?? null, planPath, planCommit: dispatch.planCommit, executionMode: dispatch.commitHandoff ? "commit-handoff" : "step", commitHandoff: dispatch.commitHandoff ?? null, requiredVerificationPaths: dispatch.requiredVerificationPaths, qaBriefing: dispatch.qaBriefing,
      ...(qaPaths && { qaInputPaths: qaPaths }),
      ...(implementationCopy ? { implementation: { targetCommit: implementationCopy.targetCommit, copy: implementationCopy.copy, omitted: implementationCopy.omitted, snapshotHash: implementationCopy.snapshot.snapshotHash } } : {}),
      entry: dispatch.entry ?? null, execution: dispatch.execution ?? null, ...(!qaRecovery && { installation: input.installation }), templateRelease: dispatch.templateRelease, agentRunId: dispatch.agentRunId ?? null, commitPermission: false, commitHandoffPermission: owned.policy.commit, verifierPath: roleVerifier?.path };
    if (operations.modelAttempt) {
      if (!nativeFiles) throw new Error("Managed models need the native role file broker.");
      const handle = operations.modelAttempt;
      handle.onPhase?.("role-backend");
      if (nativeFileBroker && !reportOnly) await runtime.verifyRoleExecution(null, scratch, dispatch.agent, process.platform, nativeFileBroker);
      const outcome = await runIsolatedModelTurn({ ...handle, cwd: scratch, url: bridge.url, tools,
        instructions: roleConfig.developer_instructions + nativeInstructions + commandInstructions + qaInstructions + absenceInstructions + implementationInstructions + handoffInstructions +
          "\nExecute the assigned role through the supplied Stagekeeper MCP tools. Read files with role_file_read/list/search and run allowed checks with role_command_exec. Always call agent_next first and send each outcome before returning. For a commit handoff the note must contain only the exact artifact path and no other words. After the handoff receipt stop immediately so the main loop can commit it.",
        prompt: JSON.stringify(briefing), signal: runtime.signal, timeoutMs: (reportOnly ? 2 : 15) * 60000,
        onTurn: handle.started, onTerminal: handle.settled,
        onSpawn: identity => registerChild(files, session, input.binding, identity), onSettled: identity => settleChild(files, session, identity) });
      const result = bridge.result();
      if (!result.receipt || typeof outcome.report !== "string" || outcome.report.length > 1024 * 1024 || outcome.report.includes(input.token)
        || /\b(?:hs_|hu_|ho_)[A-Za-z0-9_-]+/.test(outcome.report)) throw new Error("Role did not return a safe receipt and report.");
      return { event: result.done ? "done" : "paused", threadId: outcome.id, model: outcome.model, report: outcome.report, ...result };
    }
    const inherited = await runtime.inspectHostPolicy(cli, config, scratch, files, session, input.binding, bridge.url, tools, roleToolTimeout);
    let child;
    try {
      child = runtime.spawn(cli.executable, [...cli.prefix, ...[...config, ...inherited].flatMap(value => ["-c", value]), "app-server", "--stdio", "--strict-config"], { cwd: scratch, env: { ...childEnvironment(), HARNESS_ROLE_CAPABILITY: randomUUID() }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) { observeFailure("process-error", error); throw error; }
    hostChild = { pid: child.pid, nonce: randomUUID() }; server = runtime.createAppServer(child);
    try { stopObservingTransport = server.observeTransport?.(observeTransport); } catch { }
    if (!child.pid) { spawnFailed = true; throw new Error("Codex process did not start"); }
    await registerChild(files, session, input.binding, hostChild); registered = true;
    await server.request("initialize", { clientInfo: { name: "stagekeeper-role", version: "1" }, capabilities: { experimentalApi: true } });
    try { child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n"); }
    catch (error) { observeFailure("stdin-error", error); throw error; }
    const effective = await server.request("config/read", { includeLayers: false, cwd: scratch });
    assertRolePolicy(effective.config, filesystem, bridge.url, dispatch.agent, nativeFiles, nativeRuntime !== null, nativeGit, tools, roleToolTimeout);
    await verifyRoleExecution(server, scratch, dispatch.agent, process.platform, nativeFileBroker);
    const inventory = await server.request("skills/list", { cwds: [scratch], forceReload: true });
    const skills = (inventory.data ?? []).flatMap(value => value.skills ?? []);
    const isRoleVerifier = skill => roleVerifier !== null && skill.name === "reconciling-proposals-with-codebase" && realpathSync(skill.path) === realpathSync(roleVerifier.path);
    if (roleVerifier && skills.filter(isRoleVerifier).length !== 1) throw new Error("Actual staged verifier loader path differs");
    const thread = await server.request("thread/start", { cwd: scratch, ephemeral: true, baseInstructions: "You are a Stagekeeper role in a new independent context. Use only the supplied role and current server instructions. No parent conversation is provided.", developerInstructions: roleConfig.developer_instructions + nativeInstructions + commandInstructions + qaInstructions + absenceInstructions + implementationInstructions + handoffInstructions + entryInstructions, config: { "skills.config": skills.map(skill => ({ path: skill.path, enabled: isRoleVerifier(skill) })) } });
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
    await runtime.record?.({ event: "role-briefing", agent: dispatch.agent, executionMode: briefing.executionMode, handoffConfirmed: briefing.commitHandoff !== null });
    if (reportOnly && dispatch.agent === "qa-verifier") await runtime.beforeQaReportTurn?.();
    runtime.signal?.throwIfAborted();
    turnRequested = true;
    const turn = await server.request("turn/start", { threadId, input: [{ type: "text", text: JSON.stringify(briefing) }] });
    turnId = turn.turn?.id;
    if (!turnId) throw new Error("Active turn identity missing");
    if (terminalTurnId && terminalTurnId !== turnId) { settled = false; throw new Error("Role terminal identity differs"); }
    if (runtime.signal?.aborted) await interrupt();
    const deadline = new Promise((_, reject) => { monitor = setTimeout(() => reject(new Error("Role turn deadline exceeded")), (reportOnly ? 2 : 15) * 60000); });
    const monitorOwnership = async () => {
      let checking = true;
      try {
        const state = await runtime.checkSession(files, session, input.binding);
        checking = false;
        if (runtime.signal?.aborted || state.event !== "owned" || state.lifecycle !== "active") {
          stopRequested = true;
          await interrupt();
        }
      } catch (error) {
        if (checking) observeFailure("ownership-check", error);
        bridge.abort();
        if (!server.closed) {
          monitorTerminationRequested = true;
          server.child.kill();
        }
      }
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
    try {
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
      if (registered && processEnded && server.closed && (!turnRequested || matchingTerminal())) {
        const result = await settleChild(files, session, hostChild);
        if (result.event === "settled" && reportOnly && dispatch.agent === "qa-verifier") await runtime.qaReportSettled?.();
      }
    } finally {
      try { stopObservingTransport?.(); } catch { }
      if (spawnFailed) observeFailure("process-error");
      if (firstFailure && (!turnId || firstFailure.priorTerminal !== turnId)) {
        const { firstCause, systemCode, ownership } = firstFailure;
        const diagnostic = roleTransportDiagnosticRow({ event: ROLE_TRANSPORT_DIAGNOSTIC, role: dispatch.agent,
          firstCause, systemCode, ownership, monitorTerminationRequested, exitCode, exitSignal,
          turnStartRequested: turnRequested, turnStarted: Boolean(turnId), matchingTerminal: matchingTerminal() });
        if (diagnostic) recordSafeDiagnostic(runtime.record, diagnostic);
      }
    }
  }
}
