#!/usr/bin/env node
import { diagnosticIdentifier, managedWait, writeManagedDiagnostic } from "../runtime/managed-diagnostics.mjs";
import { runManagedPipelineStep } from "../runtime/managed-main-loop.mjs";
import { modelCaller } from "../runtime/runner-client.mjs";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gitRoot, stateFiles, checkSession, startSession, requestStop, releaseSession } from "../runtime/local-session.mjs";
import { connectionInput, verifyProject, verifyCodexSupport, callTool } from "../runtime/mcp-client.mjs";
import { codexExecutable, dispatchFreshRole, RoleExecutionUnavailable } from "../runtime/codex-thread.mjs";
import { CodexPlatformUnsupported, supportsCodexPlatform } from "../runtime/codex-platform.mjs";
import { installedRoleRuntime } from "../runtime/role-command-backend.mjs";
import { RUNTIME_PROTOCOL } from "../lib/execution/client-runtime.mjs";
import { verifierPackage } from "../runtime/codex-agent.mjs";
import { AppServer, APPROVAL_SERVER, RolePolicyMismatch, requireHelperRegistrations, storedConnectionHeadersHelper } from "../runtime/codex-server.mjs";
import { codexModelEnvironment } from "../runtime/model-transport.mjs";
import { confirmCommitHandoff } from "../runtime/commit-handoff.mjs";
import { recoverMacosCommands } from "../runtime/macos-recovery.mjs";
import { verifierTarget } from "../runtime/verifier-dispatch.mjs";
import { qaBoardInputs } from "../runtime/qa/input-paths.mjs";
import { verifierWorkflowFile } from "../runtime/report-artifacts.mjs";
import { CodexRoleFilesMoved } from "../runtime/template-installation.mjs";

export class CodexRoleUnsupported extends Error {
  constructor() {
    super("Implementation verification (impl-verify) is not available on Codex yet; no role run started. Continue this item from Claude Code, or remove impl-verify from the Pipeline tab so items that have not started skip it.");
    this.name = "CodexRoleUnsupported";
    this.code = "codex-role-unsupported";
  }
}

export class ApprovalServerLeft extends AggregateError {
  constructor(failure, rollback) {
    const detail = error => String(error?.message ?? error).replace(/\s+/g, " ").trim();
    super([failure, rollback], `Registering the approval server ${APPROVAL_SERVER} failed (${detail(failure)}), and its removal could not be confirmed (${detail(rollback)}). ${APPROVAL_SERVER} may still be registered. Remove it by hand with: codex mcp remove ${APPROVAL_SERVER}`);
    this.name = "ApprovalServerLeft";
    this.code = "codex-approval-server-left";
  }
}

export const MCP_HEADERS_HELPER_CODEX = "0.148.0";

export class CodexVersionUnsupported extends Error {
  constructor(version) {
    super(`Stagekeeper's MCP servers need Codex ${MCP_HEADERS_HELPER_CODEX} or later, and this Codex reports ${version ?? "no version"}. Update Codex, then run $harness-init again.`);
    this.name = "CodexVersionUnsupported";
    this.code = "codex-version-unsupported";
  }
}

function supportsHeadersHelper(version) {
  const match = /^codex-cli (\d+)\.(\d+)\.(\d+)(-)?/.exec(version ?? "");
  if (!match) return false;
  const actual = match.slice(1, 4).map(Number), floor = MCP_HEADERS_HELPER_CODEX.split(".").map(Number);
  const differs = actual.findIndex((part, index) => part !== floor[index]);
  return differs === -1 ? !match[4] : actual[differs] > floor[differs];
}

