import path from "node:path";
import { isExactFilePath, isExpectedAbsentRead, readPathForm, RoleFileInputError, RoleFileRevisionError, RolePathMissingError } from "./role-files.mjs";
import { isRoleCommandInputReason, roleCommandInputReason, RoleCommandInputError } from "./role-commands.mjs";
import { RoleGitInputError, RoleGitPathMissingError } from "./role-git.mjs";
import { McpDomainError, McpInputError } from "./mcp-client.mjs";
import { readNativeCommandDiagnostic } from "./native-command-diagnostics.mjs";
import { CommitHandoffRequired } from "./commit-handoff.mjs";
import { ROLE_TOOLS } from "./codex-agent.mjs";
import { residentRoleReportPath } from "./report-artifacts.mjs";
import { qaFileReadFields, qaFileReadLookup } from "./qa-file-read-diagnostics.mjs";

const reasons = new Map([
  ["Handoff submission tool mismatch", "handoff-tool"], ["Handoff submission path mismatch", "handoff-path"],
  ["Handoff submission commit mismatch", "handoff-commit"], ["Handoff submission receipt mismatch", "handoff-receipt"],
  ["Invalid handoff artifact", "handoff-content"], ["Prepared handoff file differs from confirmed commit", "handoff-content"],
  ["Handoff execution binding changed", "binding"], ["Confirmed handoff changed", "binding"],
  ["Absolute file path required", "file-path"], ["Device and network paths refused", "file-path"],
  ["Ambiguous Windows path refused", "file-path"], ["File permission refused", "file-permission"],
  ["File alias refused", "file-alias"], ["Hard-linked file refused", "file-alias"],
  ["Only the current acceptance report may be written", "acceptance-write-scope"],
  ["Main-loop project mismatch", "binding"], ["Main-loop client mismatch", "binding"],
  ["Text file too large or unsupported", "file-type-or-size"], ["Binary file refused", "file-type-or-size"],
  ["Read page too large", "file-page-size"], ["Directory required", "file-type-or-size"],
  ["Directory too large", "file-scan-size"], ["Invalid scan pagination", "invalid-input"],
  ["Unexpected file arguments", "invalid-input"], ["Invalid guarded text write", "invalid-input"],
  ["Literal search text required", "invalid-input"],
  ["File changed while opening", "file-changed"], ["File changed while reading", "file-changed"],
  ["File revision changed during write", "file-changed"], ["Temporary file ownership changed", "file-changed"],
  ["Role file broker closed", "closed"], ["Role file operation unavailable", "file-operation"],
  ["Role tool or run closed", "closed"], ["Role request limit or stop", "limit-or-stop"],
  ["Role session no longer active", "ownership"], ["Role bridge stopped", "ownership"],
  ["Role response arrived after stop", "ownership"], ["Local role result arrived after ownership ended", "ownership"],
  ["Local role project mismatch", "binding"], ["Role response binding mismatch", "binding"],
  ["Role project mismatch", "binding"], ["Role agent mismatch", "binding"], ["Role key mismatch", "binding"],
  ["Role client mismatch", "binding"], ["Role installation mismatch", "installation"],
  ["Pipeline entry mismatch", "binding"], ["Pipeline execution mismatch", "binding"], ["Agent run mismatch", "binding"],
  ["Role artifact key mismatch", "binding"], ["Role report actor/run mismatch", "binding"], ["Report run mismatch", "binding"], ["Scout run mismatch", "binding"],
  ["Report-only continuation requires a current report step", "binding"],
]);
const systemCodes = new Set(["ENOENT", "EACCES", "EPERM", "EBUSY", "ENOTDIR", "EISDIR", "EINVAL", "EIO",
  "EMFILE", "ENFILE", "ENOSPC", "EROFS", "ENAMETOOLONG", "EEXIST", "ERR_ENCODING_INVALID_ENCODED_DATA"]);

export function roleToolDiagnostic(agent, tool, error) {
  const native = readNativeCommandDiagnostic(error);
  const protocolFailure = /^MCP [a-z_]+ failed \(protocol-error\);/.test(error?.message ?? "");
  const reason = error instanceof RoleFileInputError || error instanceof RoleCommandInputError || error instanceof RoleGitInputError ? "invalid-input"
    : error instanceof RolePathMissingError || error instanceof RoleGitPathMissingError ? "path-missing"
    : error instanceof RoleFileRevisionError ? "file-revision"
    : error instanceof CommitHandoffRequired ? "handoff-required"
    : error instanceof McpInputError ? ({ receipt: "input-receipt", note: "input-note" }[error.kind] ?? "input-schema") : error instanceof McpDomainError ? "domain-refusal" : native ? "native-helper" : protocolFailure ? "mcp-protocol" : reasons.get(error?.message) ?? "unclassified";
  const commandInputReason = tool === "role_command_exec" ? roleCommandInputReason(error) : null;
  return { event: "role-tool-failed", agent, tool, reason, systemCode: systemCodes.has(error?.code) ? error.code : null,
    ...(native ? { native } : {}), ...(commandInputReason ? { commandInputReason } : {}) };
}

