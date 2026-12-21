import { assertSharedRecipeRunIn, sharedRecipeRunIssueIn } from "./shared-recipe-policy";
import { readProjectPlanIn } from "@/server/projects/api";
import { assertTemplateInstallationIn, templatePinFrom } from "./template-selection";
import { holdsRunnerLease } from "@harness/app-core/execution/runner-status.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { developmentRunIssue, dispatcherFor, isGateId } from "@harness/app-core/pipeline/pipeline.mjs";
import { routingIdentity } from "@harness/app-core/pipeline/model-policy.mjs";
import { MODEL_ROUTING_PROTOCOL, resolveModelTarget, isModelId, type ExecutionClient } from "@harness/shared/execution/model-selection.mjs";
import { checkCatalogChoices, managedModelSnapshot, modelRoutingEnabled } from "./model-routing";
import { PipelineRejection, withPipelineWrite } from "./lock-pipeline";

type Tx = Prisma.TransactionClient;
const entrySchema = z.object({ runId: z.string().min(1).max(200), entryId: z.string().min(1).max(200), slotId: z.string().min(1).max(200) });
export const modelProofSchema = z.object({ id: z.uuid(), secret: z.string().regex(/^[a-f0-9]{64}$/), callId: z.uuid().optional() }).strict();
export const modelControlSchema = z.object({
  protocol: z.literal(MODEL_ROUTING_PROTOCOL), session: z.uuid(), host: z.string().min(1).max(64), client: z.enum(["claude", "codex"]),
  action: z.enum(["advice", "reserve", "activate", "check", "receipt", "finish"]), kind: z.enum(["item", "work"]).optional(),
  entry: entrySchema.optional(), actor: z.string().min(1).max(120).optional(), requestId: z.uuid().optional(), proof: modelProofSchema.optional(), operationId: z.uuid().optional(),
  parent: modelProofSchema.optional(), reason: z.enum(["installation","model","permission","completion","failed"]).optional(), observedModel: z.string().refine(isModelId).optional(), resolvedModel: z.string().refine(isModelId).optional(),
  state: z.enum(["done","paused","failed","uncertain"]).optional(), mode: z.enum(["foreground","resident"]),
}).strict();
export const MODEL_ATTEMPT_REASON_MESSAGES = Object.freeze({
  installation: "The selected client or its Stagekeeper installation is unavailable.",
  model: "The selected model is unavailable or its identity could not be confirmed.",
  permission: "The role could not execute with its permitted tools.",
  completion: "Role completion could not be confirmed. Settle the local session before retrying.",
  failed: "The selected role stopped before completing the step.",
} as const);
export type ModelControl = z.infer<typeof modelControlSchema>;
type Proof = z.infer<typeof modelProofSchema>;
type Entry = z.infer<typeof entrySchema>;
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const live = ["reserved","running","uncertain"];
export class ModelExecutionRejection extends PipelineRejection {}
function refused(reason: string): never { throw new ModelExecutionRejection(reason); }
const lifetime = 20 * 60_000;
async function verifyHolder(tx: Tx, projectId: string, mode: string, client: string, session: string, host: string, tokenId: string) {
  const holder = await tx.runner.findUnique({ where: { projectId } });
  if (mode === "resident" && (!holder || holder.mode !== "resident" || !holdsRunnerLease(holder, null, new Date())
    || holder.session !== session || holder.client !== client || holder.tokenId !== tokenId || holder.host !== host)) refused("Resident ownership changed.");
  if (mode === "foreground" && holder?.mode === "resident" && holdsRunnerLease(holder, null, new Date())) refused("Another runner owns this project.");
}
type ToolCall = { projectId: string; tokenId: string; name: string; proof?: Proof; key?: string; role?: string; roleRunId?: string; entry?: Entry; inputHash: string; client?: ExecutionClient };
const calls = new AsyncLocalStorage<ToolCall>();

export function withModelTool<T>(scope: { projectId: string; tokenId: string }, name: string, args: {
  modelProof?: Proof; key?: string; agent?: string; actor?: string; runId?: string; assignmentRunId?: string; entry?: Entry; client?: ExecutionClient;
}, work: () => Promise<T>): Promise<T> {
  const { modelProof: proof, ...input } = args;
  return calls.run({ projectId: scope.projectId, tokenId: scope.tokenId, name, proof, key: args.key, entry: args.entry,
    role: args.actor ?? args.agent, client: args.client, roleRunId: args.assignmentRunId ?? args.runId, inputHash: digest(routingIdentity([name, input])) }, work);
}

