import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { dispatchBinding } from "../bin/harness-codex.mjs";
import { RUNTIME_PROTOCOL } from "../lib/execution/client-runtime.mjs";
import { qaHttpUrl, qaText } from "../lib/qa/validation.mjs";
import { TEMPLATE_PROTOCOL } from "../lib/templates/release-contract.mjs";
import { assertCommitHandoff, confirmCommitHandoff } from "./commit-handoff.mjs";
import { McpDomainError, McpInputError } from "./mcp-client.mjs";
import { residentGit } from "./resident-commit.mjs";
import { installationFromMetadata } from "./template-installation.mjs";
import { markQaAgentNext } from "./role-tool-diagnostics.mjs";

const AGENT = "qa-verifier";
const MINIMUM_BUDGET = 150000;
const RECOVERY_WINDOW = 300000;
const REPORT_STEPS = new Map([["pass", "report"], ["fail", "failed-report"], ["blocked", "blocked-report"]]);
const STATES = new Set(["unsubmitted", "submitted", "closed", "conflict", "stale"]);
const sha = value => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
const id = value => typeof value === "string" && value.trim().length > 0;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const supported = value => value?.runtime?.client === "codex" && value.runtime.protocol === RUNTIME_PROTOCOL && value.templateProtocol === TEMPLATE_PROTOCOL;

class RecoveryRefusal extends Error {
  constructor(reason) {
    super(`QA report recovery ${reason}`);
    this.reason = reason;
  }
}

function requireEvidence(condition, reason) {
  if (!condition) throw new RecoveryRefusal(reason);
}

function decisionsMatch(response, binding) {
  return supported(response) && response.agentRunId === binding.agentRunId && isDeepStrictEqual(response.entry, binding.entry)
    && isDeepStrictEqual(response.templateRelease, binding.templateRelease) && response.execution === undefined;
}

function receiptMatches(response, binding, original) {
  return decisionsMatch(response, binding) && response.done === false && response.step === original.step
    && isDeepStrictEqual(response.receipt, original.receipt);
}

function liveHandoff(next, binding, original, root, commit) {
  requireEvidence(supported(next) && !next.runbook?.stale && next.modelTarget === undefined && next.resume?.modelTarget === undefined
    && next.action === "wait" && next.on === "handoff" && next.node === "qa" && next.key === binding.key
    && Number.isInteger(next.version) && next.version === original.version && next.resume.format === "slots-v1"
    && next.resume.agent === AGENT && next.resume.key === binding.key && next.resume.agentRunId === binding.agentRunId
    && isDeepStrictEqual(next.resume.entry, binding.entry) && isDeepStrictEqual(next.templateRelease, binding.templateRelease)
    && isDeepStrictEqual(next.resume.templateRelease, binding.templateRelease) && next.resume.templateProtocol === TEMPLATE_PROTOCOL
    && next.execution === undefined && next.resume.execution === undefined, "handoff-changed");
  return confirmCommitHandoff(root, binding.key, next, commit);
}

function requireUnmanaged(input) {
  requireEvidence(input?.client === "codex" && input.modelProof === undefined && input.modelWrites === undefined
    && input.modelCaller === undefined, "unsupported-client");
}