export function markQaAgentNext(progress, stage, reason = null) {
  if (!progress) return;
  progress.stage = stage;
  progress.reason = reason;
  if (stage === "transport") progress.transportAttempted = true;
}

export function qaAgentNextDiagnostic(progress, error, complete = false) {
  let { operation, stage, reason, transportAttempted } = progress;
  if (complete) { stage = "complete"; reason = "ok"; }
  else if (stage === "arguments") {
    reason = error instanceof McpInputError ? (error.kind === "receipt" ? "receipt" : "input") : reasons.get(error?.message) ?? "unknown";
  } else if (stage === "transport") {
    if (error instanceof McpDomainError) reason = "domain";
    else if (error instanceof McpInputError) reason = "input";
    else if (/^MCP agent_next failed \((?:protocol-error|access-refused)\);/.test(error?.message ?? "")
      || ["Unsupported Codex server runtime; no further calls allowed", "Unsupported template server protocol; no further calls allowed"].includes(error?.message)) {
      stage = "response"; reason = "protocol";
    } else reason = "transport";
  }
  if (!reason) reason = reasons.get(error?.message) ?? "unknown";
  const allowed = ["ok", "binding", "installation", "input", "receipt", "ownership", "domain", "protocol", "transport", "response", "closed", "unknown"];
  return { event: "qa-agent-next", operation, stage, reason: allowed.includes(reason) ? reason : "unknown", transportAttempted };
}

export const FILE_READ_DIAGNOSTIC = "file-read-diagnostic";
const mainLoopStages = ["propose", "discover-work", "assign-work", "plan", "verify", "implement", "impl-verify", "qa", "accept", "doc-audit", "scout"];
const roleStages = ["start", "read", "audit", "research", "write", "plan", "implement", "verify", "report", "failed-report", "blocked-report", "hold"];
const stages = [...mainLoopStages, ...roleStages];
const roles = ["main-loop", ...Object.keys(ROLE_TOOLS)];
const targets = ["runbook", "configuration", "qa-scenarios", "plan", "implementation-report", "role-report", "scouting-log", "scratch"];
const pathForms = ["missing", "non-string", "too-long", "control", "absolute", "relative", "ambiguous"];
const fileReadCodes = [-32000, -32004, -32005, -32006, -32602];
const configurationFiles = ["harness.json", "harness.lock.json", ".mcp.json", ".codex/config.toml", "docs/harness/codex-package.json"];
const documentAreas = new Map([
  ["agents", "docs-agents"], ["architecture", "docs-architecture"], ["bugs", "docs-bugs"], ["conventions", "docs-conventions"],
  ["harness", "docs-harness"], ["plans", "docs-plans"], ["proposals", "docs-proposals"], ["qa", "docs-qa"], ["test-reports", "docs-test-reports"],
]);
const roleReportAreas = new Map([["main-loop", "acceptance-report"], ["impl-verifier", "implementation-verification-report"], ["qa-verifier", "qa-report"]]);
const areas = new Set(["repository", "scratch", "outside-repository", "docs", "other-role-report", ...documentAreas.values(), ...roleReportAreas.values()]);
const maxMissingReads = 256;

export function roleCommandDiagnosticRow(value) {
  if (value?.event !== "role-tool-failed" || value.tool !== "role_command_exec" || !roles.includes(value.agent)
    || !isRoleCommandInputReason(value.commandInputReason)) return null;
  const { agent, tool, reason, systemCode, commandInputReason } = value;
  if (reason !== "invalid-input" && !(reason === "unclassified" && commandInputReason === "cwd-not-directory")) return null;
  return { event: "role-tool-failed", agent, tool, reason, systemCode: systemCodes.has(systemCode) ? systemCode : null, commandInputReason };
}