async function runTarget(tx: Tx, projectId: string, kind: "work" | "item", runId: string) {
  if (kind === "work") {
    const work = await tx.pipelineWorkRun.findFirst({ where: { id: runId, projectId, closedAt: null }, include: { version: { select: { recipePins: true } } } });
    if (!work) return null;
    return { ...work, key: null, workspaceAgent: null, agent: dispatcherFor(work.node, ""), blocked: false };
  }
  const run = await tx.pipelineRun.findFirst({ where: { id: runId, closedAt: null, currentFor: { projectId, discardedAt: null } },
    include: { version: { select: { recipePins: true } }, boardItem: { include: { backlogItem: { select: { key: true } } } } } });
  if (!run || !run.node) return null;
  return { ...run, key: run.boardItem.backlogItem.key, workspaceAgent: run.boardItem.agent, agent: dispatcherFor(run.node, run.boardItem.agent), blocked: run.boardItem.status === "on_hold" };
}

export async function readModelAdvice(tx: Tx, projectId: string, key?: string, startingClient: ExecutionClient = "claude", host?: string) {
  const active = key === undefined
    ? await tx.pipelineWorkRun.findFirst({ where: { projectId, closedAt: null }, select: { id: true } })
    : (await tx.boardItem.findFirst({ where: { projectId, discardedAt: null, backlogItem: { key } }, orderBy: { proposedOn: "desc" }, select: { run: { select: { id: true } } } }))?.run;
  if (!active) return null;
  const kind = key === undefined ? "work" : "item";
  const run = await runTarget(tx, projectId, kind, active.id);
  const snap = managedModelSnapshot(run?.modelSnapshot);
  if (!run || !snap || !run.entryId || !run.node) return null;
  if (run.version?.recipePins) {
    try { await assertSharedRecipeRunIn(tx, projectId, run.version.recipePins, await readProjectPlanIn(tx, projectId), { lock: false, workspaceAgent: run.workspaceAgent }); }
    catch (error) { if (error instanceof PipelineRejection) return null; throw error; }
  }
  const ownerClient = run.modelOwnerClient === "claude" || run.modelOwnerClient === "codex" ? run.modelOwnerClient : startingClient;
  let owner = run.modelOwnerClient ? { client: ownerClient, model: run.modelOwnerModel } : resolveModelTarget(ownerClient, snap.defaults, snap.routing?.workflow);
  let role = resolveModelTarget(ownerClient, snap.defaults, snap.routing?.workflow, snap.routing?.roles[run.node]?.target);
  const entry = { runId: run.id, entryId: run.entryId, slotId: run.node };
  const round = run.key && run.node === "verify" ? (await tx.transitionEvent.findFirst({ where: { boardItem: { projectId, currentRunId: run.id }, note: "plan" }, orderBy: [{ at: "desc" }, { id: "desc" }], select: { id: true } }))?.id : undefined;
  const attempts = await tx.modelAttempt.findMany({ where: { projectId, runId: run.id, entryId: run.entryId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], distinct: ["actor"] });
  const parentRetry = attempts.find(attempt => attempt.actor === "main-loop" && attempt.state === "retry");
  const roleRetry = attempts.find(attempt => attempt.actor === run.agent && attempt.state === "retry");
  if (parentRetry) owner = { ...owner, model: parentRetry.retryModel ?? parentRetry.requestedModel };
  if (roleRetry) role = { ...role, model: roleRetry.retryModel ?? roleRetry.requestedModel };
  const failed = attempts.find(attempt => ["failed", "uncertain"].includes(attempt.state));
  const revision = attempts.reduce((total, attempt) => total + attempt.revision, 0);
  let wait = failed ? { id: failed.id, reason: failed.reason ?? "Check the selected model and retry.", state: failed.state } : null;
  if (!wait && owner.client !== startingClient) wait = { id: run.id, state: "owner", reason: `Continue this workflow with its selected ${owner.client} main loop.` };
  if (!wait && host) {
    const catalogs = await tx.modelCatalog.findMany({ where: { projectId, host }, select: { client: true, models: true } });
    const missing = [owner, role].find(target => target.model && !catalogs.some(catalog => catalog.client === target.client && catalog.models.includes(target.model!)));
    if (missing) wait = { id: run.id, state: "installation", reason: `Sync ${missing.client} models on this host and confirm access to ${missing.model}.` };
  }
  const roleTemplateRelease = run.templateReleaseId
    ? await assertTemplateInstallationIn(tx, projectId, templatePinFrom(run), { client: role.client }) : undefined;
  return { protocol: MODEL_ROUTING_PROTOCOL, kind, entry, owner, role, ...(roleTemplateRelease ? { roleTemplateRelease } : {}), ...(round ? { round } : {}), agent: run.agent, key: run.key, revision, wait };
}

