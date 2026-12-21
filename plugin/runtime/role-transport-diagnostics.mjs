import { ROLE_TOOLS } from "./codex-agent.mjs";
import { readStateDiagnostic } from "./state-diagnostics.mjs";

export const ROLE_TRANSPORT_DIAGNOSTIC = "role-transport-diagnostic";

const causes = new Set(["stdin-error", "response-parse", "response-handler", "process-error", "process-exit", "process-close", "transport-notification", "ownership-check"]);
const childErrorCodes = new Set(["EPIPE", "ECONNRESET", "ENOENT", "EACCES", "EPERM", "EAGAIN", "EINVAL", "EIO", "EMFILE",
  "ENFILE", "ENOMEM", "ENOSPC", "ENOTDIR", "ERR_STREAM_DESTROYED", "ERR_STREAM_PREMATURE_CLOSE", "ERR_STREAM_WRITE_AFTER_END"]);
const exitSignals = new Set(["SIGTERM", "SIGKILL", "SIGINT", "SIGHUP", "SIGQUIT", "SIGABRT", "SIGSEGV", "SIGBUS", "SIGILL",
  "SIGFPE", "SIGPIPE", "SIGTRAP", "SIGXCPU", "SIGXFSZ", "SIGUSR1", "SIGUSR2", "SIGBREAK"]);

export function roleTransportSystemCode(cause, code) {
  return (cause === "stdin-error" || cause === "process-error") && childErrorCodes.has(code) ? code : null;
}

function ownershipFields(value) {
  if (!value || typeof value !== "object") return null;
  const { phase, target, systemCode } = readStateDiagnostic({ diagnostic: value });
  return phase === value.phase && target === value.target ? { phase, target, systemCode } : null;
}

export function roleTransportDiagnosticRow(value) {
  if (value?.event !== ROLE_TRANSPORT_DIAGNOSTIC || !causes.has(value.firstCause)) return null;
  const { role, firstCause, systemCode, ownership, monitorTerminationRequested, exitCode, exitSignal, turnStartRequested, turnStarted, matchingTerminal } = value;
  if (![monitorTerminationRequested, turnStartRequested, turnStarted, matchingTerminal].every(flag => typeof flag === "boolean")
      || (turnStarted && !turnStartRequested) || (matchingTerminal && !turnStarted)) return null;
  return {
    event: ROLE_TRANSPORT_DIAGNOSTIC,
    role: typeof role === "string" && Object.hasOwn(ROLE_TOOLS, role) ? role : "dev",
    firstCause,
    systemCode: roleTransportSystemCode(firstCause, systemCode),
    ownership: firstCause === "ownership-check" ? ownershipFields(ownership) : null,
    monitorTerminationRequested,
    exitCode: Number.isSafeInteger(exitCode) && exitCode >= 0 && exitCode <= 0xffff_ffff ? exitCode : null,
    exitSignal: exitSignals.has(exitSignal) ? exitSignal : null,
    turnStartRequested, turnStarted, matchingTerminal,
  };
}
