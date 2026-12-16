import path from "node:path";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { callTool, listTools } from "./mcp-client.mjs";
import { dispatchFreshRole } from "./codex-thread.mjs";
import { isRequiredFileInput } from "./codex-role-file-absence.mjs";
import { dispatchBinding } from "../bin/harness-codex.mjs";
import { confirmCommitHandoff } from "./commit-handoff.mjs";
import { safeTarget } from "./file-ownership.mjs";
import { createRoleGit, recordedReportCommits, roleGitTool } from "./role-git.mjs";
import { commitResidentArtifacts, commitResidentPlanRevision, recordResidentPlanReviewRound, recordResidentRoleReport, residentGit } from "./resident-commit.mjs";
import { residentRoleReportPath } from "./report-artifacts.mjs";
import { verifierTarget, RoleBriefingInputError } from "./verifier-dispatch.mjs";
import { createQaBrowser } from "./qa-browser.mjs";
import { qaBoardInputs } from "./qa/input-paths.mjs";
import { expectedAbsentRead, isExactFilePath, isInitialFileAbsence, RoleFileInputError, RolePathMissingError } from "./role-files.mjs";
import { PLAN_REVIEW_LIMIT, clearPlanReview, planReviewSummary, readPlanReview, recordPlanReviewPass, reviewRound } from "./plan-review-state.mjs";
import { checkDecisionPlan, resolveReviewDecision, reviewDecisionInstructions, reviewDecisionTool } from "./managed-review-decision.mjs";
import { knownDeveloper } from "./role-tool-diagnostics.mjs";
import { createResidentGitRecovery, hidePlanHandoffInput } from "./resident-git-recovery.mjs";

const DOMAIN = ["pipeline_next", "board_get", "backlog_get", "backlog_list", "project_get", "validation_record", "report_submit", "acceptance_fail", "board_transition"];
const PIPELINE_WRITES = ["validation_record", "report_submit", "acceptance_fail", "board_transition", "plan_submit"];
const keySchema = { type: "string", pattern: "^[A-Za-z0-9_-]+$" };
const tool = (name, description, properties, required = []) => ({ name, description,
  inputSchema: { type: "object", properties, required, additionalProperties: false } });
