import { createStepDiagnostics, writeManagedDiagnostic } from "./managed-diagnostics.mjs";
import { reviewDecisionInstructions } from "./managed-review-decision.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMainLoopBridge } from "./codex-main-loop.mjs";
import { createMainLoopTools } from "./codex-main-loop-tools.mjs";
import { stageVerifierPackage } from "./codex-thread.mjs";
import { verifierPackage } from "./codex-agent.mjs";
import { modelCaller } from "./runner-client.mjs";
import { callIdentity, recoverModelAttempts, withModelAttempt } from "./model-attempt.mjs";
import { supportsManagedModelHost } from "./codex-platform.mjs";
import { managedProfileDenials, runIsolatedModelTurn } from "./model-transport.mjs";
import { checkSession, gitRoot, registerChild, settleChild, settleMacosCommandChild } from "./local-session.mjs";
import { codexDirectoryLookupInstructions, createRoleFiles } from "./role-files.mjs";
import { createRoleCommandBackend, installedRoleRuntime, verifyRoleRuntime } from "./role-command-backend.mjs";
import { roleCommandLengthGuidance } from "./role-commands.mjs";
import { callTool } from "./mcp-client.mjs";
import { readInstalledTemplate } from "./template-installation.mjs";
import { residentGit } from "./resident-commit.mjs";

const codexDispatchHint = "When MCP tools are deferred, use functions.exec to call tools.mcp__harness__resident_dispatch(args) with the authorized arguments. If exec yields a running cell ID, continue that cell with functions.wait until the role returns.";

export function delegatedRoleInstructions(client, key) {
  if (client !== "codex") return "You coordinate one assigned project role. Call resident_dispatch exactly once with the given item key, omitting key when the provided key is null. After the role returns, report its result and end the turn.";
  const args = JSON.stringify(key == null ? {} : { key });
  return [
    "Coordinate the assigned project role by calling resident_dispatch exactly once.",
    "If resident_dispatch is exposed directly, use it with the arguments below. For a deferred MCP tool, send this JavaScript to functions.exec:",
    `const dispatch = ALL_TOOLS.find(t => t.name === "mcp__harness__resident_dispatch"); if (!dispatch) throw Error("dispatch-unavailable"); text(await tools[dispatch.name](${args}));`,
    "If exec yields a running cell ID, use functions.wait with that ID until it completes. Report the returned role result and end the turn.",
  ].join("\n");
}

function managedDeveloperInstructions(client, key, slot, commitInstructions) {
  const args = JSON.stringify({ key });
  const instructions = [
    `For this ${slot} entry read pipeline_next(${args}). When its action is dispatch, call resident_dispatch(${args}) now to start the assigned developer's current step. The server supplies the role and briefing.`,
    commitInstructions,
    `After committing, call resident_dispatch(${args}) again to resume the same developer run and submit its committed artifact. With commit permission disabled, leave the handoff pending.`,
    `Finish this ${slot} entry when the pipeline advances or waits for the owner.`,
  ];
  if (client === "codex") instructions.push(
    "For a deferred resident_dispatch, run this in functions.exec and wait on the same cell with functions.wait if it yields:",
    `text(await tools.mcp__harness__resident_dispatch(${args}));`,
  );
  return instructions.join("\n");
}

export function managedPlanInstructions(client, key) {
  return managedDeveloperInstructions(client, key, "plan",
    "At a commit handoff, read the plan file named in pipeline_next.note. With commit permission, use resident_commit with its repository-relative path and observed hash.");
}

export function managedImplementationInstructions(client, key) {
  return managedDeveloperInstructions(client, key, "implement",
    "At a commit handoff, read the implementation report named in pipeline_next.note and identify the workspace changes belonging to the approved implementation. With commit permission, include the report and all its changed implementation and test files in one resident_commit call. Supply each file's repository-relative path and hash from role_file_read.");
}