function capture({ binding, pending, committed, board, receipt }, io) {
  requireUnmanaged(io.input);
  const observedAt = io.now();
  const root = io.input.binding.root;
  const { key, entry, qaBriefing, templateRelease, planPath, planCommit } = binding;
  installationFromMetadata(templateRelease);
  const agentRunId = receipt?.receipt?.runId;
  const path = `docs/agents/${AGENT}/${key}.md`;
  requireEvidence(Number.isFinite(observedAt) && id(io.session) && id(io.branch) && binding.agent === AGENT && binding.agentKey === key
    && /^[A-Za-z0-9_-]+$/.test(key ?? "") && entry?.slotId === "qa" && id(entry.runId) && id(entry.entryId)
    && binding.commitHandoff === undefined && binding.modelTarget === undefined && binding.execution === undefined
    && binding.roleClient === undefined && binding.ownerClient === undefined
    && planPath === `docs/plans/${key}.md` && sha(planCommit) && sha(qaBriefing?.targetCommit) && id(qaBriefing.testBuildIdentity)
    && id(agentRunId) && (binding.agentRunId === undefined || binding.agentRunId === agentRunId)
    && [...REPORT_STEPS.values()].includes(receipt.step) && receipt.receipt.stepId === receipt.step
    && Number.isSafeInteger(receipt.receipt.revision) && receipt.receipt.revision >= 0
    && sha(committed?.commit) && committed.path === path && isDeepStrictEqual(committed.files, [path])
    && id(board?.id) && id(board.projectId) && id(board.agent) && board.status === "done" && board.backlogItem?.key === key
    && board.planPath === planPath, "binding-invalid");
  const bound = { ...binding, agentRunId };
  requireEvidence(receiptMatches(receipt, bound, receipt), "receipt-changed");
  const commitHandoff = liveHandoff(pending, bound, pending, root, committed.commit);
  requireEvidence(commitHandoff.path === path && commitHandoff.commit === committed.commit, "artifact-changed");
  const role = { ...dispatchBinding({ ...pending, ...pending.resume, action: "dispatch" }, io.input.config.workspaces), planPath, planCommit, qaBriefing, commitHandoff };
  const bytes = residentGit(root, ["cat-file", "blob", `${commitHandoff.commit}:${commitHandoff.path}`], { encoding: null, raw: true, timeout: 10000 });
  const record = { observedAt, lastObservedAt: observedAt, session: io.session, branch: io.branch, connection: structuredClone(io.input.binding), role,
    pending, board, receipt, reportHash: digest(bytes), stopped: new AbortController(),
    started: false, attemptedReport: null, closeSent: false, blocked: false };
  validateWorktree(record);
  validateBoard(record, board, io);
  return record;
}

function validateWorktree(record) {
  const { role, branch, connection: { root } } = record;
  const git = args => residentGit(root, ["--no-optional-locks", ...args], { timeout: 10000 });
  requireEvidence(git(["symbolic-ref", "--short", "HEAD"]) === branch && git(["rev-parse", "HEAD"]) === role.commitHandoff.commit
    && git(["status", "--porcelain=v1", "--untracked-files=all"]) === "", "worktree-changed");
  assertCommitHandoff(root, role);
  requireEvidence(digest(readFileSync(role.commitHandoff.absolutePath)) === record.reportHash, "artifact-changed");
}

function validateBoard(record, board, io) {
  const { role, connection } = record;
  requireEvidence(board?.id === record.board.id && board.projectId === record.board.projectId && board.backlogItem?.key === role.key
    && board.agent === record.board.agent && board.status === "done" && board.planPath === role.planPath && board.planCommit === record.board.planCommit,
  "board-changed");
  const { targetCommit, planCommit } = io.verifierTarget(connection.root, board, role.key);
  requireEvidence(targetCommit === role.qaBriefing.targetCommit && planCommit === role.planCommit, "target-changed");
}

function exactArguments(value, keys) {
  return value != null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
}

function normalizeReport(args, role, step) {
  const { qa } = args;
  requireEvidence(exactArguments(qa, ["verdict", "targetCommit", "baseUrl", "scenarios"]) && REPORT_STEPS.get(qa.verdict) === step
    && Array.isArray(qa.scenarios) && qa.scenarios.length > 0 && qa.scenarios.length <= 50, "report-invalid");
  const targetCommit = qaText(qa.targetCommit, "QA target", 40);
  requireEvidence(targetCommit === role.qaBriefing.targetCommit, "target-changed");
  const baseUrl = qa.verdict === "blocked" && qa.baseUrl === null ? null : qaHttpUrl(qa.baseUrl, "QA base URL");
  const scenarios = qa.scenarios.map(scenario => {
    requireEvidence(exactArguments(scenario, ["id", "status", "expected", "actual", "evidence"]) && REPORT_STEPS.has(scenario.status)
      && Array.isArray(scenario.evidence) && scenario.evidence.length > 0 && scenario.evidence.length <= 10, "report-invalid");
    return { id: qaText(scenario.id, "QA scenario id", 100), status: scenario.status, expected: qaText(scenario.expected, "QA expected"),
      actual: qaText(scenario.actual, "QA actual"), evidence: scenario.evidence.map(value => qaText(value, "QA evidence")) };
  });
  const normalized = { verdict: qa.verdict, targetCommit, baseUrl, scenarios };
  requireEvidence(new Set(scenarios.map(scenario => scenario.id)).size === scenarios.length && JSON.stringify(normalized).length <= 64000
    && (qa.verdict === "pass" ? scenarios.every(scenario => scenario.status === "pass") : scenarios.some(scenario => scenario.status === qa.verdict)),
  "report-invalid");
  return { actor: args.actor, path: args.path, commit: args.commit, agentRunId: args.runId, qa: normalized };
}