export function fileReadDiagnosticRow(value) {
  if (value?.event !== FILE_READ_DIAGNOSTIC) return null;
  const { role, stage, target, pathForm, rpcCode, outcome, area, missingReads } = value;
  if (!(roles.includes(role) || role === "unknown") || !(stages.includes(stage) || stage === "unknown")
    || !(targets.includes(target) || target === "other") || !pathForms.includes(pathForm)) return null;
  const expectedAbsence = outcome === "expected-absence" && pathForm === "absolute";
  const created = outcome === "created-after-missing";
  const failure = outcome === "failed" && fileReadCodes.includes(rpcCode);
  const firstPage = outcome === "first-page-read";
  if (!failure && !((expectedAbsence || created || firstPage) && rpcCode === null)) return null;
  const canDescribeAbsence = pathForm === "absolute" && (expectedAbsence || created || (failure && rpcCode === -32004));
  if (area !== undefined && (!canDescribeAbsence || !areas.has(area))) return null;
  if (missingReads !== undefined && (!canDescribeAbsence || !Number.isSafeInteger(missingReads) || missingReads < 1 || missingReads > maxMissingReads)) return null;
  const qa = qaFileReadFields(value);
  if (!qa) return null;
  return { event: FILE_READ_DIAGNOSTIC, role, stage, target, pathForm, rpcCode, outcome,
    ...(area !== undefined && { area }), ...(missingReads !== undefined && { missingReads }), ...qa };
}

export function fileToolFailureReason(agent, name, error) {
  try { return roleToolDiagnostic(agent, name, error).reason; }
  catch { return "unclassified"; }
}

export function recordFileDiagnostic(record, event) {
  try { void Promise.resolve(record?.(event)).catch(() => {}); } catch { }
}

export function knownDeveloper(agent, workspaces) {
  return typeof agent === "string" && /^[a-z][a-z0-9-]*$/.test(agent)
    && (agent === "dev" || workspaces?.some(workspace => workspace.agent === agent));
}

const slotStages = new Map([["doc-auditor", "doc-audit"], ["feature-scout", "scout"], ["work-discoverer", "discover-work"], ["discover-work", "discover-work"]]);

function mainLoopStage(stage) {
  if (mainLoopStages.includes(stage)) return stage;
  if (typeof stage !== "string") return "unknown";
  const alias = /^(doc-auditor|feature-scout|work-discoverer|discover-work)(?:#(?:[2-9]|[1-9][0-9]+))?$/.exec(stage)?.[1];
  return slotStages.get(alias) ?? "unknown";
}

function repositoryRelativePath(root, target) {
  const relative = path.relative(root, target);
  if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) return null;
  return relative.split(path.sep).join("/");
}

function fileTarget(target, relative, { scratch, key, implementationAgent, config }) {
  if (!target) return "other";
  const exact = name => typeof name === "string" && relative === name;
  if (exact("docs/harness/codex-runbook.md")) return "runbook";
  if (configurationFiles.some(exact)) return "configuration";
  if (exact(config?.qa?.scenariosPath)) return "qa-scenarios";
  if (exact(residentRoleReportPath("feature-scout"))) return "scouting-log";
  if (exact(residentRoleReportPath("doc-auditor"))) return "role-report";
  if (typeof key === "string" && /^[A-Za-z0-9_-]+$/.test(key)) {
    if (exact(`docs/plans/${key}.md`)) return "plan";
    if (knownDeveloper(implementationAgent, config?.workspaces) && exact(`docs/agents/${implementationAgent}/${key}.md`)) return "implementation-report";
    if (["main-loop", "impl-verifier", "qa-verifier"].some(agent => exact(`docs/agents/${agent}/${key}.md`))) return "role-report";
  }
  if (scratch && target.startsWith(scratch + path.sep)) return "scratch";
  return "other";
}

function fileArea(targetKind, relative) {
  if (targetKind === "scratch") return "scratch";
  if (relative === null) return "outside-repository";
  const [directory, section, role] = relative.split("/");
  if (targetKind === "role-report") return roleReportAreas.get(role) ?? "other-role-report";
  if (directory === "docs") return documentAreas.get(section) ?? "docs";
  return "repository";
}

function exactAbsolutePath(value, pathForm) {
  if (pathForm !== "absolute") return null;
  const target = path.resolve(value);
  return isExactFilePath(value, target) ? target : null;
}

function directoryArea(target, context) {
  const { root, scratch, stage, key, acceptanceReport } = context;
  const within = directory => target === directory || target.startsWith(directory + path.sep);
  const docs = path.join(root, "docs"), agents = path.join(docs, "agents"), reports = path.join(agents, "main-loop");
  if (target === reports) {
    const currentAcceptance = stage === "accept" && typeof key === "string" && /^[A-Za-z0-9_-]+$/.test(key)
      && acceptanceReport === path.join(reports, key + ".md");
    return currentAcceptance ? "acceptance-parent" : "main-loop-reports";
  }
  if (within(scratch)) return "scratch";
  if (within(agents)) return "docs-agents";
  if (within(docs)) return "docs";
  return within(root) ? "repository" : "other";
}