const residentGitTool = {
  name: "resident_git",
  description: "Read scoped Git evidence for the current item without a shell. Always supply the current item key and the explicit operation. For head, omit both paths and ref. show reads one committed file and requires exactly one path. diff compares committed paths with current bytes. status reports staged, worktree and untracked changes. diff and status require 1 through 50 paths. Only show and diff accept ref. Supply permitted absolute regular file paths (deleted files allowed). No directory, glob, rename tracking, ignore rules, filters or line-ending conversion. Assume-unchanged and skip-worktree cannot conceal selected file changes. The helper already checked the clean tree and owned branch before this cycle started. Original Git metadata and files are never written. Correct parameter mistakes or a file absent at a permitted commit within the existing scope.",
  inputSchema: {
    type: "object",
    properties: {
      key: { ...keySchema, description: "Current item key." },
      operation: roleGitTool.inputSchema.properties.operation,
      paths: { ...roleGitTool.inputSchema.properties.paths, description: "Permitted absolute regular file paths. Omit for head. Use exactly one for show or 1 through 50 for diff or status." },
      ref: { type: "string", description: "Omit for head and status. For show and diff, use HEAD (default), the exact approved planCommit, or a commit recorded by board_get for its recorded report path only. A managed main loop can also use the full current HEAD commit ID, subject to the same restriction for recorded report commits." },
    },
    required: ["key", "operation"],
    additionalProperties: false,
    oneOf: [
      { properties: { operation: { const: "head" }, paths: false, ref: false } },
      { properties: { operation: { const: "show" }, paths: { type: "array", maxItems: 1 } }, required: ["paths"] },
      { properties: { operation: { const: "diff" } }, required: ["paths"] },
      { properties: { operation: { const: "status" }, ref: false }, required: ["paths"] },
    ],
  },
};
const LOCAL = [
  tool("resident_dispatch", "Dispatch only the current server-selected role in a fresh independent context. requiredVerificationPaths is exclusively for plan-verifier; omit it or pass null for every other role. Never supply previous reviewer conclusions. After a handoff, first commit the artifact then dispatch again. Implementation verification uses an automatically prepared copy and needs only key. Before QA call resident_qa_environment to observe its configured test page and full implementation commit.",
    { key: keySchema, requiredVerificationPaths: { type: ["array", "null"], description: "Nonempty selected verification paths for plan-verifier only. For impl-verifier, qa-verifier, dev, scout and auditor omit this field or use null.", items: { type: "string" }, minItems: 1, maxItems: 30 } }),
  tool("resident_qa_environment", "Observe only the configured test page before a current QA dispatch. The page must expose the full implementation report commit. Returns actual browser snapshot evidence; it does not approve QA or acceptance. No arbitrary URL or mutation is accepted.", { key: keySchema }, ["key"]),
  tool("resident_commit", "Commit explicit current handoff files or the acceptance report using their observed SHA256 hashes. Every path must be repository-relative with forward slashes, unlike the absolute paths used by file tools. Include the pipeline_next.note handoff artifact, converting an absolute note to its repository-relative path, and all changed implementation files; for acceptance include docs/agents/main-loop/<key>.md. Requires this session's commit permission. No arbitrary Git command, hooks or push.",
    { key: keySchema, files: { type: "array", minItems: 1, maxItems: 100, items: { type: "object", properties: { path: { type: "string", description: "Repository-relative file path with forward slashes, for example docs/plans/K-1.md; never an absolute path." }, hash: { type: "string", pattern: "^[a-f0-9]{64}$" } }, required: ["path", "hash"], additionalProperties: false } } }, ["key", "files"]),
  residentGitTool,
  tool("resident_plan_review", "During a current plan review (pipeline_next dispatches plan-verifier for this in_review item), return this review round's finished plan-verifier passes, their reports and the next permitted step. Call it first at the verify node. The reports are for you only: never put them in a plan-verifier briefing.",
    { key: keySchema }, ["key"]),
  tool("resident_plan_submit", "During a current plan review, replace the item's plan with the complete revised text you wrote to a file under the supplied scratch path, commit only that plan file and record the new commit with plan_submit. expectedHash is the current plan file hash from role_file_read. Refused without a write after three finished passes in this review or when the text is unchanged.",
    { key: keySchema, source: { type: "string", description: "Absolute path of the revised plan file under the supplied scratch directory." }, expectedHash: { type: "string", pattern: "^[a-f0-9]{64}$" } }, ["key", "source", "expectedHash"]),
];
const ROUND_LOG_NOTE = "Not written. During plan review the resident tools write the round log docs/agents/main-loop/<key>.md when the item is held; keep your own notes under the supplied scratch path.";
const validKey = key => typeof key === "string" && /^[A-Za-z0-9_-]+$/.test(key);
const digest = value => createHash("sha256").update(value.replaceAll("\r\n", "\n")).digest("hex");
const activeAdvice = next => next?.action === "dispatch" || next?.action === "accept" || next?.action === "wait" && next.on === "handoff";
const currentAcceptance = next => next?.action === "accept" && next.node === "accept" && validKey(next.key) && Number.isSafeInteger(next.version) && next.version > 0;

function observedAdvice(value, key) {
  if (key !== undefined) return value?.key === key && activeAdvice(value) ? value : null;
  const active = [value?.head, ...(Array.isArray(value?.items) ? value.items : [])].filter(activeAdvice);
  return active.length === 1 ? active[0] : null;
}