export function dispatchBinding(next, workspaces) {
  if (next.action !== "dispatch") throw new Error("Current pipeline is not dispatchable");
  if (next.agent === "impl-verifier" && process.platform !== "darwin") throw new CodexRoleUnsupported();
  const item = next.key !== undefined;
  if (item && next.format !== null && next.format !== "slots-v1") throw new Error("Unsupported item pipeline format");
  if (next.format === "slots-v1" && (!next.entry?.runId || !next.entry?.entryId || !next.entry?.slotId)) throw new Error("Bound dispatch missing entry");
  if (item && next.agent === "doc-auditor" && next.format === "slots-v1") {
    const { agent, entry, key, templateRelease, modelTarget } = next;
    if (entry.slotId !== next.node || (next.agentNext !== undefined && !isDeepStrictEqual(next.agentNext, { agent, entry }))) {
      throw new Error("Document audit assignment mismatch. Refresh pipeline_next.");
    }
    return { agent, key, entry: { ...entry }, ...(templateRelease && { templateRelease }), ...(modelTarget && { modelTarget }) };
  }
  const keyed = workspaces.some(ws => ws.agent === next.agent) || ["plan-verifier", "qa-verifier", "impl-verifier"].includes(next.agent);
  if (keyed && !next.key) throw new Error("Workspace/verifier requires an item key");
  return { ...(next.modelTarget ? { modelTarget: next.modelTarget } : {}), agent: next.agent, key: next.key, agentKey: keyed ? next.key : undefined, entry: next.entry, ...(next.execution ? { execution: next.execution } : {}), ...(next.templateRelease ? { templateRelease: next.templateRelease } : {}), ...(next.agentRunId ? { agentRunId: next.agentRunId } : {}) };
}

export function codexFailure(error, session = null) {
  if (error instanceof RoleExecutionUnavailable || error instanceof CodexRoleUnsupported || error instanceof CodexPlatformUnsupported || error instanceof ApprovalServerLeft || error instanceof CodexVersionUnsupported || error instanceof CodexRoleFilesMoved) {
    return { event: "error", session, code: error.code, reason: error.message };
  }
  if (error instanceof RolePolicyMismatch) {
    return { event: "error", session, code: error.code, reason: `Codex settings for this role differ from the Stagekeeper role policy in: ${error.settings.map(setting => diagnosticIdentifier(setting) ?? "a setting whose name is not shown").join(", ")}. No model turn started. Change or remove these keys in your Codex config.toml (user or project). If they are not set there, the installed Codex applies Stagekeeper role settings differently and Stagekeeper needs an update. Keep ownership until owned work is quiescent. No completion is claimed.` };
  }
  return { event: "error", session, code: "codex-refused", reason: "Codex configuration, runtime, binding, permission or server check failed. Keep ownership until owned work is quiescent; resolve with $harness-init. No completion is claimed." };
}

export const qaWorkflowFile = verifierWorkflowFile;

async function configureRegistrations(cli, registrations, helper, root, environment) {
  const server = new AppServer(spawn(cli.executable, [...cli.prefix, "app-server", "--stdio", "--strict-config"], { cwd: root, env: codexModelEnvironment(environment), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }));
  try { await requireHelperRegistrations(server, registrations, helper, root); } finally { await server.close(); }
}

export async function registerMcpServers(cli, server, root, environment = process.env) {
  if (!supportsHeadersHelper(cli.version)) throw new CodexVersionUnsupported(cli.version);
  const codex = args => execFileSync(cli.executable, [...cli.prefix, ...args], { env: environment, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const removeApprovalServer = () => {
    codex(["mcp", "remove", APPROVAL_SERVER]);
    try { codex(["mcp", "get", APPROVAL_SERVER, "--json"]); }
    catch (error) {
      if (String(error?.stderr ?? "").includes(`No MCP server named '${APPROVAL_SERVER}' found`)) return;
      throw error;
    }
    throw new Error(`${APPROVAL_SERVER} is still registered after removal`);
  };
  const registrations = { harness: `${server}/api/mcp`, [APPROVAL_SERVER]: `${server}/api/mcp/owner` };
  const helper = storedConnectionHeadersHelper(server);
  for (const [name, url] of Object.entries(registrations)) codex(["mcp", "add", name, "--url", url]);
  try {
    await configureRegistrations(cli, registrations, helper, root, environment);
  } catch (error) {
    try { removeApprovalServer(); } catch (rollback) { throw new ApprovalServerLeft(error, rollback); }
    throw error;
  }
  for (const name of Object.keys(registrations)) console.log(JSON.stringify({ event: "mcp-registered", client: "codex", server: name, protocol: RUNTIME_PROTOCOL }));
}

function optionsFor(argv) {
  const [operation, ...args] = argv;
  if (!["prepare", "next", "dispatch", "stop", "release", "complete-init"].includes(operation)) throw new Error("Unknown Codex operation");
  const options = { operation };
  const accepted = new Set(["root", "server", "session", "key", "commit", "propose", "briefing", "handoff-commit", "retry-qa", "retry-impl", "abandoned"]);
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].slice(2), value = args[i + 1];
    if (!args[i].startsWith("--") || !accepted.has(name) || Object.hasOwn(options, name) || !value || value.startsWith("--")) throw new Error("Invalid Codex arguments");
    options[name] = value;
  }
  if (operation === "prepare") {
    if (options.session || !["yes", "no"].includes(options.commit) || !["yes", "no"].includes(options.propose)) throw new Error("Prepare requires explicit commit/propose policies");
  } else if (options.commit || options.propose) throw new Error("Stored policy cannot be replaced");
  if (["next", "dispatch", "stop", "release"].includes(operation) && !options.session) throw new Error("Session required");
  if (operation === "complete-init" && (options.session || options.key)) throw new Error("Init cannot dispatch a role");
  if (options.abandoned !== undefined && (operation !== "release" || options.abandoned !== "yes")) throw new Error("Only release accepts --abandoned yes");
  return { ...options, root: options.root ?? "." };
}

