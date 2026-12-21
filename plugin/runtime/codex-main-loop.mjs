import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AppServer, assertRolePolicy, childEnvironment, codexExecutable, dispatchFreshRole, inspectHostPolicy, stageVerifierPackage, verifyRoleExecution } from "./codex-thread.mjs";
import { verifierPackage } from "./codex-agent.mjs";
import { atomicWrite, lifecycleOf, matchesBinding, readState, recordedChildren, registerChild, sessionView, settleChild, settleMacosCommandChild, withGuard } from "./local-session.mjs";
import { codexDirectoryLookupInstructions, createRoleFiles, RoleFileInputError, RoleFileRevisionError, RolePathMissingError } from "./role-files.mjs";
import { RoleCommandInputError, roleCommandInputReason, roleCommandLengthGuidance } from "./role-commands.mjs";
import { createRoleCommandBackend, installedRoleRuntime, verifyRoleRuntime } from "./role-command-backend.mjs";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { readGitHandoffCorrection, residentGitShapeReason } from "./resident-git-recovery.mjs";
import { ResidentCommitInputError, residentGit } from "./resident-commit.mjs";
import { RoleGitInputError, RoleGitPathMissingError, roleGitInputReason } from "./role-git.mjs";
import { RoleBriefingInputError, verifierTarget } from "./verifier-dispatch.mjs";
import { callTool, McpInputError } from "./mcp-client.mjs";
import { RUN_LIMIT_MS } from "./background.mjs";
import { createQaHandoffRecovery } from "./qa-handoff-recovery.mjs";
import { createFileReadDiagnostics, FILE_READ_DIAGNOSTIC, fileReadDiagnosticRow, fileToolFailureReason, mainLoopDirectoryFields, recordFileDiagnostic as recordSafeToolDiagnostic } from "./role-tool-diagnostics.mjs";
import { macosCommandSettlementDiagnosticRow } from "./state-diagnostics.mjs";
import { ROLE_TRANSPORT_DIAGNOSTIC, roleTransportDiagnosticRow } from "./role-transport-diagnostics.mjs";

const commandRefusalReasons = new Map([[-32602, "invalid-input"], [-32004, "path-missing"], [-32005, "file-revision"]]);
const missingDirectoryGuidance = "The permitted directory does not exist. Retry from a confirmed permitted absolute directory, use listed child directory paths unchanged, and follow any numeric nextOffset. Report any required input you cannot confirm.";
const gitRecoveryRequestGuidance = {
  "stale-request": "The tool request arrived before the Git correction state changed. Send a fresh request if the work is still required.",
  "correction-pending": "Complete the pending Git correction before requesting other work.",
};

function toolErrorCode(error) {
  if (error instanceof RolePathMissingError || error instanceof RoleGitPathMissingError) return -32004;
  if (error instanceof RoleFileRevisionError) return -32005;
  if (error instanceof RoleFileInputError || error instanceof RoleCommandInputError || error instanceof ResidentCommitInputError
    || error instanceof RoleGitInputError || error instanceof RoleBriefingInputError || error instanceof McpInputError) return -32602;
  return -32000;
}