function reportMatches(record, row) {
  const expected = record.attemptedReport;
  return expected && id(row?.id) && row.boardItemId === record.board.id && row.isAcceptance === false
    && row.actor === expected.actor && row.path === expected.path && row.commit === expected.commit
    && row.agentRunId === expected.agentRunId && isDeepStrictEqual(row.qa, expected.qa);
}

function dispatchResponse(result) {
  return { event: "done", threadId: result?.threadId ?? null, done: true, receipt: result?.done ? result.receipt?.receipt ?? null : null, report: result?.report ?? "" };
}

function requireRecoveryWindow(record, io, minimum = 0) {
  const now = io.now();
  requireEvidence(Number.isFinite(now) && now >= record.lastObservedAt, "expired");
  record.lastObservedAt = now;
  const left = RECOVERY_WINDOW - (now - record.observedAt);
  requireEvidence(left > 0, "expired");
  requireEvidence(left >= minimum, "budget-insufficient");
}

function enoughParentTime(io) {
  const left = io.remaining();
  requireEvidence(Number.isFinite(left), "budget-unknown");
  return left >= MINIMUM_BUDGET;
}

function recoveryTransport(record, io, action) {
  const { role } = record;
  const signal = AbortSignal.any([io.signal, record.stopped.signal]);
  const scope = { key: role.key, agent: AGENT, entry: role.entry, agentRunId: role.agentRunId, client: "codex" };
  const query = { key: role.key, qaSubmission: { entry: scope.entry, agentRunId: scope.agentRunId } };
  const checked = async (caller, operation) => {
    caller.throwIfAborted();
    try { return await operation(); }
    catch (error) {
      if (!caller.aborted) record.blocked = true;
      throw error;
    }
  };
  const owned = (remote = false, caller = signal) => checked(caller, async () => {
    requireUnmanaged(io.input);
    requireEvidence(io.session === record.session && io.branch === record.branch && isDeepStrictEqual(io.input.binding, record.connection), "owner-changed");
    const authority = await io.guard({ remote });
    requireEvidence(authority?.event === "owned" && authority.client === "codex" && authority.lifecycle === "active"
      && authority.mode === "resident" && authority.policy?.commit === true, "owner-changed");
    caller.throwIfAborted();
    return authority;
  });
  const read = (name, args, caller = signal, progress) => checked(caller, async () => {
    markQaAgentNext(progress, "guard", "ownership");
    await owned(false, caller);
    markQaAgentNext(progress, "transport");
    const value = await io.callTool(io.input, name, args, caller);
    markQaAgentNext(progress, "response", "ownership");
    await owned(false, caller);
    return value;
  });
  const status = (caller = signal) => checked(caller, async () => {
    const value = await read("board_get", query, caller);
    const state = value?.qaSubmission?.state;
    requireEvidence(STATES.has(state) && isDeepStrictEqual(value, { qaSubmission: { state } }), "status-unsupported");
    requireEvidence(state !== "stale" && state !== "conflict", state);
    return state;
  });
  const checkReceipt = (caller = signal, progress) => checked(caller, async () => {
    const current = await read("agent_next", scope, caller, progress);
    markQaAgentNext(progress, "response", !supported(current) ? "protocol" : decisionsMatch(current, role) ? "receipt" : "binding");
    requireEvidence(receiptMatches(current, role, record.receipt), "receipt-changed");
    return current;
  });
  const checkBoard = (caller = signal, submitted = false) => checked(caller, async () => {
    const board = await read("board_get", { key: role.key }, caller);
    validateBoard(record, board, io);
    const rows = board.reports.filter(row => row.agentRunId === role.agentRunId);
    requireEvidence(submitted ? rows.length === 1 && reportMatches(record, rows[0]) : rows.length === 0, "report-conflict");
  });
  const checkHandoff = (caller = signal) => checked(caller, async () => {
    const next = await read("pipeline_next", { key: role.key }, caller);
    const handoff = liveHandoff(next, role, record.pending, record.connection.root, role.commitHandoff.commit);
    requireEvidence(isDeepStrictEqual(handoff, role.commitHandoff), "handoff-changed");
    await checkBoard(caller);
    await checkReceipt(caller);
  });
  const send = async (name, args, caller, mark, progress) => {
    markQaAgentNext(progress, "guard", "ownership");
    await owned(true, caller);
    markQaAgentNext(progress, "guard", "binding");
    await checked(caller, () => validateWorktree(record));
    markQaAgentNext(progress, "guard", "ownership");
    await owned(false, caller);
    caller.throwIfAborted();
    if (action === "reconcile") requireRecoveryWindow(record, io);
    mark();
    let value;
    markQaAgentNext(progress, "transport");
    try { value = await io.callTool(io.input, name, args, caller); }
    catch (error) {
      if (error instanceof McpDomainError || error instanceof McpInputError) record.blocked = true;
      throw error;
    }
    markQaAgentNext(progress, "response", "ownership");
    await owned(false, caller);
    return value;
  };
  const finish = async (caller = signal, note, progress) => {
    markQaAgentNext(progress, "guard", "binding");
    requireEvidence(!record.closeSent && !record.blocked && await status(caller) === "submitted", "closure-unconfirmed");
    await checkBoard(caller, true);
    markQaAgentNext(progress, "guard", "receipt");
    await checkReceipt(caller);
    const value = await send("agent_next", { ...scope, outcome: "ok", receipt: record.receipt.receipt, stepId: record.receipt.step, ...(note !== undefined && { note }) }, caller,
      () => { record.closeSent = true; }, progress);
    markQaAgentNext(progress, "response", supported(value) ? "response" : "protocol");
    requireEvidence(value?.done === true && decisionsMatch(value, role), "closure-unconfirmed");
    return value;
  };
  return { signal, scope, owned, read, status, checkReceipt, checkBoard, checkHandoff, send, finish, checked };
}