async function authorizedAttempt(tx: Tx, projectId: string, tokenId: string, proof?: Proof) {
  if (!proof) return refused("A current model execution grant is required.");
  const attempt = await tx.modelAttempt.findUnique({ where: { id: proof.id } });
  if (!attempt || attempt.projectId !== projectId || attempt.tokenId !== tokenId || attempt.proofHash !== digest(proof.secret)) return refused("Model execution grant refused.");
  return attempt;
}

export async function readModelReplayIn(tx: Tx, projectId: string) {
  const call = calls.getStore();
  const callId = call?.proof?.callId;
  if (!call || !callId) return null;
  const attempt = await authorizedAttempt(tx, projectId, call.tokenId, call.proof);
  const receipt = await tx.modelWriteReceipt.findUnique({ where: { attemptId_callId: { attemptId: attempt.id, callId } } });
  if (receipt && (call.projectId !== projectId || receipt.inputHash !== call.inputHash)) refused("Operation identity was reused for different input.");
  if (receipt && call.name === "agent_next") {
    const run = attempt.runKind === "work"
      ? await tx.pipelineWorkRun.findFirst({ where: { id: attempt.runId, projectId }, include: { version: true } })
      : await tx.pipelineRun.findFirst({ where: { id: attempt.runId, boardItem: { projectId } }, include: { version: true } });
    const issue = run ? developmentRunIssue(run) : null;
    if (issue) refused(issue);
    if (run?.version.recipePins) {
      const authority = await sharedRecipeRunIssueIn(tx, projectId, run.version.recipePins, await readProjectPlanIn(tx, projectId));
      if (authority) refused(authority);
    }
  }
  return receipt;
}

export async function recordModelResultIn(tx: Tx, grant: Awaited<ReturnType<typeof requireModelToolIn>>, result: unknown) {
  if (!grant) return;
  const callId = grant.call.proof?.callId;
  if (!callId) return refused("Managed writes require an operation ID.");
  await tx.modelWriteReceipt.create({ data: { attemptId: grant.attempt.id, callId, inputHash: grant.call.inputHash, result: JSON.parse(JSON.stringify(result)) } });
}