export async function createMainLoopTools(context, operations = {}) {
  const { input, files, session, branch, scratch, fileBroker, commandBroker, guard, lifecycle, signal, itemKey } = context;
  const acceptanceReportPath = key => path.join(input.binding.root, "docs/agents/main-loop", key + ".md");
  const acceptanceReport = context.managedAccept === true && validKey(itemKey) ? acceptanceReportPath(itemKey) : null;
  const residentAcceptanceReads = context.residentAcceptanceReads === true && input.client === "codex" && !context.parentAttempt && context.managedAccept !== true;
  const runtime = { callTool, listTools, dispatchFreshRole, commitResidentArtifacts, commitResidentPlanRevision, recordResidentPlanReviewRound, recordResidentRoleReport, createRoleGit, verifierTarget, createQaBrowser, ...operations };
  const reviews = () => path.join(path.dirname(files.lock), "plan-review");
  let qaObservation = null;
  const observedQaHandoffs = new Map();
  let reviewedPlan = null;
  let residentAcceptance = null;
  const requiredAcceptanceKeys = new Set();
  let fileReadItem = context.parentAttempt ? { key: itemKey, stage: context.itemStage, implementationAgent: context.itemAgent } : {};
  const domain = (await runtime.listTools(input)).filter(value => DOMAIN.includes(value.name));
  if (domain.length !== DOMAIN.length || new Set(domain.map(value => value.name)).size !== DOMAIN.length) throw new Error("Main-loop domain inventory incomplete");
  const inventory = [...domain.map(value => value.name === "board_transition"
    ? tool("board_transition", "Park the current plan review on hold when the runbook's bounded verification cannot converge. The current server dispatch must be plan-verifier and the item must be in_review. Include a concise reason; owner approval is required to resume planning.",
      { project: { type: "string", description: "Optional project slug; it must match this session's project." }, key: keySchema, to: { type: "string", enum: ["on_hold"] }, result: { type: "string", minLength: 1, maxLength: 150 } }, ["key", "to", "result"])
    : hidePlanHandoffInput(value)), ...LOCAL, ...(context.managedVerify ? [reviewDecisionTool] : []), ...commandBroker.tools];
  const request = async (name, args = {}) => {
    if (name === "pipeline_next" || PIPELINE_WRITES.includes(name)) residentAcceptance = null;
    if (PIPELINE_WRITES.includes(name)) recovery.clearObservation();
    await guard({ remote: true });
    const value = await runtime.callTool(input, name, args, signal);
    await guard();
    if (name === "pipeline_next" && value.runbook?.stale) {
      recovery.clearObservation();
      throw new Error("Resident runbook is stale");
    }
    if (name === "pipeline_next") recovery.observe(value, args);
    if (residentAcceptanceReads && name === "board_get") observeRequiredAcceptanceFile(args.key, value);
    observeFileReadItem(name, args, value);
    return value;
  };
  const recovery = createResidentGitRecovery({
    enabled: context.allowResidentGitShapeCorrection === true && input.client === "codex" && !context.parentAttempt
      && !context.managedAccept && !context.managedVerify && !input.modelCaller && !input.modelProof && !input.modelWrites,
    root: input.binding.root, workspaces: input.config?.workspaces ?? [], guard, request,
    readRepositoryHead: () => residentGit(input.binding.root, ["rev-parse", "HEAD"]),
  });
  function observeRequiredAcceptanceFile(key, value) {
    if (!validKey(key) || value?.backlogItem?.key !== key) return;
    const target = acceptanceReportPath(key), root = input.binding.root;
    if (isRequiredFileInput(root, target, undefined, value.planPath) || (Array.isArray(value.reports) &&
      value.reports.some(report => isRequiredFileInput(root, target, undefined, report?.path)))) requiredAcceptanceKeys.add(key);
  }
  function observeFileReadItem(name, args, value) {
    try {
      if (name === "pipeline_next" && !context.parentAttempt) {
        const next = observedAdvice(value, args.key), key = next?.key;
        const currentAgent = key === fileReadItem.key ? fileReadItem.implementationAgent : undefined;
        const agent = next?.agent ?? next?.resume?.agent;
        fileReadItem = { key, stage: next?.entry?.slotId ?? next?.node ?? next?.resume?.entry?.slotId,
          implementationAgent: knownDeveloper(agent, input.config.workspaces) ? agent : currentAgent };
      } else if (name === "board_get" && validKey(fileReadItem.key) && value?.backlogItem?.key === fileReadItem.key && args.key === fileReadItem.key) {
        fileReadItem.implementationAgent = value.agent;
      } else if (!context.parentAttempt && PIPELINE_WRITES.includes(name)) {
        fileReadItem = {};
      }
    } catch { }
  }
  const nextFor = async key => {
    if (key !== undefined && !validKey(key)) throw new Error("Safe item key required");
    const value = await request("pipeline_next", key === undefined ? {} : { key });
    return key === undefined ? value.head : value;
  };
  function observeResidentAcceptance(value, key) {
    const next = observedAdvice(value, key);
    if (!currentAcceptance(next) || (key === undefined && (value.head?.action !== "none" || !Array.isArray(value.items) ||
      !value.items.every(item => ["dispatch", "wait", "accept", "done"].includes(item?.action)) ||
      value.items.filter(item => item?.key === next.key).length !== 1))) return;
    const target = acceptanceReportPath(next.key);
    if (!isRequiredFileInput(input.binding.root, target, input.config)) residentAcceptance = { key: next.key, version: next.version, execution: next.execution, target };
  }
  async function readResidentReport(args) {
    try {
      return await commandBroker.call("role_file_read", args, signal);
    } catch (error) {
      const observed = residentAcceptance;
      if (!observed || requiredAcceptanceKeys.has(observed.key) || !isInitialFileAbsence(error) || (args.startLine !== undefined && args.startLine !== 1) || args.maxLines === null ||
        !isExactFilePath(args.path, observed.target) || fileBroker?.permission(observed.target) !== "write") throw error;
      const next = await nextFor(observed.key);
      if (!currentAcceptance(next) || next.key !== observed.key || next.version !== observed.version || !isDeepStrictEqual(next.execution, observed.execution)) throw error;
      residentAcceptance = observed;
      return expectedAbsentRead(observed.target);
    }
  }
  async function readAcceptanceReport(args) {
    const next = await nextFor(itemKey);
    if (next.action !== "accept" || next.key !== itemKey) return commandBroker.call("role_file_read", args, signal);
    try {
      const file = await commandBroker.call("role_file_read", args, signal);
      return { ...file, exists: true };
    } catch (error) {
      if (!(error instanceof RolePathMissingError)) throw error;
      return { path: acceptanceReport, exists: false, hash: null, text: "", startLine: args.startLine ?? 1, totalLines: 0, nextLine: null };
    }
  }
  const reviewing = (next, board, key) => next.action === "dispatch" && next.agent === "plan-verifier" && board.status === "in_review" && board.planPath === `docs/plans/${key}.md`;
  const reviewNode = async key => {
    if (!validKey(key)) throw new Error("Safe item key required");
    const next = await nextFor(key), board = await request("board_get", { key });
    const round = reviewing(next, board, key) ? reviewRound(board) : null;
    return { next, board, round, passes: round ? readPlanReview(reviews(), key, round) : [] };
  };
  const scratchSource = source => {
    const refuse = () => new RoleFileInputError("source must be an absolute path of a regular file under the supplied scratch directory. Write the complete revised plan there first.");
    if (typeof source !== "string" || !path.isAbsolute(source)) throw refuse();
    let resolved;
    try { resolved = realpathSync.native(source); } catch { throw refuse(); }
    const relative = path.relative(realpathSync.native(scratch), resolved), stat = lstatSync(resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || !stat.isFile() || stat.size > 1024 * 1024) throw refuse();
    return readFileSync(resolved, "utf8");
  };

  async function dispatch(args, dispatchReceipt, allowReportResume = true, decisionPlan = null) {
    dispatchReceipt?.at("role-selection");
    const owned = await guard({ remote: true });
    let next = await nextFor(args.key), handoff;
    recovery.assertNext(next);
    recovery.clearObservation();
    if (next.action === "wait" && next.on === "handoff") {
      if (allowReportResume && next.resume?.agent === "qa-verifier" && observedQaHandoffs.has(next.key)
        && isDeepStrictEqual(observedQaHandoffs.get(next.key), next.resume.entry)) throw new Error("Fresh QA handoff requires the original report binding");
      handoff = confirmCommitHandoff(input.binding.root, args.key, next, residentGit(input.binding.root, ["rev-parse", "HEAD"]));
      next = { ...next, ...next.resume, action: "dispatch" };
    }
    if (next.action !== "dispatch") return { event: "waiting", next };
    if (!next.key && !owned.policy.propose) throw new Error("New work is disabled");
    const binding = dispatchBinding(next, input.config.workspaces);
    if (binding.agent === "plan-verifier" && next.planVerification?.state === "recorded") {
      return { event: "review-required", planVerification: next.planVerification, hint: next.hint };
    }
    if (binding.agent === "plan-verifier" && next.planVerification?.state === "resume") binding.agentRunId = next.planVerification.verifierRunId;
    if (handoff) binding.commitHandoff = handoff;
    let board = null, qaInputs;
    if (binding.key) {
      board = await request("board_get", { key: binding.key });
      binding.planPath = board.planPath; binding.planCommit = board.planCommit;
      if (["qa-verifier", "impl-verifier"].includes(binding.agent)) {
        const target = runtime.verifierTarget(input.binding.root, board, binding.key);
        binding.planCommit = target.planCommit;
        if (binding.agent === "impl-verifier") binding.implementation = { targetCommit: target.targetCommit };
        else if (handoff) binding.qaBriefing = { targetCommit: target.targetCommit, testBuildIdentity: "Owner-confirmed report continuation; record its existing browser evidence without repeating verification." };
        else {
          if (!qaObservation || qaObservation.key !== binding.key || qaObservation.targetCommit !== target.targetCommit) throw new Error("Observe the current QA test build with resident_qa_environment before dispatch");
          binding.qaBriefing = { targetCommit: target.targetCommit, testBuildIdentity: qaObservation.testBuildIdentity };
          qaInputs = qaBoardInputs(input.config, binding.key, board, target.targetCommit);
        }
      }
    }
    const round = binding.agent === "plan-verifier" && board && reviewing(next, board, binding.key) ? reviewRound(board) : null;
    checkDecisionPlan(decisionPlan, board, round);
    if (round) {
      const passes = readPlanReview(reviews(), binding.key, round);
      if (decisionPlan && passes.length >= PLAN_REVIEW_LIMIT) {
        return { event: "review-required", review: planReviewSummary(passes, round) };
      }
      if (passes.some(pass => pass.planEvent === round.plan)) {
        return { event: "review-required", reason: "plan-verifier already finished a pass on the submitted plan; it is not verified again unless the plan changes.", review: planReviewSummary(passes, round) };
      }
    }
    if (binding.agent === "plan-verifier") {
      const checks = args.requiredVerificationPaths;
      if (!Array.isArray(checks) || !checks.length || checks.length > 30 || checks.some(value => typeof value !== "string" || !value.trim() || value.length > 2000)
        || !binding.planPath || !binding.planCommit) throw new RoleBriefingInputError("plan-verifier requires nonempty requiredVerificationPaths and the current submitted plan. No role run started.");
      binding.requiredVerificationPaths = checks;
    } else if (args.requiredVerificationPaths != null) throw new RoleBriefingInputError(`requiredVerificationPaths is only for plan-verifier. The current role is ${binding.agent}; omit requiredVerificationPaths or pass null and retry with the same key. No role run started.`);
    await guard({ remote: true });
    if (binding.agent === "plan-verifier") dispatchReceipt?.verifierBriefing(binding.planCommit, binding.requiredVerificationPaths.length);
    dispatchReceipt?.at("role-setup");
    const settlingPlanHandoff = recovery.pending();
    if (settlingPlanHandoff) await recovery.beginResume(binding);
    const result = await runtime.dispatchFreshRole(input, files, session, binding, {
      signal, parentAttempt: context.parentAttempt, dispatchReceipt, record: context.record, checkSession: async () => guard({ allowPaused: !settlingPlanHandoff }), qaInputs,
      settlingPlanHandoff,
      fileReadImplementationAgent: board?.backlogItem?.key === binding.key ? board?.agent : undefined,
      callTool: async (target, name, values, roleSignal) => {
        const combined = roleSignal ? AbortSignal.any([signal, roleSignal]) : signal;
        const send = async args => {
          combined.throwIfAborted();
          const value = await runtime.callTool(target, name, args, combined);
          await guard({ allowPaused: !settlingPlanHandoff });
          return value;
        };
        await guard({ remote: true });
        return settlingPlanHandoff ? recovery.roleCall(name, values, send) : send(values);
      },
    });
    await guard({ allowPaused: !settlingPlanHandoff });
    recovery.settle(result);
    if (!context.parentAttempt) fileReadItem = {};
    if (allowReportResume && !result.done && ["impl-verifier", "qa-verifier"].includes(binding.agent)) {
      const current = await guard({ remote: true });
      const pending = await nextFor(binding.key), { receipt } = result;
      const runId = receipt?.agentRunId ?? receipt?.receipt?.runId, step = receipt?.step;
      const reportStep = ["report", "failed-report", "blocked-report"].includes(step);
      const privateQa = context.recoverQaHandoff && binding.agent === "qa-verifier" && !handoff && !context.parentAttempt
        && !binding.modelTarget && !binding.execution && binding.entry;
      const waitingOnHandoff = pending.action === "wait" && pending.on === "handoff";
      if (privateQa && reportStep) {
        observedQaHandoffs.set(binding.key, binding.entry);
        const resume = pending.resume;
        if (waitingOnHandoff && (binding.entry.slotId !== "qa" || pending.key !== binding.key || resume?.key !== binding.key
          || resume.agent !== binding.agent || resume.format !== "slots-v1" || receipt.done !== false
          || pending.modelTarget || pending.execution || resume.modelTarget || resume.execution || receipt.execution
          || !runId || (binding.agentRunId && binding.agentRunId !== runId) || resume.agentRunId !== runId || receipt.receipt?.runId !== runId
          || receipt.receipt?.stepId !== step || !isDeepStrictEqual(binding.entry, resume.entry) || !isDeepStrictEqual(binding.entry, receipt.entry)
          || !isDeepStrictEqual(binding.templateRelease, pending.templateRelease) || !isDeepStrictEqual(binding.templateRelease, resume.templateRelease)
          || !isDeepStrictEqual(binding.templateRelease, receipt.templateRelease))) throw new Error("Fresh QA handoff requires the original report binding");
      }
      if (current.policy.commit && reportStep && waitingOnHandoff && pending.resume?.agent === binding.agent && pending.resume.agentRunId === runId) {
        const artifact = `docs/agents/${binding.agent}/${binding.key}.md`, target = safeTarget(input.binding.root, artifact);
        if (safeTarget(input.binding.root, pending.note?.trim() ?? "") !== target) throw new Error("Verifier report handoff path differs");
        const hash = fileBroker.call("role_file_read", { path: target, maxLines: 1 }).hash;
        const board = await request("board_get", { key: binding.key });
        await guard({ remote: true, ...(privateQa ? { confirmOwnership: true } : {}) });
        const committed = runtime.commitResidentArtifacts({ root: input.binding.root, branch, key: binding.key, next: pending, board, workspaces: input.config.workspaces, files: [{ path: artifact, hash }] });
        if (privateQa) return context.recoverQaHandoff({ binding, pending, committed, board, receipt });
        return dispatch({ key: binding.key }, dispatchReceipt, false);
      }
    }
    let recordedReport = null;
    if (result.done && residentRoleReportPath(binding.agent)) {
      const current = await guard({ remote: true });
      recordedReport = runtime.recordResidentRoleReport({ root: input.binding.root, branch, agent: binding.agent,
        threadId: result.threadId, report: result.report, commitPermission: current.policy.commit });
    }
    const review = round && result.done && typeof result.threadId === "string"
      ? planReviewSummary(recordPlanReviewPass(reviews(), binding.key, round, { planCommit: board.planCommit, threadId: result.threadId, report: result.report }), round)
      : null;
    return { event: result.event, threadId: result.threadId, done: result.done, receipt: result.receipt?.receipt ?? null, report: result.report, ...(recordedReport ? { recordedReport } : {}), ...(review ? { review } : {}) };
  }

  const fileReadScope = () => ({ root: input.binding.root, scratch, config: input.config, agent: "main-loop", ...fileReadItem,
    acceptanceReport: acceptanceReport ?? (residentAcceptance && !requiredAcceptanceKeys.has(residentAcceptance.key) ? residentAcceptance.target : null) });
  return { tools: inventory, fileReadScope, hasUnsettledGitHandoff: recovery.pending, async call(name, original = {}, _message, dispatchReceipt) {
    signal.throwIfAborted();
    if (original === null || typeof original !== "object" || Array.isArray(original)) throw new Error("Object arguments required");
    let args = { ...original };
    if (Object.hasOwn(args, "project")) {
      if (args.project !== input.config.project.slug) throw new Error("Main-loop project mismatch");
      delete args.project;
    }
    if (Object.hasOwn(args, "client") && args.client !== (input.client ?? "codex")) throw new Error("Main-loop client mismatch");
    await guard();
    let decisionPlan = null;
    if (name === reviewDecisionTool.name) {
      if (!context.managedVerify) throw new Error("Tool not available for this entry.");
      const operation = resolveReviewDecision(args, reviewedPlan);
      decisionPlan = reviewedPlan;
      name = operation.name;
      args = operation.args;
    }
    const local = LOCAL.find(value => value.name === name);
    if (local) {
      const extra = Object.keys(args).some(key => !Object.hasOwn(local.inputSchema.properties, key));
      const missing = local.inputSchema.required.some(key => !Object.hasOwn(args, key));
      if (extra || missing) {
        if (name === "resident_git") await recovery.refuseShape(args, missing, extra);
        throw new Error("Unexpected main-loop arguments");
      }
    }
    if (name === "board_get" && Object.hasOwn(args, "planHandoff")) throw new Error("Unexpected main-loop arguments");
    recovery.assertTool(name, args);
    if (name === "resident_dispatch") return dispatch(args, dispatchReceipt, true, decisionPlan);
    if (name === "resident_qa_environment") {
      qaObservation = null;
      const next = await nextFor(args.key);
      if (!(next.action === "dispatch" && next.agent === "qa-verifier") && !(next.action === "wait" && next.on === "handoff" && next.resume?.agent === "qa-verifier")) throw new Error("A current QA dispatch or report handoff is required");
      const board = await request("board_get", { key: args.key }), target = runtime.verifierTarget(input.binding.root, board, args.key);
      const browser = await runtime.createQaBrowser(input.config.qa);
      try {
        await browser.call("browser_navigate", { url: input.config.qa.baseUrl }, signal);
        const snapshot = await browser.call("browser_snapshot", {}, signal);
        const observed = snapshot.mcpResult.content.filter(item => item.type === "text").map(item => item.text).join("\n");
        if (!observed.includes(target.targetCommit)) return { event: "blocked", reason: "The configured QA page must expose the full implementation report commit before unattended QA can start.", targetCommit: target.targetCommit };
        qaObservation = { key: args.key, targetCommit: target.targetCommit,
          testBuildIdentity: `Observed the configured test page ${input.config.qa.baseUrl} exposing implementation commit ${target.targetCommit}. Browser snapshot SHA-256: ${digest(observed)}.` };
        await guard({ remote: true });
        return { event: "ready", ...qaObservation, snapshot: observed };
      } finally { await browser.close(); }
    }
    if (name === "resident_commit") {
      const owned = await guard({ remote: true });
      if (!owned.policy.commit) throw new Error("Commit permission required");
      if (recovery.pending()) recovery.assertCommitFiles(args.files);
      const next = await nextFor(args.key);
      recovery.assertNext(next);
      const board = await request("board_get", { key: args.key });
      if (recovery.pending()) await recovery.beforeCommit();
      else await guard({ remote: true });
      const committed = runtime.commitResidentArtifacts({ root: input.binding.root, branch, key: args.key, next, board, workspaces: input.config.workspaces, files: args.files });
      if (recovery.pending()) recovery.committed(committed);
      return committed;
    }
    if (name === "resident_plan_review") {
      const node = await reviewNode(args.key);
      if (context.managedVerify) reviewedPlan = node.round ? { key: args.key, commit: node.board.planCommit, planEvent: node.round.plan, enteredEvent: node.round.entered } : null;
      if (!node.round) return { event: "not-reviewing", next: node.next };
      const review = planReviewSummary(node.passes, node.round);
      if (context.managedVerify) {
        if (review.passes >= review.limit) review.next = "The independent review limit has been reached. Record validation_record for a clean last pass, or choose blocked with resident_review_decide and tell the owner why.";
        else if (review.currentPlanVerified) review.next = "The current commit already has an independent pass. Record validation_record if it is clean. For defects, use resident_review_decide with revise-plan or blocked.";
        else review.next = reviewDecisionInstructions;
      }
      return { event: "review", key: args.key, planCommit: node.board.planCommit, review,
        passes: node.passes.map(pass => ({ planCommit: pass.planCommit, report: pass.report, truncated: pass.truncated })) };
    }
    if (name === "resident_plan_submit") {
      const owned = await guard({ remote: true });
      if (!owned.policy.commit) throw new Error("Commit permission required");
      const node = await reviewNode(args.key);
      checkDecisionPlan(decisionPlan, node.board, node.round);
      if (!node.round) return { event: "not-reviewing", next: node.next };
      if (node.passes.length >= PLAN_REVIEW_LIMIT) {
        return { event: "review-required", reason: "Three independent passes finished in this review; the plan is not edited again.", review: planReviewSummary(node.passes, node.round) };
      }
      const content = scratchSource(args.source), same = (a, b) => a.replaceAll("\r\n", "\n") === b.replaceAll("\r\n", "\n");
      const submitted = residentGit(input.binding.root, ["show", `${node.board.planCommit}:${node.board.planPath}`], { raw: true });
      if (same(submitted, content)) {
        return { event: "review-required", reason: "The revised text matches the submitted plan; nothing was written or submitted.", review: planReviewSummary(node.passes, node.round) };
      }
      await guard({ remote: true });
      const head = residentGit(input.binding.root, ["rev-parse", "HEAD"]);
      const pending = head !== node.board.planCommit && same(residentGit(input.binding.root, ["show", `${head}:${node.board.planPath}`], { raw: true }), content)
        && same(readFileSync(safeTarget(input.binding.root, node.board.planPath), "utf8"), content);
      if (pending) residentGit(input.binding.root, ["merge-base", "--is-ancestor", node.board.planCommit, head]);
      const committed = pending ? { commit: head } : runtime.commitResidentPlanRevision({ root: input.binding.root, branch, key: args.key, planPath: node.board.planPath,
        baseCommit: node.board.planCommit, content, expectedHash: args.expectedHash });
      await request("plan_submit", { key: args.key, path: node.board.planPath, commit: committed.commit });
      reviewedPlan = null;
      return { event: "submitted", key: args.key, planPath: node.board.planPath, commit: committed.commit,
        review: { ...planReviewSummary(node.passes, null), next: context.managedVerify ? "Call resident_plan_review again and review the revised commit before the next decision." : "Run your own round on the revised plan, then dispatch plan-verifier." } };
    }
    if (name === "resident_git") {
      const { key, ...query } = args;
      if (!validKey(key)) throw new Error("Safe item key required");
      const read = (board = {}) => {
        const reader = runtime.createRoleGit({ root: input.binding.root, agent: "main-loop", fileBroker,
          backend: commandBroker, planCommit: board.planCommit, reportCommits: recordedReportCommits(board.reports),
          allowHeadCommit: Boolean(context.parentAttempt), acceptance: context.managedAccept === true, commonDirectory: path.dirname(path.dirname(files.lock)) }, lifecycle);
        return reader.call("role_git_read", query, signal);
      };
      return recovery.pending() ? recovery.readHead(read) : read(await request("board_get", { key }));
    }
    if (name === "board_transition") {
      if (Object.keys(args).some(key => !["key", "to", "result", "client"].includes(key)) || !validKey(args.key) || args.to !== "on_hold"
        || typeof args.result !== "string" || !args.result.trim() || args.result.length > 150) throw new Error("Only a bounded plan-review hold with a reason is permitted");
      const next = await nextFor(args.key), board = await request("board_get", { key: args.key });
      if (next.action !== "dispatch" || next.agent !== "plan-verifier" || board.status !== "in_review") throw new Error("Only the current plan-verifier review may be put on hold");
      const round = reviewing(next, board, args.key) ? reviewRound(board) : null, passes = round ? readPlanReview(reviews(), args.key, round) : [];
      checkDecisionPlan(decisionPlan, board, round);
      if (passes.length) {
        const owned = await guard({ remote: true });
        if (!owned.policy.commit) throw new Error("Commit permission required");
        const recorded = runtime.recordResidentPlanReviewRound({ root: input.binding.root, branch, key: args.key, round, passes });
        if (!(board.reports ?? []).some(report => report.actor === "main-loop" && report.path === recorded.path && report.commit === recorded.commit)) {
          await request("report_submit", { key: args.key, actor: "main-loop", path: recorded.path, commit: recorded.commit });
        }
      }
      const held = await request(name, args);
      clearPlanReview(reviews(), args.key);
      return held;
    }
    if (["report_submit", "acceptance_fail"].includes(name)) {
      if (!validKey(args.key) || (name === "report_submit" && args.actor !== "main-loop")) throw new Error("Main-loop acceptance only");
      if ((await nextFor(args.key)).action !== "accept") throw new Error("Fresh acceptance node required");
      if (args.path !== undefined || args.commit !== undefined || name === "report_submit") {
        if (args.path !== `docs/agents/main-loop/${args.key}.md` || !/^[a-f0-9]{40}$/.test(args.commit ?? "")) throw new Error("Confirmed acceptance artifact required");
        residentGit(input.binding.root, ["merge-base", "--is-ancestor", args.commit, "HEAD"]);
        const current = readFileSync(safeTarget(input.binding.root, args.path), "utf8");
        const committed = residentGit(input.binding.root, ["cat-file", "blob", `${args.commit}:${args.path}`], { raw: true });
        if (digest(current) !== digest(committed)) throw new Error("Acceptance artifact changed");
      }
      return request(name, args);
    }
    if (name === "validation_record") {
      if (!validKey(args.key)) throw new Error("Safe item key required");
      const board = await request("board_get", { key: args.key });
      if (board.status !== "in_review") throw new Error("Current plan review required");
      const next = await nextFor(args.key);
      if (next.action !== "dispatch" || next.agent !== "plan-verifier") return { event: "step-advanced" };
      const handoff = next.planVerification;
      if (handoff && (handoff.state !== "recorded" || handoff.planCommit !== board.planCommit ||
        args.verifierRunId !== handoff.verifierRunId)) {
        return { event: "review-required", planVerification: handoff, hint: next.hint };
      }
      const recorded = await request(name, args);
      clearPlanReview(reviews(), args.key);
      return recorded;
    }
    if (DOMAIN.includes(name)) {
      const value = await request(name, args);
      if (residentAcceptanceReads && name === "pipeline_next" && args.modelControl === undefined) observeResidentAcceptance(value, args.key);
      return value;
    }
    if (!commandBroker.tools.some(value => value.name === name)) throw new Error("Main-loop tool refused");
    if (name === "role_file_write") {
      const relative = path.relative(input.binding.root, args.path ?? "").replaceAll("\\", "/");
      const inScratch = path.relative(scratch, args.path ?? "");
      if (inScratch.startsWith("..") || path.isAbsolute(inScratch)) {
        const match = /^docs\/agents\/main-loop\/([A-Za-z0-9_-]+)\.md$/.exec(relative);
        if (!match) throw new Error("Only the current acceptance report may be written");
        const next = await nextFor(match[1]);
        if (next.action === "dispatch" && next.agent === "plan-verifier") return { written: false, reason: ROUND_LOG_NOTE.replace("<key>", match[1]) };
        if (next.action !== "accept") throw new Error("Only the current acceptance report may be written");
      }
      await guard({ remote: true });
    }
    const readingOutput = name === "role_file_read" && acceptanceReport !== null && typeof args.path === "string"
      && path.isAbsolute(args.path) && path.relative(acceptanceReport, args.path) === "";
    const value = readingOutput ? await readAcceptanceReport(args)
      : name === "role_file_read" && residentAcceptance !== null ? await readResidentReport(args) : await commandBroker.call(name, args, signal);
    await guard();
    if (name === "role_file_read") recovery.observeArtifact(value);
    return value;
  } };
}