export function managedAcceptanceInstructions(client, key) {
  const itemKey = JSON.stringify(key), report = JSON.stringify(`docs/agents/main-loop/${key}.md`);
  const reportWriteGate = client === "codex" ? " Write the report only with write permission." : "";
  const instructions = [
    `Read pipeline_next({key:${itemKey}}). When its action is accept, you are the final reviewer. Perform the installed runbook's five acceptance checks yourself in this turn.`,
    "From board_get, read the approved plan at its planCommit and the recorded developer report at its path and commit. For resident_git diff, pass the exact planCommit as ref and the absolute paths expected by the plan and applicable role reports. coversCommittedChanges tells whether they cover all committed changes to that HEAD. For more than 50 paths, compare the sum of selectedChangedPaths from disjoint batches at the same head and ref to totalChangedPaths. Inspect the actual diffs, run the configured verification in a snapshot, and check backlog removal and the report records.",
    `For check 4, call backlog_list({includeRemoved:false}) and look for the exact key ${itemKey}. Check removedAt in backlog_get({key:${itemKey}}) or board_get({key:${itemKey}}).backlogItem for that same key. Removed rows remain available by key. Pass when the key is absent from the active list and removedAt is a timestamp. A listed item with null removedAt fails. If the observations disagree, reread both before deciding and report an unresolved discrepancy as check 4.`,
    ...(client === "codex" ? [codexDirectoryLookupInstructions] : []),
    `On all five passes, read your output report ${report} with role_file_read using its absolute path.${reportWriteGate} If exists is false, create the new report now with role_file_write and expectedHash:null. If exists is true, append your observations to the existing text using its observed hash. On a revision conflict, reread the file before writing. With commit permission, call resident_commit with the relative report path and the updated hash, then report_submit with this key, actor "main-loop", that relative path and the exact returned commit. With commit permission disabled, tell the owner which report needs a commit.`,
    "If a check fails, use acceptance_fail with its actual check numbers (1–5) and a concrete note of at most 150 characters. An unavailable check needs an explanation. Leave failed acceptance for the owner. A final chat message alone does not record either result.",
  ];
  if (client === "codex") instructions.push("For deferred tools use functions.exec. Inspect the active backlog and the retained row for check 4:",
    `text(await tools.mcp__harness__backlog_list({includeRemoved:false}));`,
    `text(await tools.mcp__harness__backlog_get({key:${itemKey}}));`,
    "On pass, set commit in the cell to the SHA returned by resident_commit and run:",
    `text(await tools.mcp__harness__report_submit({key:${itemKey}, actor:"main-loop", path:${report}, commit}));`,
    "On failure, set checks and note in the cell from your observations and run:",
    `text(await tools.mcp__harness__acceptance_fail({key:${itemKey}, checks, note}));`);
  return instructions.join("\n");
}

export function managedVerifyInstructions(client, key) {
  const itemKey = JSON.stringify(key);
  const instructions = [
    "For this managed verify entry, call resident_plan_review first with the item key and follow review.next for the returned planCommit.",
    reviewDecisionInstructions,
    "After a clean independent verdict, refresh pipeline_next for the item. When it supplies planVerification, wait for recorded on the reviewed planCommit and use its verifierRunId in validation_record. Follow the revision and hold guidance for defects.",
  ];
  if (client === "codex") instructions.push(
    "For a clean own review, use this deferred tool in functions.exec. Set planCommit and paths in that cell from the review response and the checks you actually selected:",
    `text(await tools.mcp__harness__resident_review_decide({ key: ${itemKey}, planCommit, decision: "request-verification", requiredVerificationPaths: paths }));`,
    "If exec returns a running cell ID, wait for the same cell with functions.wait until the role returns.",
  );
  return instructions.join("\n");
}

export async function runManagedPipelineStep(input, files, session, target, signal = AbortSignal.timeout(30 * 60_000), record = writeManagedDiagnostic) {
  const diagnostics = createStepDiagnostics(target, record);
  const trace = diagnostics.attempt("main-loop", target.owner);
  try {
    const result = await executeStep(input, files, session, target, signal, record, diagnostics, trace);
    const diagnostic = trace.finish(result.done ? "completed" : "paused");
    return { ...result, diagnostic };
  } catch (error) {
    trace.fail(error);
    trace.finish("failed");
    throw error;
  }
}