export async function modelCommand(db: PrismaClient, projectId: string, tokenId: string, input: ModelControl) {
  try {
    return await withPipelineWrite(db, projectId, undefined, async ({ tx, plan }) => {
      if (!modelRoutingEnabled() && input.action !== "finish" && input.action !== "receipt") return refused("Managed model execution is paused.");
      const proof = input.proof;
      if (!proof || !input.kind || !input.entry) return refused("Model execution binding is missing.");
      const { kind, entry } = input;
      if (input.action !== "finish" && input.action !== "receipt") await verifyHolder(tx, projectId, input.mode, input.client, input.session, input.host, tokenId);
      const run = await runTarget(tx, projectId, kind, entry.runId);
      if (run?.version?.recipePins && input.action !== "finish" && input.action !== "receipt") await assertSharedRecipeRunIn(tx, projectId, run.version.recipePins, plan, { workspaceAgent: run.workspaceAgent });
      const current = run && !run.blocked && run.node === entry.slotId && run.entryId === entry.entryId;
      if (input.action !== "reserve") {
        const attempt = await authorizedAttempt(tx, projectId, tokenId, proof);
        if (attempt.actor !== input.actor || attempt.slot !== entry.slotId || attempt.session !== input.session || attempt.runId !== entry.runId || attempt.entryId !== entry.entryId || attempt.host !== input.host || attempt.ownerClient !== input.client || attempt.ownerMode !== input.mode || attempt.runKind !== kind) return refused("Model execution binding changed.");
        if (input.action === "receipt") {
          if (!input.operationId) return refused("Missing operation identity.");
          const receipt = await tx.modelWriteReceipt.findUnique({ where: { attemptId_callId: { attemptId: attempt.id, callId: input.operationId } }, select: { callId: true } });
          return { ok: true as const, item: { state: attempt.state, recorded: receipt !== null } };
        }
        if (input.action === "finish") {
          if (!input.state) return refused("Missing role completion.");
          if (!["reserved","running","uncertain"].includes(attempt.state)) return attempt.state === input.state ? { ok: true as const, item: { state: attempt.state } } : refused("Model attempt already closed.");
          if (input.state === "done" && !attempt.observedModel) return refused("No model observed for this attempt.");
          if (input.state === "done") {
            if (attempt.actor === "main-loop" && current) return refused("The assigned pipeline entry is still active.");
            if (attempt.actor !== "main-loop") {
              const receipt = await tx.modelWriteReceipt.findFirst({ where: { attemptId: attempt.id, result: { path: ["item", "done"], equals: true } }, select: { callId: true } });
              if (!receipt) return refused("No terminal role receipt was recorded.");
            }
          }
          if (await tx.modelAttempt.count({ where: { parentId: attempt.id, state: { in: live } } })) return refused("Wait for the delegated role to settle.");
          await tx.modelAttempt.update({ where: { id: attempt.id }, data: { state: input.state, endedAt: new Date(),
            reason: ["failed","uncertain"].includes(input.state) ? MODEL_ATTEMPT_REASON_MESSAGES[input.reason ?? (input.state === "uncertain" ? "completion" : "failed")] : null } });
          return { ok: true as const, item: { state: input.state } };
        }
        if (attempt.expiresAt <= new Date()) return refused("Stale model execution.");
        if (!current) {
          if (input.action === "check" && attempt.state === "running" && attempt.actor === "main-loop") return { ok: true as const, item: { state: "advanced" } };
          return refused("Stale model execution.");
        }
        if (attempt.parentId) {
          const parent = await tx.modelAttempt.findUnique({ where: { id: attempt.parentId } });
          if (!parent || parent.state !== "running" || parent.expiresAt <= new Date()) return refused("Parent model execution is no longer active.");
          if (parent.expiresAt.getTime() - Date.now() < lifetime / 2) await tx.modelAttempt.update({ where: { id: parent.id }, data: { expiresAt: new Date(Date.now() + lifetime) } });
        }
        if (input.action === "activate") {
          const observed = input.observedModel;
          const catalog = await tx.modelCatalog.findUnique({ where: { projectId_host_client: { projectId, host: attempt.host, client: attempt.client } } });
          const aliases = catalog?.aliases;
          const alias = attempt.requestedModel && aliases && typeof aliases === "object" && !Array.isArray(aliases) ? aliases[attempt.requestedModel] : null;
          const expected = typeof alias === "string" ? alias : attempt.requestedModel;
          if (!observed || (expected && expected !== observed) || (typeof alias === "string" && input.resolvedModel !== alias)
            || (attempt.observedModel && attempt.observedModel !== observed) || !["reserved","running"].includes(attempt.state)) return refused("Selected model was not confirmed.");
          await tx.modelAttempt.update({ where: { id: attempt.id }, data: { state: "running", observedModel: observed } });
        } else {
          if (input.action !== "check" || attempt.state !== "running") return refused("Model attempt is not running.");
          if (attempt.expiresAt.getTime() - Date.now() < lifetime / 2) await tx.modelAttempt.update({ where: { id: attempt.id }, data: { expiresAt: new Date(Date.now() + lifetime) } });
        }
        return { ok: true as const, item: { state: "running" } };
      }
      if (!run || !current || isGateId(entry.slotId) || !input.actor || !input.requestId) return refused("No current dispatch for this model request.");
      const advice = await readModelAdvice(tx, projectId, run.key ?? undefined, input.client, input.host);
      if (!advice || advice.entry.runId !== entry.runId || advice.owner.client !== input.client) return refused("Use the workflow's selected main loop.");
      const isParent = input.actor === "main-loop";
      const target = isParent ? advice.owner : advice.role;
      let parentId: string | null = null;
      if (!isParent) {
        const parent = await authorizedAttempt(tx, projectId, tokenId, input.parent);
        if (input.actor !== run.agent || parent.actor !== "main-loop" || parent.session !== input.session || parent.runId !== run.id || parent.entryId !== run.entryId
          || parent.state !== "running" || parent.expiresAt <= new Date()) return refused("Parent model execution differs.");
        parentId = parent.id;
      }
      const existing = await tx.modelAttempt.findUnique({ where: { projectId_requestId: { projectId, requestId: input.requestId } } });
      if (existing) {
        if (existing.id !== proof.id || existing.proofHash !== digest(proof.secret) || existing.session !== input.session || existing.actor !== input.actor || existing.parentId !== parentId
          || existing.ownerMode !== input.mode || existing.host !== input.host || existing.ownerClient !== input.client || existing.runId !== run.id || existing.entryId !== entry.entryId || existing.tokenId !== tokenId) return refused("Conflicting model request.");
        return { ok: true as const, item: { state: existing.state, replay: true } };
      }
      if (advice.wait) return refused(advice.wait.reason);
      if (await tx.modelAttempt.count({ where: { projectId, runId: run.id, entryId: entry.entryId, actor: input.actor, state: { in: live } } })) return refused("A model attempt is already active.");
      let round = entry.entryId;
      if (!isParent && run.key && input.actor === "plan-verifier") {
        const last = await tx.transitionEvent.findFirst({ where: { boardItem: { projectId, currentRunId: run.id }, note: "plan" }, orderBy: [{ at: "desc" }, { id: "desc" }] });
        if (!last) return refused("Submit a plan before independent verification.");
        round = last.id;
      }
      const prior = await tx.modelAttempt.findFirst({ where: { projectId, runId: run.id, entryId: entry.entryId, actor: input.actor, round }, orderBy: { createdAt: "desc" } });
      if (prior?.state === "done" && !isParent) return { ok: true as const, item: { state: "done", completedId: prior.id, observedModel: prior.observedModel } };
      const requestedModel = prior?.state === "retry" ? prior.retryModel ?? prior.requestedModel
        : prior?.state === "paused" ? prior.requestedModel : target.model;
      if (run.modelOwnerClient === null) {
        if (kind === "work") await tx.pipelineWorkRun.update({ where: { id: run.id }, data: { modelOwnerClient: input.client, modelOwnerModel: advice.owner.model } });
        else await tx.pipelineRun.update({ where: { id: run.id }, data: { modelOwnerClient: input.client, modelOwnerModel: advice.owner.model } });
      }
      await tx.modelAttempt.create({ data: { id: proof.id, projectId, tokenId, requestId: input.requestId, proofHash: digest(proof.secret),
        session: input.session, host: input.host, ownerClient: input.client, ownerMode: input.mode, runKind: kind, runId: run.id, entryId: entry.entryId, slot: entry.slotId,
        actor: input.actor, itemKey: run.key, parentId, client: target.client, requestedModel,
        state: "reserved", round, revision: (prior?.revision ?? 0) + 1, expiresAt: new Date(Date.now() + lifetime) } });
      return { ok: true as const, item: { state: "reserved", target: { ...target, model: requestedModel } } };
    });
  } catch (error) {
    if (error instanceof PipelineRejection) return { ok: false as const, reason: error.message };
    throw error;
  }
}