export function createQaHandoffRecovery() {
  let waiting = null, active = null, busy = false;
  const recordOutcome = (io, stage, reason) => io.record?.({ event: "qa-handoff-recovery", stage, reason });

  function defer(record, io, action) {
    requireEvidence(!record.stopped.signal.aborted, "expired");
    requireRecoveryWindow(record, io, action === "report" ? MINIMUM_BUDGET : 0);
    waiting = { record, action };
    if ((action === "reconcile" ? io.defer({ reconcile: true }) : io.defer()) !== true) {
      waiting = null;
      throw new RecoveryRefusal("defer-refused");
    }
    recordOutcome(io, "deferred", action);
    throw new RecoveryRefusal("deferred");
  }

  async function reconcile(record, transport) {
    const { status, checkBoard, finish, owned } = transport;
    await owned(true);
    requireEvidence(!record.blocked, "evidence-unconfirmed");
    const current = await status();
    if (current === "closed") {
      if (record.attemptedReport) await checkBoard(undefined, true);
      return;
    }
    requireEvidence(current === "submitted" && record.attemptedReport, "submission-unconfirmed");
    requireEvidence(!record.closeSent, "closure-unconfirmed");
    try { await finish(); }
    catch (error) {
      if (!record.closeSent || record.blocked || transport.signal.aborted) throw error;
    }
    requireEvidence(await status() === "closed", "closure-unconfirmed");
    await checkBoard(undefined, true);
  }

  async function run(record, io, followUp, action = "report") {
    const transport = recoveryTransport(record, io, action);
    const { signal, scope, owned, read, status, checkReceipt, checkHandoff, send, finish, checked } = transport;
    await owned(true);
    const checkBudget = () => {
      const parentReady = enoughParentTime(io);
      requireRecoveryWindow(record, io, MINIMUM_BUDGET);
      if (parentReady) return;
      if (!followUp) defer(record, io, "report");
      throw new RecoveryRefusal("budget-insufficient");
    };
    if (followUp) requireRecoveryWindow(record, io);
    validateWorktree(record);
    if (action === "reconcile") {
      await reconcile(record, transport);
      recordOutcome(io, "complete", "closed");
      return dispatchResponse();
    }
    const current = await status();
    if (current === "closed") {
      recordOutcome(io, "complete", "closed");
      return dispatchResponse();
    }
    requireEvidence(current === "unsubmitted", "submission-unconfirmed");
    checkBudget();
    await checkHandoff();
    checkBudget();
    let result, settled = false, toolBusy = false, stepRead = false, reportAccepted = false;
    const operations = {
      signal, checkSession: () => owned(), record: io.record, qaReportRecovery: true,
      qaReportSettled: () => { settled = true; },
      beforeQaReportTurn: async () => {
        signal.throwIfAborted();
        checkBudget();
        requireEvidence(!record.started && !settled && await status() === "unsubmitted", "submission-unconfirmed");
        await checkHandoff();
        await owned(true);
        validateWorktree(record);
        await owned();
        checkBudget();
        signal.throwIfAborted();
        record.started = true;
      },
      callTool: async (input, name, args, roleSignal, progress) => {
        const caller = roleSignal ? AbortSignal.any([signal, roleSignal]) : signal;
        markQaAgentNext(progress, "guard", "binding");
        requireEvidence(input === io.input && record.started && !settled && !toolBusy && !record.blocked
          && args?.key === scope.key && (args.project === undefined || args.project === record.connection.project), "role-call-refused");
        toolBusy = true;
        try {
          markQaAgentNext(progress, "guard", "ownership");
          await owned(true, caller);
          if (name === "board_get" || name === "backlog_get") {
            requireEvidence(exactArguments(args, ["key", "project"]), "role-call-refused");
            return await read(name, { key: scope.key }, caller);
          }
          if (name === "report_submit") {
            requireEvidence(stepRead && !record.attemptedReport && exactArguments(args, ["project", "actor", "key", "path", "commit", "runId", "qa"])
              && args.actor === AGENT && args.runId === scope.agentRunId && args.path === record.role.commitHandoff.path
              && args.commit === record.role.commitHandoff.commit, "report-invalid");
            const attempt = normalizeReport(args, record.role, record.receipt.step);
            await checked(caller, async () => requireEvidence(await status(caller) === "unsubmitted", "submission-unconfirmed"));
            await checkHandoff(caller);
            const value = await send(name, args, caller, () => { record.attemptedReport = attempt; });
            await checked(caller, () => requireEvidence(reportMatches(record, value), "report-conflict"));
            reportAccepted = true;
            return value;
          }
          markQaAgentNext(progress, "guard", "binding");
          requireEvidence(name === "agent_next" && exactArguments(args, ["project", "agent", "key", "entry", "agentRunId", "client", "outcome", "receipt", "stepId", "note"])
            && args.agent === AGENT && args.client === "codex" && args.agentRunId === scope.agentRunId && isDeepStrictEqual(args.entry, scope.entry), "role-call-refused");
          if (args.outcome === undefined) {
            requireEvidence(args.receipt === undefined && args.note === undefined && args.stepId === undefined && !record.closeSent, "role-call-refused");
            const value = await checkReceipt(caller, progress);
            stepRead = true;
            return value;
          }
          markQaAgentNext(progress, "guard", "input");
          requireEvidence(reportAccepted && args.outcome === "ok" && args.stepId === record.receipt.step
            && isDeepStrictEqual(args.receipt, record.receipt.receipt), "closure-refused");
          return await finish(caller, args.note, progress);
        } finally { toolBusy = false; }
      },
    };
    let failure;
    try { result = await io.dispatchFreshRole(io.input, io.files, io.session, structuredClone(record.role), operations); }
    catch (error) { failure = error; }
    if (!settled && waiting?.record === record) waiting = null;
    requireEvidence(settled && !toolBusy, "settlement-unconfirmed");
    if (!record.started) throw failure ?? new RecoveryRefusal("turn-not-started");
    if (signal.aborted) {
      if (!followUp && io.signal.aborted && record.attemptedReport && !record.blocked) defer(record, io, "reconcile");
      throw new RecoveryRefusal("interrupted");
    }
    try { await reconcile(record, transport); }
    catch (error) {
      if (!followUp && io.signal.aborted && record.attemptedReport && !record.blocked) defer(record, io, "reconcile");
      throw error;
    }
    recordOutcome(io, "complete", "closed");
    return dispatchResponse(result);
  }

  return {
    pending: () => waiting !== null,
    async begin(evidence, io) {
      requireEvidence(!busy && !waiting, "already-active");
      busy = true;
      try {
        const record = capture(structuredClone(evidence), io);
        active = record;
        return await run(record, io, false);
      } catch (error) {
        const reason = error instanceof RecoveryRefusal ? error.reason : "check-failed";
        if (reason !== "deferred") recordOutcome(io, "stopped", reason);
        throw new RecoveryRefusal(reason);
      } finally { active = null; busy = false; }
    },
    async resume(io) {
      if (busy || !waiting) return;
      const { record, action } = waiting;
      active = record;
      busy = true;
      waiting = null;
      try { await run(record, io, true, action); }
      catch (error) {
        const reason = error instanceof RecoveryRefusal ? error.reason : "check-failed";
        recordOutcome(io, "stopped", reason);
        throw new RecoveryRefusal(reason);
      }
      finally { active = null; busy = false; }
    },
    cancel() {
      waiting?.record.stopped.abort();
      waiting = null;
      active?.stopped.abort();
    },
  };
}