async function executeStep(input, files, session, target, signal, record, diagnostics, trace) {
  const root = input.binding.root, branch = residentGit(root, ["symbolic-ref", "--short", "HEAD"]);
  const owner = await checkSession(files, session, input.binding);
  const caller = modelCaller(session, input.client, owner.mode === "resident" ? "resident" : "foreground");
  const connection = { ...input, modelCaller: caller };
  await recoverModelAttempts(connection, files);
  return withModelAttempt({ input: connection, files, session, target, actor: "main-loop", diagnostics, trace }, async parent => {
    if (!supportsManagedModelHost()) throw new Error("Managed model execution needs a Windows x64 or macOS arm64 Stagekeeper bundle.");
    const scratch = mkdtempSync(path.join(realpathSync.native(tmpdir()), "stagekeeper-main-loop-"));
    const grant = new AsyncLocalStorage();
    let broker, bridge, fatalRefusal, lastDecisionRefusal;
    try {
      readInstalledTemplate(root, parent.client);
      const installed = parent.client === "codex" ? verifierPackage() : verifierPackage(fileURLToPath(new URL("../skills/reconciling-proposals-with-codebase/", import.meta.url)));
      if (parent.client === "codex") {
        const expected = JSON.parse(readFileSync(path.join(root, "docs/harness/codex-package.json"), "utf8")).verifier;
        if (installed.path !== expected.path || installed.checksum !== expected.checksum) throw new Error("Installed verifier changed.");
      }
      const verifier = stageVerifierPackage(installed, scratch);
      const permissions = { ":root": "deny", ":minimal": "read", [root]: "read", [scratch]: "write", [path.dirname(verifier.path)]: "read",
        [path.join(root, ".git")]: "deny", [path.dirname(gitRoot(root).directory)]: "deny", [path.join(root, ".codex")]: "deny", [path.join(root, ".claude")]: "deny", [path.join(homedir(), ".codex")]: "deny" };
      if (target.key) permissions[path.join(root, "docs/agents/main-loop", target.key + ".md")] = "write";
      Object.assign(permissions, managedProfileDenials(root));
      const fileBroker = createRoleFiles(permissions, "main-loop", { correctReadPath: parent.client === "codex" });
      broker = fileBroker;
      const guard = async () => {
        signal.throwIfAborted();
        const state = await checkSession(files, session, input.binding);
        if (state.event !== "owned" || state.lifecycle !== "active" || state.client !== caller.client || state.policy.commit !== owner.policy.commit
          || state.policy.propose !== owner.policy.propose || residentGit(root, ["symbolic-ref", "--short", "HEAD"]) !== branch) throw new Error("Execution ownership changed.");
        return state;
      };
      const lifecycle = { onSpawn: child => registerChild(files, session, input.binding, child), onSettled: child => settleChild(files, session, child), beforeActivate: guard,
        ...(parent.client === "codex" ? {
          onMacosCommandSettled: (child, onWriteFailure) => settleMacosCommandChild(files, session, input.binding, child, onWriteFailure),
          onMacosCommandDiagnostic: record,
        } : {}) };
      trace.update("native-runtime");
      const native = installedRoleRuntime(); await verifyRoleRuntime(native, lifecycle);
      broker = await createRoleCommandBackend({ root, scratch, agent: "main-loop", fileBroker, runtime: native }, lifecycle);
      const scopedCall = async (requested, name, args, innerSignal) => {
        await guard();
        if (requested.modelProof) return callTool(requested, name, args, innerSignal);
        if (args.key != null && args.key !== target.key) throw new Error("This turn belongs to another item.");
        if (name === "pipeline_next") {
          const raw = await callTool(connection, name, target.key ? { key: target.key } : {}, innerSignal);
          const next = target.key ? raw : raw.head;
          if (next?.modelTarget?.entry?.entryId !== target.entry.entryId || next.modelTarget.entry.runId !== target.entry.runId) {
            return args.key === undefined ? { head: { action: "none", reason: "Step advanced." }, items: [] } : { key: target.key, action: "done" };
          }
          if (args.key === undefined && target.key) return { head: { action: "none", reason: "Continue the current item." }, items: [next] };
          return target.key ? next : { ...raw, items: [] };
        }
        const proof = grant.getStore();
        if (!proof) throw new Error("A bound model tool call is required.");
        return callTool({ ...connection, modelWrites: parent.write, modelProof: { ...proof, callId: callIdentity(proof.callId + "/" + name) } }, name, args, innerSignal);
      };
      const operations = await createMainLoopTools({ input: connection, files, session, branch, scratch, fileBroker, commandBroker: broker, guard,
        lifecycle, signal, record, parentAttempt: parent, itemKey: target.key, itemStage: target.entry.slotId, itemAgent: target.agent, managedVerify: target.entry.slotId === "verify", managedAccept: target.entry.slotId === "accept" }, { callTool: scopedCall });
      const delegateOnly = ["work-assigner","work-discoverer","pm","feature-scout","doc-auditor"].includes(target.agent);
      const exposed = delegateOnly ? operations.tools.filter(tool => tool.name === "resident_dispatch") : operations.tools;
      const reviewScope = { root, scratch, key: target.key, verifier: verifier.path, slot: target.entry.slotId };
      const tools = {
        tools: exposed, fileReadScope: parent.client === "codex" ? operations.fileReadScope : undefined, receiveDispatch: trace.receiveDispatch, receivePlanReview: trace.receivePlanReview,
        startReviewTool: (name, args) => trace.startReviewTool(name, args, reviewScope),
        async call(name, args = {}, message, dispatchReceipt) {
          dispatchReceipt?.at("authorization");
          if (!exposed.some(tool => tool.name === name)) throw new Error("Tool not available for this entry.");
          const proof = await parent.authorize(name, args, message);
          if (!proof) return { event: "step-advanced", reason: "The assigned entry has ended. Finish this turn." };
          dispatchReceipt?.at("item-binding");
          if (args.key != null && args.key !== target.key || name === "resident_dispatch" && (args.key ?? null) !== target.key) throw new Error("This turn belongs to another item.");
          dispatchReceipt?.at("dispatch-check");
          return grant.run(proof, () => operations.call(name, args, message, dispatchReceipt));
        },
      };
      const turnAbort = new AbortController();
      bridge = await createMainLoopBridge(tools, signal, event => {
        const decisionCode = event.name === "resident_dispatch" ? "dispatch-refused"
          : event.name === "resident_review_decide" ? "review-decision-refused" : null;
        if (event.event === "tool-refused" && !signal.aborted && (event.rpcCode === -32000 || decisionCode)) {
          const error = new Error(`Managed tool ${event.name} refused: ${event.reason}`);
          if (decisionCode) error.code = decisionCode;
          if (event.rpcCode === -32000) fatalRefusal ??= error;
          else lastDecisionRefusal = error;
        } else if (event.event === "tool-settled" || event.event === "tool-refused") {
          lastDecisionRefusal = null;
        }
        record(event);
      }, () => turnAbort.abort());
      const instructions = readFileSync(path.join(root, parent.client === "codex" ? "docs/harness/codex-runbook.md" : "CLAUDE.md"), "utf8");
      let guidance = parent.client === "codex" ? codexDispatchHint : "";
      if (target.entry.slotId === "plan") guidance = managedPlanInstructions(parent.client, target.key);
      else if (target.entry.slotId === "implement") guidance = managedImplementationInstructions(parent.client, target.key);
      else if (target.entry.slotId === "accept") guidance = managedAcceptanceInstructions(parent.client, target.key);
      else if (target.agent === "plan-verifier") guidance = managedVerifyInstructions(parent.client, target.key);
      if (parent.client === "codex" && exposed.some(tool => tool.name === "role_command_exec")) guidance += "\n" + roleCommandLengthGuidance;
      const result = await runIsolatedModelTurn({ ...parent, cwd: scratch, url: bridge.url, tools: tools.tools.map(tool => tool.name), timeoutMs: 30 * 60000,
        instructions: (delegateOnly ? delegatedRoleInstructions(parent.client, target.key) : instructions + "\nRead repository files only with absolute paths under the repository or scratch in the briefing. Model and tool configuration files are private. Process only the supplied pipeline entry. For delegated work use resident_dispatch. Only include requiredVerificationPaths for plan-verifier. Use resident_qa_environment before QA. Only use resident_commit when permitted. Stop when the current entry changes or waits, except to handle a permitted commit handoff for this entry. When a role returns a commit handoff, read the exact artifact from pipeline_next.note (a repository-relative file path) with role_file_read. For resident_commit supply its repository-relative path and the hash returned by that read. After a commit dispatch the same role to finish its open AgentRun. Never open a human gate." + "\n" + guidance),
        prompt: JSON.stringify({ project: input.config.project.slug, repository: root, scratch, verifierPath: verifier.path, entry: target.entry, key: target.key, policy: owner.policy }),
        signal: AbortSignal.any([signal, turnAbort.signal]), onSpawn: lifecycle.onSpawn, onSettled: lifecycle.onSettled, onTurn: parent.started, onTerminal: parent.settled });
      await guard();
      const view = await callTool(connection, "pipeline_next", target.key ? { key: target.key } : {}, signal);
      const next = target.key ? view : view.head;
      const sameEntry = next?.modelTarget?.entry.runId === target.entry.runId && next.modelTarget.entry.entryId === target.entry.entryId;
      if (sameEntry && ["dispatch", "accept"].includes(next.action)) {
        if (target.entry.slotId === "accept" && next.action === "accept") throw Object.assign(new Error("The main loop ended acceptance without recording a decision."), { code: "acceptance-decision-missing" });
        if (lastDecisionRefusal) throw lastDecisionRefusal;
        if (trace.missingReviewDecision()) throw Object.assign(new Error("The main loop ended the plan review without a decision."), { code: "review-decision-missing" });
        throw new Error("The selected main loop finished without completing its assigned step.");
      }
      return { ...result, done: !sameEntry };
    } catch (error) { trace.fail(fatalRefusal ?? error); throw fatalRefusal ?? error; } finally { try { await bridge?.close(); } finally { await broker?.close(); rmSync(scratch, { recursive: true, force: true }); } }
  });
}
