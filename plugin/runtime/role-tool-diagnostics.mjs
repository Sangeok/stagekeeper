import { RoleFileInputError, RoleFileRevisionError, RolePathMissingError } from "./role-files.mjs";
import { RoleCommandInputError } from "./role-commands.mjs";
import { RoleGitInputError, RoleGitPathMissingError } from "./role-git.mjs";
import { McpDomainError, McpInputError } from "./mcp-client.mjs";
import { readNativeCommandDiagnostic } from "./native-command-diagnostics.mjs";
import { CommitHandoffRequired } from "./commit-handoff.mjs";

const reasons = new Map([
  ["Handoff submission tool mismatch", "handoff-tool"], ["Handoff submission path mismatch", "handoff-path"],
  ["Handoff submission commit mismatch", "handoff-commit"], ["Handoff submission receipt mismatch", "handoff-receipt"],
  ["Invalid handoff artifact", "handoff-content"], ["Prepared handoff file differs from confirmed commit", "handoff-content"],
  ["Handoff execution binding changed", "binding"], ["Confirmed handoff changed", "binding"],
  ["Absolute file path required", "file-path"], ["Device and network paths refused", "file-path"],
  ["Ambiguous Windows path refused", "file-path"], ["File permission refused", "file-permission"],
  ["File alias refused", "file-alias"], ["Hard-linked file refused", "file-alias"],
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
  return { event: "role-tool-failed", agent, tool, reason, systemCode: systemCodes.has(error?.code) ? error.code : null,
    ...(native ? { native } : {}) };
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