export function mainLoopDirectoryFields(scope, args) {
  try {
    const context = scope();
    if (context?.agent !== "main-loop" || !isExactFilePath(context.root, context.root) || !isExactFilePath(context.scratch, context.scratch)) return {};
    if (path.resolve(context.root) !== context.root || path.resolve(context.scratch) !== context.scratch) return {};
    const offset = args.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset < 0) return {};
    const target = exactAbsolutePath(args.path, readPathForm(args.path));
    return { directoryStage: mainLoopStage(context.stage),
      directoryArea: target ? directoryArea(target, context) : "other",
      directoryPage: offset === 0 ? "first" : "continuation" };
  } catch { return {}; }
}

export function createFileReadDiagnostics(scope, record) {
  const missing = new Map();

  function observedRead(pathForm, target, rpcCode, outcome) {
    const context = scope(), { agent, stage, config, root } = context;
    const relative = target ? repositoryRelativePath(root, target) : null;
    const targetKind = fileTarget(target, relative, context);
    const role = roles.includes(agent) ? agent : knownDeveloper(agent, config?.workspaces) ? "dev" : "unknown";
    const confirmedMissing = target && (rpcCode === -32004 || outcome === "expected-absence");
    const details = confirmedMissing ? { area: fileArea(targetKind, relative),
      missingReads: Math.min((missing.get(target)?.missingReads ?? 0) + 1, maxMissingReads) } : {};
    const event = fileReadDiagnosticRow({ event: FILE_READ_DIAGNOSTIC, role,
      stage: role === "main-loop" ? mainLoopStage(stage) : roleStages.includes(stage) ? stage : "unknown",
      target: targetKind, pathForm, rpcCode, outcome, ...details });
    if (!event) return;
    if (confirmedMissing) missing.set(target, event);
    recordFileDiagnostic(record, { ...event, ...(target && rpcCode === -32004 && qaFileReadLookup(context, target, relative, true)) });
  }

  function observeQaFirstPage(args, target, result) {
    if ((args.startLine ?? 1) !== 1 || result.startLine !== 1 || !Number.isSafeInteger(result.totalLines) || result.totalLines < 1) return;
    const { nextLine } = result;
    if (nextLine !== null && (!Number.isSafeInteger(nextLine) || nextLine <= 1 || nextLine > result.totalLines)) return;
    const context = scope(), relative = repositoryRelativePath(context.root, target);
    const lookup = qaFileReadLookup(context, target, relative, false);
    if (!lookup.qaInput) return;
    const event = fileReadDiagnosticRow({ event: FILE_READ_DIAGNOSTIC, role: "qa-verifier",
      stage: roleStages.includes(context.stage) ? context.stage : "unknown", target: lookup.qaInput === "scenarios" ? "qa-scenarios" : lookup.qaInput,
      pathForm: "absolute", rpcCode: null, outcome: "first-page-read", ...lookup, hasMorePages: nextLine !== null });
    if (event) recordFileDiagnostic(record, event);
  }

  return {
    failed(args, rpcCode) {
      try {
        const pathForm = args && Object.hasOwn(args, "path") ? readPathForm(args.path) : "missing";
        observedRead(pathForm, exactAbsolutePath(args?.path, pathForm), rpcCode, "failed");
      } catch { }
    },
    settled(name, args, result) {
      try {
        if (name !== "role_file_read" && name !== "role_file_write") return;
        const target = exactAbsolutePath(args?.path, readPathForm(args?.path));
        if (!target || result?.path !== target) return;
        if (name === "role_file_read" && isExpectedAbsentRead(result)) {
          observedRead("absolute", target, null, "expected-absence");
          return;
        }
        if (typeof result.hash !== "string" || !/^[a-f0-9]{64}$/.test(result.hash)) return;
        const confirmed = name === "role_file_read"
          ? result.exists !== false && typeof result.text === "string"
          : result.written !== false && Number.isSafeInteger(result.bytes) && result.bytes >= 0;
        if (!confirmed) return;
        const event = missing.get(target);
        missing.delete(target);
        if (name === "role_file_read") observeQaFirstPage(args, target, result);
        if (name === "role_file_write" && event && args.expectedHash === null) {
          recordFileDiagnostic(record, { ...event, rpcCode: null, outcome: "created-after-missing" });
        }
      } catch { }
    },
    clear() { missing.clear(); },
  };
}