async function main() {
  let options;
  try {
    options = optionsFor(process.argv.slice(2));
    if (!["stop", "release"].includes(options.operation) && !supportsCodexPlatform()) throw new CodexPlatformUnsupported();
    if (!["stop", "release"].includes(options.operation) && process.platform === "darwin") installedRoleRuntime();
    const location = gitRoot(options.root), files = stateFiles(location.directory);
    if (["stop", "release"].includes(options.operation)) {
      if (options.operation === "release") await recoverMacosCommands(files, options.session);
      const result = await (options.operation === "stop" ? requestStop(files, options.session)
        : releaseSession(files, options.session, { abandoned: options.abandoned === "yes" }));
      console.log(JSON.stringify(result)); process.exitCode = result.event === "error" ? 1 : 0; return;
    }
    const input = connectionInput(location.root, { ...options, client: "codex" });
    if (options.operation === "complete-init") {
      await verifyProject(input); await verifyCodexSupport(input);
      const metadata = JSON.parse(readFileSync(join(location.root, "docs/harness/codex-package.json"), "utf8"));
      const verifier = verifierPackage();
      if (metadata.verifier?.path !== verifier.path || metadata.verifier.checksum !== verifier.checksum) throw new Error("Verifier package changed");
      const cli = codexExecutable();
      console.log(JSON.stringify({ event: "cli-selected", ...cli }));
      await registerMcpServers(cli, input.server, location.root);
      await callTool(input, "project_sync", { workspaces: input.config.workspaces, language: input.config.language });
      console.log(JSON.stringify({ event: "project-synced", client: "codex", protocol: RUNTIME_PROTOCOL }));
      await verifyProject(input); await verifyCodexSupport(input);
      console.log(JSON.stringify({ event: "connected", client: "codex", protocol: RUNTIME_PROTOCOL, runtimeVerificationRequired: true })); return;
    }
    if (options.operation === "prepare") {
      await verifyProject(input); await verifyCodexSupport(input);
      const state = await startSession(files, input.binding, { client: "codex", commit: options.commit === "yes", propose: options.propose === "yes", host: process.env.HARNESS_SESSION_HOST_ID ?? null });
      console.log(JSON.stringify(state)); return;
    }
    const owned = await checkSession(files, options.session, input.binding);
    if (owned.event !== "owned" || owned.lifecycle !== "active" || owned.client !== "codex" || owned.mode !== "foreground") throw new Error("Active Codex foreground session required; a watch session cannot be adopted by ID");
    input.modelCaller = modelCaller(options.session, "codex", "foreground");
    const pipeline = await callTool(input, "pipeline_next", options.key ? { key: options.key } : {});
    if (options.operation === "next") { console.log(JSON.stringify({ event: "next", session: options.session, policy: owned.policy, pipeline })); return; }
    let next = options.key ? pipeline : pipeline.head, commitHandoff;
    if (options["retry-qa"] !== undefined) {
      if (options["retry-qa"] !== "yes" || next.action !== "wait" || next.on !== "qa") throw new Error("Explicit QA retry requires a current QA failure");
      next = { ...next, ...next.resume, action: "dispatch" };
    }
    if (options["retry-impl"] !== undefined) {
      if (options["retry-impl"] !== "yes" || options["retry-qa"] !== undefined || next.action !== "wait" || next.on !== "impl-verify") throw new Error("Explicit implementation verification retry requires a current failure");
      next = { ...next, ...next.resume, action: "dispatch" };
    }
    if (next.action === "wait" && next.on === "handoff" && options["handoff-commit"]) {
      commitHandoff = confirmCommitHandoff(location.root, options.key, next, options["handoff-commit"]);
      next = { ...next, ...next.resume, action: "dispatch" };
    } else if (options["handoff-commit"]) throw new Error("No current handoff to continue");
    if (next.modelTarget && (next.action === "dispatch" || next.action === "accept" || (owned.policy.commit && next.action === "wait" && next.on === "handoff" && next.resume))) {
      if (!next.key && !owned.policy.propose) throw new Error("New-work permission is disabled for this session");
      const result = await runManagedPipelineStep(input, files, options.session, next.modelTarget);
      console.log(JSON.stringify({ event: "model-step", key: next.key, model: result.model }));
      return;
    }
    if (next.action !== "dispatch") {
      if (next.modelTarget || next.action === "wait") writeManagedDiagnostic(managedWait(next));
      console.log(JSON.stringify({ event: "paused", session: options.session, pipeline }));
      return;
    }
    if (!next.key && !owned.policy.propose) throw new Error("New-work permission is disabled for this session");
    const dispatch = dispatchBinding(next, input.config.workspaces);
    let qaInputs;
    if (commitHandoff) dispatch.commitHandoff = commitHandoff;
    if (dispatch.key) {
      const board = await callTool(input, "board_get", { key: dispatch.key });
      dispatch.planPath = board.planPath; dispatch.planCommit = board.planCommit;
      if (dispatch.agent === "impl-verifier") {
        const target = verifierTarget(location.root, board, dispatch.key);
        dispatch.planCommit = target.planCommit; dispatch.implementation = { targetCommit: target.targetCommit };
      }
    }
    if (dispatch.agent === "plan-verifier") {
      if (!options.briefing || !dispatch.planPath || !dispatch.planCommit) throw new Error("Verifier needs current plan and selected verification paths");
      const text = readFileSync(options.briefing, "utf8");
      if (text.length > 24000) throw new Error("Verifier briefing too large");
      const briefing = JSON.parse(text);
      if (Object.keys(briefing).some(name => name !== "requiredVerificationPaths") || !Array.isArray(briefing.requiredVerificationPaths) || !briefing.requiredVerificationPaths.length || briefing.requiredVerificationPaths.some(value => typeof value !== "string" || !value.trim())) throw new Error("Verifier briefing must contain only requiredVerificationPaths");
      dispatch.requiredVerificationPaths = briefing.requiredVerificationPaths;
    } else if (dispatch.agent === "qa-verifier") {
      if (!options.briefing || !input.config.qa) throw new Error("QA requires explicit test configuration and build identity briefing");
      const text = readFileSync(options.briefing, "utf8");
      if (text.length > 4000) throw new Error("QA briefing too large");
      const briefing = JSON.parse(text);
      if (Object.keys(briefing).some(name => !["targetCommit", "testBuildIdentity"].includes(name)) || !/^[0-9a-f]{7,40}$/.test(briefing.targetCommit ?? "") || typeof briefing.testBuildIdentity !== "string" || !briefing.testBuildIdentity.trim()) throw new Error("QA briefing requires only targetCommit and observed testBuildIdentity");
      const board = await callTool(input, "board_get", { key: dispatch.key });
      const report = board.reports?.filter(report => report.actor === board.agent && report.agentRunId).at(-1);
      if (!report || report.commit !== briefing.targetCommit) throw new Error("QA briefing target differs from the implementation report");
      execFileSync("git", ["-C", location.root, "merge-base", "--is-ancestor", briefing.targetCommit, "HEAD"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      const changed = execFileSync("git", ["-C", location.root, "diff", "--name-only", briefing.targetCommit], { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim().split(/\r?\n/).filter(Boolean);
      if (changed.some(name => !qaWorkflowFile(name, dispatch.key))) throw new Error("Product files changed since the QA implementation target");
      dispatch.qaBriefing = briefing;
      if (!commitHandoff) {
        qaInputs = qaBoardInputs(input.config, dispatch.key, board, briefing.targetCommit);
        dispatch.planCommit = qaInputs.plan?.commit;
      }
    } else if (options.briefing) throw new Error("Only independent verifiers accept a minimal briefing");
    const cli = codexExecutable();
    console.log(JSON.stringify({ event: "cli-selected", ...cli }));
    console.log(JSON.stringify({ session: options.session, ...await dispatchFreshRole(input, files, options.session, dispatch, { codexExecutable: () => cli, qaInputs }) }));
  } catch (error) {
    console.log(JSON.stringify(codexFailure(error, options?.session ?? null))); process.exitCode = 1;
  }
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/harness-codex.mjs")) void main();