export async function requireModelToolIn(tx: Tx, projectId: string, closedTerminal = false) {
  const call = calls.getStore();
  if (!call) return null;
  const key = call.key;
  let entry = call.entry;
  let kind: "item" | "work" = "item";
  if (call.roleRunId) {
    const agent = await tx.agentRun.findFirst({ where: { id: call.roleRunId, projectId } });
    if (agent?.workRunId && agent.workEntryId) {
      entry = { runId: agent.workRunId, entryId: agent.workEntryId, slotId: agent.agent }; kind = "work";
    } else if (agent?.pipelineRunId && agent.pipelineEntryId) {
      entry = { runId: agent.pipelineRunId, entryId: agent.pipelineEntryId, slotId: agent.pipelineNode ?? agent.agent };
    }
  }
  let run = entry ? await runTarget(tx, projectId, kind, entry.runId) : null;
  if (entry && !run && kind === "item") { kind = "work"; run = await runTarget(tx, projectId, kind, entry.runId); }
  if (!entry && key) {
    const board = await tx.boardItem.findFirst({ where: { projectId, discardedAt: null, backlogItem: { key } }, orderBy: { proposedOn: "desc" }, select: { currentRunId: true } });
    if (board?.currentRunId) run = await runTarget(tx, projectId, "item", board.currentRunId);
  }
  if (!entry && !run && (!key || call.name === "board_propose")) {
    const work = await tx.pipelineWorkRun.findFirst({ where: { projectId, closedAt: null }, select: { id: true } });
    if (work) run = await runTarget(tx, projectId, "work", work.id);
  }
  if (run?.version?.recipePins) {
    const authority = await sharedRecipeRunIssueIn(tx, projectId, run.version.recipePins, await readProjectPlanIn(tx, projectId), { workspaceAgent: run.workspaceAgent });
    if (authority) refused(authority);
  }
  if (!call.proof) {
    let snapshot = run?.modelSnapshot;
    if (!run && entry) {
      const stored = kind === "work"
        ? await tx.pipelineWorkRun.findFirst({ where: { id: entry.runId, projectId }, select: { modelSnapshot: true } })
        : await tx.pipelineRun.findFirst({ where: { id: entry.runId, boardItem: { projectId } }, select: { modelSnapshot: true } });
      snapshot = stored?.modelSnapshot;
    }
    if (!managedModelSnapshot(snapshot)) return null;
  }
  const attempt = await authorizedAttempt(tx, projectId, call.tokenId, call.proof);
  const terminalReceipt = closedTerminal && call.name === "agent_next" && call.role === attempt.actor && call.key === attempt.itemKey
    && entry?.runId === attempt.runId && entry?.entryId === attempt.entryId && entry?.slotId === attempt.slot;
  const current = run && !run.blocked && run.id === attempt.runId && run.entryId === attempt.entryId && run.node === attempt.slot;
  if ((!current && !terminalReceipt) || attempt.state !== "running" || attempt.expiresAt <= new Date()
    || (entry && entry.entryId !== attempt.entryId) || (call.client && attempt.client !== call.client)) return refused("The model grant no longer matches this step.");
  if (!modelRoutingEnabled()) return refused("Managed model execution is paused.");
  await verifyHolder(tx, projectId, attempt.ownerMode, attempt.ownerClient, attempt.session, attempt.host, call.tokenId);
  if (attempt.parentId) {
    const parent = await tx.modelAttempt.findUnique({ where: { id: attempt.parentId } });
    if (!parent || parent.state !== "running" || parent.expiresAt <= new Date()) return refused("Parent model execution is no longer active.");
  }
  if (call.projectId !== projectId || (call.name !== "board_propose" && key && key !== attempt.itemKey)) return refused("The model grant belongs to another item.");
  const parent = attempt.actor === "main-loop";
  const allowed = parent ? ["plan_submit","report_submit","validation_record","acceptance_fail","board_transition"]
    : attempt.actor === "work-assigner" || attempt.actor === "pm" ? ["agent_next","board_propose"]
    : ["work-discoverer","feature-scout"].includes(attempt.actor) ? ["agent_next","backlog_add"]
    : ["qa-verifier","impl-verifier"].includes(attempt.actor) ? ["agent_next","report_submit"]
    : attempt.actor === "doc-auditor" || attempt.actor === "plan-verifier" ? ["agent_next"] : ["agent_next","report_submit","plan_submit","board_transition"];
  if (!allowed.includes(call.name) || (call.name === "agent_next" || call.name === "report_submit") && call.role !== attempt.actor) return refused("This tool is not permitted for the current role.");
  return { attempt, call };
}