export async function createMainLoopBridge(tools, signal, record = () => {}, onRefusal = () => {}, qaDeferred = () => false) {
  const capability = randomUUID(), pending = new Set();
  const fileReadScope = tools.fileReadScope;
  const fileReads = fileReadScope && createFileReadDiagnostics(fileReadScope, record);
  let queue = Promise.resolve(), count = 0, queued = 0, closing = false;
  let gitCorrection = "unused";
  async function handle(request, response) {
    if (request.url !== `/mcp/${capability}`) { response.writeHead(404); response.end(); return; }
    if (request.method !== "POST") { response.writeHead(405); response.end(); return; }
    const ingressGitCorrection = gitCorrection;
    let id = null, dispatchReceipt, reviewReturned, codexDirectoryMissing = false, toolRpcCode, correctionGuidance;
    try {
      if (closing || signal.aborted || pending.size > 32) throw new Error("Cycle closed");
      const chunks = []; let bytes = 0;
      for await (const chunk of request) { if ((bytes += chunk.length) > 65536) throw new Error("Request limit"); chunks.push(chunk); }
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8")); id = message.id ?? null;
      let result;
      if (message.method === "initialize") result = { protocolVersion: message.params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "stagekeeper-resident", version: "1" } };
      else if (message.method?.startsWith("notifications/")) { response.writeHead(202); response.end(); return; }
      else if (message.method === "tools/list") result = { tools: tools.tools };
      else if (message.method === "tools/call") {
        if (message.params?.name === "resident_plan_review") reviewReturned = tools.receivePlanReview?.();
        if (message.params?.name === "resident_dispatch" || (message.params?.name === "resident_review_decide" && message.params.arguments?.decision === "request-verification")) dispatchReceipt = tools.receiveDispatch?.();
        if (++count > 256 || queued >= 32) {
          dispatchReceipt?.stop("request-limit");
          throw new Error("Tool request limit");
        }
        queued++;
        const task = queue.then(async () => {
          if (signal.aborted || closing) dispatchReceipt?.stop("cycle-closed");
          signal.throwIfAborted();
          if (closing) throw new Error("Cycle closed");
          const name = message.params?.name, args = message.params?.arguments, started = Date.now();
          const correcting = gitCorrection === "pending";
          const blocked = ingressGitCorrection !== gitCorrection ? "stale-request"
            : correcting && name !== "resident_git" ? "correction-pending" : null;
          if (blocked) {
            dispatchReceipt?.stop(blocked);
            record({ event: "resident-git-request-blocked", reason: blocked });
            throw new RoleGitInputError(gitRecoveryRequestGuidance[blocked]);
          }
          const fileTool = name === "role_file_read" || name === "role_file_write";
          const directoryTool = name === "role_file_list";
          const commandTool = name === "role_command_exec";
          const recordTool = fileTool || directoryTool || commandTool ? event => recordSafeToolDiagnostic(record, event) : record;
          const reviewTool = tools.startReviewTool?.(name, args);
          try {
            const value = await tools.call(name, args, message, dispatchReceipt);
            if (qaDeferred()) {
              dispatchReceipt?.returned("qa-deferred");
              return { event: "qa-deferred" };
            }
            reviewTool?.returned(value);
            dispatchReceipt?.returned(value?.event);
            signal.throwIfAborted();
            reviewReturned?.(value);
            if (fileTool) fileReads?.settled(name, args, value);
            recordTool({ event: "tool-settled", name, milliseconds: Date.now() - started });
            if (correcting) gitCorrection = "used";
            return value;
          } catch (error) {
            if (qaDeferred()) {
              dispatchReceipt?.returned("qa-deferred");
              return { event: "qa-deferred" };
            }
            const grant = name === "resident_git" ? readGitHandoffCorrection(error) : null;
            const opensCorrection = grant !== null && gitCorrection === "unused" && !signal.aborted;
            if (opensCorrection) {
              gitCorrection = "pending";
              correctionGuidance = grant.message;
            }
            const rpcCode = opensCorrection ? -32602 : correcting || grant !== null ? -32000 : toolErrorCode(error);
            toolRpcCode = rpcCode;
            reviewTool?.refused(rpcCode);
            dispatchReceipt?.refused(error);
            if (name === "role_file_read") fileReads?.failed(args, rpcCode);
            codexDirectoryMissing = directoryTool && typeof fileReadScope === "function" && error instanceof RolePathMissingError;
            const reason = fileTool || directoryTool ? fileToolFailureReason("main-loop", name, error)
              : commandTool ? commandRefusalReasons.get(rpcCode) ?? "unclassified"
                : String(error?.message ?? "Tool failed").slice(0, 500).replace(/\b(?:hs_|hu_|ho_)[A-Za-z0-9_-]+/g, "[redacted]");
            const commandInputReason = commandTool ? roleCommandInputReason(error) : null;
            const gitInputReason = name === "resident_git" ? roleGitInputReason(error) : null;
            const gitShapeReason = name === "resident_git" ? residentGitShapeReason(error) : null;
            recordTool({ event: "tool-refused", name, rpcCode, reason, ...(commandInputReason !== null && { commandInputReason }),
              ...(gitInputReason !== null && { gitInputReason }),
              ...(gitShapeReason !== null && { gitShapeReason }),
              ...(codexDirectoryMissing && mainLoopDirectoryFields(fileReadScope, args)) });
            if (rpcCode === -32000 && !signal.aborted) { closing = true; onRefusal(); }
            throw error;
          }
        });
        queue = task.catch(() => {});
        try { result = { content: [{ type: "text", text: JSON.stringify(await task) }] }; }
        finally { queued--; }
      } else if (message.method === "ping") result = {};
      else throw new Error("Method refused");
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    } catch (error) {
      if (response.destroyed) return;
      const code = toolRpcCode ?? toolErrorCode(error);
      response.writeHead(200, { "content-type": "application/json" });
      const message = code === -32000 ? "Resident request refused. Stop this cycle without bypassing ownership, permissions or a required handoff."
        : correctionGuidance ?? (codexDirectoryMissing ? missingDirectoryGuidance : error.message);
      response.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }));
    }
  }
  const server = createServer((request, response) => {
    const task = handle(request, response); pending.add(task);
    void task.finally(() => pending.delete(task)).catch(() => response.destroy());
  });
  server.requestTimeout = 20000; server.headersTimeout = 10000;
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}/mcp/${capability}`, async close() {
    closing = true; server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await Promise.allSettled([...pending]);
    fileReads?.clear();
    if (queued !== 0) throw new Error("Resident handlers remain active");
  } };
}

export function createCodexExecution(context, operations = {}) {
  const { input, files, session, branch, beat, poller, now = () => performance.now(), runLimit = RUN_LIMIT_MS, record = () => {} } = context;
  const runtime = { spawn, codexExecutable, inspectHostPolicy, createRoleFiles, createRoleCommandBackend, installedRoleRuntime,
    verifyRoleRuntime, verifierPackage, stageVerifierPackage, verifyRoleExecution, assertRolePolicy, createMainLoopTools, createMainLoopBridge,
    callTool, dispatchFreshRole, verifierTarget, createQaHandoffRecovery, createAppServer: child => new AppServer(child), ...operations };
  let current = null, lastLease = null, leaseAt = 0;
  const policy = readState(files)?.policy;
  const recovery = runtime.createQaHandoffRecovery();
  const observeLease = result => {
    lastLease = result; leaseAt = now();
    if (result.paused) {
      recovery.cancel();
      current?.pause();
    }
    if ((result.kind !== "ok" && result.kind !== "transient") || result.stop) {
      recovery.cancel();
      current?.end("stop");
    }
  };
  return {
    stopMode: "interrupt",
    observeLease,
    hasQaRecovery: () => current === null && recovery.pending(),
    cancelQaRecovery: () => recovery.cancel(),
    start({ generation, qaRecovery = false }) {
      if (current) throw new Error("A Codex cycle is already active");
      const deadline = now() + runLimit;
      const controller = new AbortController(), signal = controller.signal;
      let server, bridge, backend, identity, threadId, turnId, listener, terminal, terminalStatus, terminalTurnId, endedFor = null;
      let registered = false, turnRequested = false, interruptRequested = false, interruptPending;
      let qaActive = qaRecovery, qaDeferred = false, qaFailed = false, paused = false, invalidated = false;
      const interrupt = () => {
        if (!server || server.closed || !threadId || !turnId || terminalStatus || interruptRequested) return interruptPending;
        interruptRequested = true;
        interruptPending = server.request("turn/interrupt", { threadId, turnId });
        void interruptPending.catch(() => {});
        return interruptPending;
      };
      const end = reason => {
        if (reason !== "timeout" && reason !== "qa-deferred") { invalidated = true; recovery.cancel(); }
        if (endedFor) return;
        endedFor = reason;
        controller.abort();
        void interrupt()?.catch(() => {});
      };
      const cycle = { end, done: null, pause() { paused = true; if (qaActive) end("qa-unsafe"); } }; current = cycle;
      const assertOwner = async touch => {
        const owned = existsSync(path.dirname(files.lock)) ? await withGuard(files, () => {
          signal.throwIfAborted();
          const state = readState(files);
          if (current !== cycle || state?.lock.id !== session || !matchesBinding(state.lock.binding, input.binding) || lifecycleOf(state) !== "active"
            || state.lock.client !== "codex" || state.lock.mode !== "resident" || state.lock.unsettled || !isDeepStrictEqual(state.policy, policy)
            || (poller && (state.lock.poller?.pid !== poller.pid || state.lock.poller?.nonce !== poller.nonce))) return null;
          if (touch) {
            state.lock.seenAt = new Date().toISOString();
            atomicWrite(files.lock, state.lock);
          }
          return { event: "owned", ...sessionView(state) };
        }) : null;
        if (!owned) { end("stop"); throw new Error("Resident ownership changed"); }
        if (residentGit(input.binding.root, ["symbolic-ref", "--short", "HEAD"]) !== branch) { end("branch"); throw new Error("Resident branch changed"); }
        return owned;
      };
      const guard = async ({ remote = false, allowPaused = false, confirmOwnership = false } = {}) => {
        signal.throwIfAborted();
        let owned = await assertOwner(true);
        if (remote) {
          observeLease(await beat({}));
          if (qaActive || confirmOwnership) owned = await assertOwner();
        }
        signal.throwIfAborted();
        if (lastLease?.kind !== "ok" || lastLease.stop || now() - leaseAt > 120000) throw new Error("Live resident lease required");
        if (!allowPaused && (lastLease.paused || (confirmOwnership && paused))) throw new Error("Resident is paused");
        return owned;
      };
      const recordCycle = event => {
        if (event.event === ROLE_TRANSPORT_DIAGNOSTIC) {
          try {
            const diagnostic = roleTransportDiagnosticRow(event);
            if (diagnostic) recordSafeToolDiagnostic(record, diagnostic);
          } catch { }
          return;
        }
        if (event.event === "macos-command-settlement") {
          const diagnostic = macosCommandSettlementDiagnosticRow(event);
          if (diagnostic) return record({ ...diagnostic, generation });
          return;
        }
        if (event.event !== FILE_READ_DIAGNOSTIC) return record({ ...event, generation });
        const diagnostic = fileReadDiagnosticRow(event);
        if (diagnostic) return record(diagnostic);
      };
      const qaIo = {
        input, files, session, branch, signal, guard, now, record: recordCycle, remaining: () => Math.max(0, deadline - now()),
        callTool: runtime.callTool, dispatchFreshRole: runtime.dispatchFreshRole, verifierTarget: runtime.verifierTarget,
        defer({ reconcile = false } = {}) {
          if (current !== cycle || paused || invalidated || qaRecovery || qaDeferred || (reconcile ? endedFor !== "timeout" : endedFor !== null)) return false;
          qaDeferred = true;
          end("qa-deferred");
          return true;
        },
      };
      const recoverQaHandoff = async evidence => {
        qaActive = true;
        try {
          const children = recordedChildren(readState(files)?.lock ?? {});
          if (paused || !registered || children.length !== 1 || children[0].pid !== identity.pid || children[0].nonce !== identity.nonce) {
            throw new Error("QA verification settlement unconfirmed");
          }
          return await recovery.begin(evidence, qaIo);
        } catch (error) {
          if (!qaDeferred) { qaFailed = true; end("qa-unsafe"); }
          throw error;
        } finally { qaActive = false; }
      };
      cycle.done = (async () => {
        let failure = null;
        try {
          await guard({ remote: true });
          if (qaRecovery) {
            if (!recovery.pending() || recordedChildren(readState(files)?.lock ?? {}).length
              || residentGit(input.binding.root, ["--no-optional-locks", "status", "--porcelain", "-z"])) throw new Error("QA recovery cannot resume safely");
            await recovery.resume(qaIo);
            signal.throwIfAborted();
            return { qaRecovery: true, endedFor, failed: false, generation };
          }
          if (recovery.pending()) throw new Error("QA recovery requires its own resident generation");
          const scratch = mkdtempSync(path.join(realpathSync(tmpdir()), "harness-main-loop-"));
          const root = input.binding.root;
          const verifier = runtime.verifierPackage(), expected = JSON.parse(readFileSync(path.join(root, "docs/harness/codex-package.json"), "utf8")).verifier;
          if (verifier.path !== expected.path || verifier.checksum !== expected.checksum) throw new Error("Verifier package changed");
          const stagedVerifier = runtime.stageVerifierPackage(verifier, scratch);
          const filesystem = { ":root": "deny", ":minimal": "read", [root]: "read", [scratch]: "write",
            [path.dirname(stagedVerifier.path)]: "read",
            [path.join(root, "docs/agents/main-loop")]: "write", [path.join(root, ".git")]: "deny",
            [path.join(root, ".codex")]: "deny", [path.join(root, ".claude")]: "deny", [path.join(homedir(), ".codex")]: "deny" };
          const fileBroker = runtime.createRoleFiles(filesystem, "main-loop", { correctReadPath: true }); backend = fileBroker;
          const lifecycle = { onSpawn: value => registerChild(files, session, input.binding, value), onSettled: value => settleChild(files, session, value),
            onMacosCommandSettled: (child, onWriteFailure) => settleMacosCommandChild(files, session, input.binding, child, onWriteFailure),
            onMacosCommandDiagnostic: recordCycle,
            beforeActivate: async () => { await guard({ allowPaused: true }); } };
          const native = runtime.installedRoleRuntime();
          await runtime.verifyRoleRuntime(native, lifecycle);
          await guard({ remote: true });
          backend = await runtime.createRoleCommandBackend({ root, scratch, agent: "main-loop", fileBroker, runtime: native }, lifecycle);
          const tools = await runtime.createMainLoopTools({ input, files, session, branch, scratch, fileBroker, commandBroker: backend, guard, lifecycle, signal,
            record: recordCycle, recoverQaHandoff, residentAcceptanceReads: true, allowResidentGitShapeCorrection: true });
          bridge = await runtime.createMainLoopBridge(tools, signal, recordCycle, () => end("policy"), () => qaDeferred);
          const names = tools.tools.map(tool => tool.name), cli = runtime.codexExecutable();
          const config = ['approval_policy="never"', 'agents.enabled=false', 'features.multi_agent=false', 'features.apps=false', 'features.hooks=false', 'features.memories=false',
            'features.goals=false', 'features.view_image=false', 'features.request_permissions_tool=false', 'features.code_mode.enabled=false', 'features.shell_tool=false', 'features.unified_exec=false',
            'web_search="disabled"', 'project_doc_max_bytes=0', 'default_permissions="harness-role"', 'permissions.harness-role.extends=":read-only"',
            `permissions.harness-role.filesystem={${Object.entries(filesystem).map(([name, access]) => `${JSON.stringify(name)}=${JSON.stringify(access)}`).join(",")}}`,
            'permissions.harness-role.network.enabled=false', 'shell_environment_policy.inherit="none"'];
          const inherited = await runtime.inspectHostPolicy(cli, config, scratch, files, session, input.binding, bridge.url, names, 1200);
          await guard({ remote: true });
          const child = runtime.spawn(cli.executable, [...cli.prefix, ...[...config, ...inherited].flatMap(value => ["-c", value]), "app-server", "--stdio", "--strict-config"],
            { cwd: scratch, env: { ...childEnvironment(), HARNESS_ROLE_CAPABILITY: randomUUID() }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
          server = runtime.createAppServer(child); identity = { pid: child.pid, nonce: randomUUID() };
          if (!child.pid) throw new Error("Main-loop process unavailable");
          await registerChild(files, session, input.binding, identity); registered = true;
          await server.request("initialize", { clientInfo: { name: "stagekeeper-resident", version: "1" }, capabilities: { experimentalApi: true } });
          child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n");
          const effective = await server.request("config/read", { includeLayers: false, cwd: scratch });
          runtime.assertRolePolicy(effective.config, filesystem, bridge.url, "main-loop", true, true, false, names);
          await runtime.verifyRoleExecution(server, scratch, "main-loop", process.platform, fileBroker);
          const inventory = await server.request("skills/list", { cwds: [scratch], forceReload: true });
          const thread = await server.request("thread/start", { cwd: scratch, ephemeral: true,
            baseInstructions: "You are Stagekeeper's resident main loop in a new independent context. The server owns pipeline state. No previous conversation is provided.",
            developerInstructions: "Read the complete installed runbook by passing the supplied runbook absolute path unchanged to role_file_read. Follow its server-driven procedure and five acceptance checks. This explicitly authorized resident entry extends its foreground-only adapter: stored commit/propose policy is current permission, resident_dispatch replaces the foreground CLI, and permitted handoffs resume automatically after resident_commit. Never call prepare or adopt a foreground session. Never reset, stash, push or approve gates. Use resident_dispatch for fresh roles; never perform a role's work yourself. Completed doc-auditor and feature-scout reports are appended and committed to their fixed logs by resident_dispatch; inspect recordedReport and do not append them a second time. For acceptance check 1, the canonical impl-verifier report recorded for this item is expected independent-verification evidence, just like the recorded QA report. Product changes must still match the approved plan. Use resident_commit only for current handoffs or your acceptance report, providing repository-relative paths and observed file hashes. Only plan-verifier receives requiredVerificationPaths. For every other role, including impl-verifier and qa-verifier, omit that field or set it to null; their minimal briefing is prepared by the helper. Never pass prior verdicts. At the verify node call resident_plan_review first. Before dispatching plan-verifier, load the complete staged verifier skill and run your own round: run each selected path the way plan-verifier would, in scratch and a disposable snapshot. For path 5, keep a mutation table in the plan's Tests section: one row per Source sentence and per Covered behavior, one column per kind of implementer mistake (a boundary moved by one; a condition flipped or dropped; a member of a stated set left out or added; a step skipped; two steps swapped, or a step applied per part instead of once; a wrong operator or built-in), and in each cell one mutant and the test that kills it, or why that kind does not apply. Never key a mutant to a constant taken from the tested inputs. Run every listed mutant in a scratch harness. Your own round is the main loop's step, not a role's work. Dispatch plan-verifier only when every listed mutant dies and your round finds nothing else. To revise the plan, write the complete revised text to a file under the supplied scratch path and call resident_plan_submit; never edit repository files directly. After a pass that reports defects, revise the plan that way, run your own round again on the revised plan, and dispatch plan-verifier only when it finds nothing. After three finished passes make no further plan edit and follow resident_plan_review: validation_record when the last pass reported no defects, otherwise board_transition on_hold and tell the owner. Pass reports are for you only; a plan-verifier briefing carries only the selected verification paths. Read files through role_file_read/list/search (maxLines at most 500); write planning/review logs and receipts only under the supplied scratch path. The resident tools write the plan review round log. The repository report docs/agents/main-loop/<key>.md may be written only when pipeline_next currently returns accept. Read that current item’s exact absolute report path with role_file_read. If this read returns exists:false, create it with expectedHash:null within existing permissions. For an existing report, use the returned hash, keep its content and add the acceptance section. " + codexDirectoryLookupInstructions + " Run verification through role_command_exec in a disposable snapshot using relative paths; inspect omissions and failures. " + roleCommandLengthGuidance + " Use resident_git for HEAD, approved-plan and recorded report evidence; a report commit opens only its recorded path. After a role requests a plan commit handoff, read the normal unkeyed pipeline_next overview before checking the handoff. Always supply both key and operation to resident_git, including operation head. Owner tools, shell, arbitrary Git, extra agents and permission escalation are unavailable. Invalid file, command or commit parameters may be corrected within the existing tool schema; an ownership or policy refusal ends this cycle without bypass. For a current QA dispatch, first call resident_qa_environment and require ready evidence for the implementation commit; on blocked return the reason and stop. Then resident_dispatch runs QA independently. Implementation verification is dispatched through resident_dispatch with no previous verdict and an automatically prepared disposable copy. A verifier report handoff must still be committed and resumed on the same AgentRun even when the report says failed or blocked. This records the existing outcome; it must not rerun verification. Only wait on qa or impl-verify after that report is recorded. Never automatically retry failed QA or implementation verification. End when no permitted work remains, or on gate/cap/QA/implementation-verification/acceptance wait. Report model completion separately from server acceptance.",
            config: { "skills.config": (inventory.data ?? []).flatMap(value => value.skills ?? []).map(skill => ({ path: skill.path, enabled: false })) } });
          threadId = thread.thread?.id;
          if (!threadId) throw new Error("Main-loop thread identity missing");
          terminal = new Promise((resolve, reject) => {
            listener = message => {
              if (message.method === "transport/error") reject(new Error("Main-loop transport ended"));
              const item = message.params?.item;
              if (message.method === "item/completed" && message.params?.threadId === threadId && item?.type === "agentMessage" && item.phase !== "commentary")
                record({ event: "model-message", generation, text: String(item.text ?? "").slice(0, 6000).replace(/\b(?:hs_|hu_|ho_)[A-Za-z0-9_-]+/g, "[redacted]") });
              if (message.method === "turn/completed" && message.params?.threadId === threadId
                && (!turnId || message.params.turn?.id === turnId)) {
                terminalTurnId = message.params.turn?.id;
                terminalStatus = message.params.turn?.status;
                if (tools.hasUnsettledGitHandoff?.()) reject(new Error("Resident Git plan handoff remains incomplete"));
                else resolve(terminalStatus);
              }
            }; server.listeners.add(listener);
          });
          void terminal.catch(() => {});
          const owned = await guard({ remote: true });
          turnRequested = true;
          const turn = await server.request("turn/start", { threadId, input: [{ type: "text", text: JSON.stringify({ project: input.config.project.slug,
            repository: root, scratch, runbook: path.join(root, "docs/harness/codex-runbook.md"), verifierPath: stagedVerifier.path, session, generation, policy: owned.policy,
            instruction: "Read the complete runbook using the supplied absolute runbook path unchanged with role_file_read, then query pipeline_next and process currently permitted work. Read the verification-path catalog before selecting independent checks. Never approve a gate or push." }) }] });
          turnId = turn.turn?.id;
          if (!turnId) throw new Error("Main-loop turn identity missing");
          if (terminalTurnId && terminalTurnId !== turnId) { terminalStatus = undefined; throw new Error("Main-loop terminal identity differs"); }
          record({ event: "model-start", generation, threadId, turnId });
          if (signal.aborted) await interrupt();
          await terminal;
        } catch (error) { if (!qaDeferred) failure = error; }
        finally {
          controller.abort();
          if (turnRequested && !terminalStatus && server && !server.closed) {
            await interrupt()?.catch(() => {});
            let timer;
            try { await Promise.race([terminal?.catch(() => {}), new Promise(resolve => { timer = setTimeout(resolve, 20000); })]); }
            finally { clearTimeout(timer); }
          }
          try {
            try { if (server) await server.close(); }
            finally { try { if (bridge) await bridge.close(); } finally { await backend?.close(); } }
            if (listener) server?.listeners.delete(listener);
            if (registered && server.closed && (!turnRequested || (terminalStatus && turnId && terminalTurnId === turnId))) await settleChild(files, session, identity);
            if (recordedChildren(readState(files)?.lock ?? {}).length) throw new Error("Resident child termination unconfirmed");
          } catch (error) {
            recovery.cancel();
            throw error;
          }
          if (qaRecovery) {
            recovery.cancel();
            recordCycle({ event: "qa-recovery-settled", failed: failure !== null });
          }
        }
        if (!qaRecovery) recordCycle({ event: "model-settled", terminal: terminalStatus ?? "not-started", endedFor, failed: failure !== null,
          ...(failure && !qaFailed ? { reason: String(failure.message ?? "Cycle failed").slice(0, 500).replace(/\b(?:hs_|hu_|ho_)[A-Za-z0-9_-]+/g, "[redacted]") } : {}) });
        return { qaRecovery, qaDeferred, qaFailed, terminal: terminalStatus, endedFor, failed: failure !== null, generation };
      })().then(result => {
        current = null;
        return result;
      });
      return cycle;
    },
    classify(result) {
      if (result.qaDeferred) return { outcome: "qa-deferred", line: result.endedFor === "timeout"
        ? "QA report continuation deferred after the time limit." : "QA report continuation deferred." };
      if (result.qaRecovery || result.qaFailed || result.endedFor === "qa-unsafe") {
        return result.failed || result.endedFor ? { outcome: "qa-error", line: "QA report continuation needs attention." }
          : { outcome: "qa-settled", line: "QA report continuation finished." };
      }
      const outcome = result.endedFor === "stop" ? "cancelled" : result.endedFor === "branch" ? "branch" : result.endedFor === "timeout" ? "timeout"
        : !result.endedFor && result.terminal === "completed" && !result.failed ? "success" : "error";
      return { outcome, line: `Codex cycle ${result.generation}: ${outcome}` };
    },
  };
}