export async function allowModelRetry(db: PrismaClient, projectId: string, userId: string, id: string, revision: number, model: string | null) {
  if (model !== null && !isModelId(model)) return { ok: false as const, reason: "Invalid retry model." };
  return withPipelineWrite(db, projectId, userId, async ({ tx }) => {
    const attempt = await tx.modelAttempt.findFirst({ where: { projectId, id, revision, state: "failed", endedAt: { not: null } } });
    if (!attempt) return { ok: false as const, reason: "Only a settled failed attempt can be retried." };
    const run = await runTarget(tx, projectId, attempt.runKind === "work" ? "work" : "item", attempt.runId);
    if (!run || run.entryId !== attempt.entryId) return { ok: false as const, reason: "The step already changed." };
    const newer = await tx.modelAttempt.findFirst({ where: { projectId, runId: attempt.runId, entryId: attempt.entryId, actor: attempt.actor,
      OR: [{ createdAt: { gt: attempt.createdAt } }, { createdAt: attempt.createdAt, id: { gt: attempt.id } }] }, select: { id: true } });
    if (newer) return { ok: false as const, reason: "A newer attempt exists for this role." };
    if (model !== null) await checkCatalogChoices(tx, projectId, [{ client: attempt.client === "claude" ? "claude" : "codex", model }]);
    await tx.modelAttempt.update({ where: { id }, data: { state: "retry", revision: { increment: 1 },
      retryModel: model } });
    return { ok: true as const };
  }).catch((error: unknown) => {
    if (error instanceof PipelineRejection) return { ok: false as const, reason: error.message };
    throw error;
  });
}
