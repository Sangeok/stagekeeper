import { sharedRecipeRunIssueIn, ModelExecutionRejection, readModelReplayIn, recordModelResultIn, requireModelToolIn } from "@/server/pipeline/api";
import { selectTemplateReleaseForRunIn, assertTemplateInstallationIn, templatePinFrom } from "@/server/pipeline/api";
import type { TemplatePin, TemplateMetadata } from "@/server/pipeline/contracts";
import { TemplateExecutionRejection } from "@/server/pipeline/api";
import { allowsAgent } from "@harness/app-core/plans/entitlement.mjs";
import { readAccountUsageIn, usageLimitFailure } from "@/server/usage/api";
import { readDatabaseClockIn } from "@/server/database-clock";
import { developmentRunIssue, dispatcherFor, isItemNode, SLOT_FORMAT, AUTO_SCOUT_DISABLED_REASON } from "@harness/app-core/pipeline/pipeline.mjs";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { readProjectAccessIn } from "@/server/projects/api";
import { hasActiveLegacyScoutSlot } from "@/server/pipeline/api";
import type { NextDeps, NextInput, NextOutput, Scope, OutcomeCommit, CommitResult } from "./next";
import type { ServerResult } from "@/server/result";

class StaleCursor extends Error {
  constructor(readonly check: string, readonly correction?: string) { super(`stale cursor: ${check}`); }
}

function auditInputMistake(input: NextInput, node: string, itemKey: string) {
  if (!input.entry || input.outcome !== undefined || input.receipt !== undefined || input.stepId !== undefined) return;
  if (input.entry.slotId !== node) {
    if (node === "doc-audit" && input.entry.slotId === "doc-auditor" && input.key === undefined && input.agentRunId === undefined) {
      return new StaleCursor("pipeline-node-moved", "Use the exact slotId in agentNext.entry, not the role name. Ask the main loop for fresh pipeline_next advice.");
    }
    return;
  }
  if (input.agentRunId === undefined && (input.key === itemKey || input.key === "")) {
    return new StaleCursor("item-key-differs", "Omit key on doc-auditor calls. Use the assigned agentNext entry without outcome.");
  }
  if (input.key === undefined && input.agentRunId === input.entry.runId) {
    return new StaleCursor("agent-run-differs", "Omit agentRunId on the first call. Keep the pipeline run ID inside the assigned entry.");
  }
}
class CursorRollback extends Error {
  constructor(readonly result: ServerResult<NextOutput>) { super("Outcome transaction must roll back"); }
}
const CURSOR_TRANSACTION_TIMEOUT_MS = 15_000;
const stale = () => ({ ok: false as const, reason: "stale: call pipeline_next and agent_next without outcome; do not resubmit old work with new ids" });

export function cursorTransaction(client: PrismaClient, base: NextDeps, readsForTransaction?: (tx: Prisma.TransactionClient) => Pick<NextDeps, "template" | "vars" | "itemAgent">): NonNullable<NextDeps["withCursor"]> {
  return async (scope: Scope, input: NextInput, key, work): Promise<ServerResult<NextOutput>> => {
    try {
      return await client.$transaction(async (tx) => {
        const { projectId, tokenId } = scope;
        const owner = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { ownerUserId: true } });
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${owner.ownerUserId} FOR UPDATE`;
        const access = await readProjectAccessIn(tx, projectId);
        if (!access.available) return { ok: false, reason: access.reason };
        const replay = await readModelReplayIn(tx, projectId);
        if (replay) return replay.result as unknown as ServerResult<NextOutput>;
        const roster = (await tx.workspace.findMany({ where: { projectId }, select: { agent: true } })).map((r) => r.agent);
        if (!allowsAgent(access.plan, input.agent, roster)) return { ok: false, reason: `agent is not on the ${access.plan} plan` };
        const channel = await tx.templateChannel.findUniqueOrThrow({ where: { id: "default" } });
        if (!["legacy", "versioned"].includes(channel.mode)) throw new TemplateExecutionRejection("Unsupported template channel mode.");
        const versioned = channel.mode === "versioned";
        if (!versioned && (input.installation || input.execution)) return { ok: false, reason: "Template release protocol is not active" };
        if (versioned && ((!input.entry && !input.execution) || (input.entry && input.execution))) return { ok: false, reason: "An explicit template execution context is required" };
        if (versioned && input.execution?.kind === "standalone" && key !== null) return { ok: false, reason: "Use pipeline_next to obtain this item's parent execution" };
        const legacy = input.execution?.kind === "legacy" ? input.execution : undefined;
        const entry = input.entry ?? (legacy ? { runId: legacy.runId, entryId: null, slotId: legacy.node } : undefined);
        if (input.agent === "feature-scout" && !entry && key === null) {
          const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { autoScoutEnabled: true } });
          if (!project.autoScoutEnabled && !await hasActiveLegacyScoutSlot(tx, projectId)) return { ok: false, reason: AUTO_SCOUT_DISABLED_REASON };
        }
        const claim = input.outcome ? input.receipt ?? null : null;
        if (input.outcome && !claim) throw new StaleCursor("outcome-without-receipt");
        let closedTerminal = false;
        const workRun = input.entry && key === null ? await tx.pipelineWorkRun.findUnique({ where: { id: input.entry.runId }, include: { version: true } }) : null;
        if (["work-assigner", "work-discoverer"].includes(input.agent) && !entry) throw new StaleCursor("work-role-without-entry");
        if (workRun && entry) {
          if (workRun.projectId !== projectId || workRun.closedAt || workRun.entryId !== entry.entryId || workRun.node !== entry.slotId
            || dispatcherFor(entry.slotId, "") !== input.agent || key !== null) throw new StaleCursor("work-run-differs");
          const issue = developmentRunIssue(workRun) ?? await sharedRecipeRunIssueIn(tx, projectId, workRun.version.recipePins, access.plan);
          if (issue) return { ok: false, reason: issue };
        } else if (entry) {
          await tx.$queryRaw`SELECT "id" FROM "PipelineRun" WHERE "id" = ${entry.runId} FOR UPDATE`;
          const pipeline = await tx.pipelineRun.findUnique({ where: { id: entry.runId }, include: { version: true, boardItem: { include: { backlogItem: true } } } });
          if (!pipeline || pipeline.boardItem.projectId !== projectId || pipeline.boardItem.discardedAt || (legacy ? pipeline.version.format !== null : pipeline.version.format !== SLOT_FORMAT)) throw new StaleCursor("pipeline-run-unusable");
          const latest = await tx.boardItem.findFirst({ where: { projectId, backlogItemId: pipeline.boardItem.backlogItemId, discardedAt: null }, orderBy: { proposedOn: "desc" }, select: { id: true } });
          if (latest?.id !== pipeline.boardItemId) throw new StaleCursor("item-row-replaced");
          const issue = developmentRunIssue(pipeline) ?? await sharedRecipeRunIssueIn(tx, projectId, pipeline.version.recipePins, access.plan, { workspaceAgent: pipeline.boardItem.agent });
          if (issue) return { ok: false, reason: issue };
          if (pipeline.boardItem.currentRunId && pipeline.boardItem.currentRunId !== pipeline.id) throw new StaleCursor("item-run-replaced");
          if (dispatcherFor(entry.slotId, pipeline.boardItem.agent) !== input.agent) throw new StaleCursor("slot-agent-differs");
          if (versioned && input.agent === "doc-auditor" && input.entry && !pipeline.closedAt
            && pipeline.entryId === entry.entryId && pipeline.boardItem.status !== "on_hold" && pipeline.boardItem.currentRunId === pipeline.id) {
            const mistake = auditInputMistake(input, pipeline.node, pipeline.boardItem.backlogItem.key);
            if (mistake && !await tx.agentRun.findFirst({
              where: { projectId, agent: input.agent, pipelineRunId: pipeline.id, pipelineEntryId: entry.entryId }, select: { id: true },
            })) throw mistake;
          }
          const expectedKey = isItemNode(entry.slotId) ? pipeline.boardItem.backlogItem.key : null;
          if (key === null && expectedKey !== null) return { ok: false, reason: `This item role requires key ${expectedKey} on every agent_next call, including resume and outcome. Keep the same entry and receipt when correcting a missing key.` };
          if (key !== expectedKey) throw new StaleCursor("item-key-differs");
          if (claim && (input.agentRunId !== undefined && input.agentRunId !== claim.runId || input.stepId !== undefined && input.stepId !== claim.stepId)) throw new StaleCursor("claim-binding-differs");
          if (input.outcome && claim) {
            const prior = await tx.agentRun.findUnique({ where: { id: claim.runId } });
            const receiptMatchesPriorRun = prior !== null && prior.projectId === projectId && prior.agent === input.agent && prior.key === key
              && prior.pipelineRunId === entry.runId && prior.pipelineEntryId === entry.entryId && (!legacy || prior.pipelineNode === legacy.node) && prior.stepId === claim.stepId && prior.revision === claim.revision;
            const priorStepIsRecordedTerminal = !!prior?.closedAt
              && ((prior.stepId === "plan" && entry.slotId === "plan" && (pipeline.boardItem.status === "in_review" || pipeline.boardItem.status === "on_hold"))
                || (prior.stepId === "hold" && pipeline.boardItem.status === "on_hold"));
            closedTerminal = ["ok", "failed", "blocked"].includes(input.outcome) && receiptMatchesPriorRun && priorStepIsRecordedTerminal;
            if (closedTerminal && prior?.closedAt) {
              closedTerminal = await tx.transitionEvent.findFirst({ where: {
                boardItemId: pipeline.boardItemId,
                ...(prior.stepId === "plan" ? { from: "planning", to: pipeline.boardItem.status } : { to: "on_hold" }),
                at: prior.closedAt,
              }, select: { id: true } }) !== null;
            }
          }
          if (!closedTerminal) {
            if (pipeline.closedAt) throw new StaleCursor("pipeline-closed");
            if (pipeline.node !== entry.slotId) throw new StaleCursor("pipeline-node-moved");
            if (pipeline.entryId !== entry.entryId) throw new StaleCursor("pipeline-entry-replaced");
            if (pipeline.boardItem.status === "on_hold") throw new StaleCursor("item-on-hold");
          }
        } else if (key !== null) {
          const item = await tx.boardItem.findFirst({ where: { projectId, discardedAt: null, backlogItem: { key } }, orderBy: { proposedOn: "desc" }, include: { run: { include: { version: true } } } });
          if (item?.run) {
            const issue = developmentRunIssue(item.run);
            if (issue) return { ok: false, reason: issue };
            if (item.run.version.format !== null) throw new StaleCursor("item-needs-entry");
          }
        }
        const authorized = await requireModelToolIn(tx, projectId, closedTerminal);
        const binding = { pipelineNode: legacy?.node ?? null, pipelineRunId: workRun ? null : entry?.runId ?? null, pipelineEntryId: workRun ? null : entry?.entryId ?? null, workRunId: workRun?.id ?? null, workEntryId: workRun ? entry?.entryId ?? null : null };
        const where = { projectId, agent: input.agent, key, ...binding };
        let open = await tx.agentRun.findFirst({ where: { ...where, closedAt: null }, orderBy: { openedAt: "desc" } });
        const claimedRun = claim ? await tx.agentRun.findFirst({ where: { ...where, id: claim.runId } }) : open;
        let selectedId = claimedRun?.id;
        if (selectedId) {
          await tx.$queryRaw`SELECT "id" FROM "AgentRun" WHERE "id" = ${selectedId} FOR UPDATE`;
          if (!closedTerminal) open = await tx.agentRun.findFirst({ where: { ...where, id: selectedId, closedAt: null } });
        }
        if (input.agent === "qa-verifier" && input.outcome === undefined && input.agentRunId !== undefined && open?.id !== input.agentRunId) {
          throw new StaleCursor("agent-run-differs");
        }
        if (entry && claim && !closedTerminal && (!open || open.id !== claim.runId || open.stepId !== claim.stepId || open.revision !== claim.revision)) throw new StaleCursor("claim-not-open-run");
        let pin: TemplatePin | null = null;
        let templateRelease: TemplateMetadata | undefined;
        if (versioned) {
          const existing = claimedRun ?? open;
          if (input.agentRunId && existing?.id !== input.agentRunId) throw new StaleCursor("agent-run-differs");
          if (existing) pin = templatePinFrom(existing);
          else pin = await selectTemplateReleaseForRunIn(tx, { projectId,
            ...(workRun ? { parentWorkRunId: workRun.id } : entry ? { parentRunId: entry.runId } : {}),
            context: { client: input.client, installation: input.installation, requireInstallation: true } });
          if (!pin) throw new StaleCursor("template-pin-missing");
          templateRelease = await assertTemplateInstallationIn(tx, projectId, pin, { client: input.client, installation: input.installation, requireInstallation: true });
          if (input.agent === "doc-auditor" && input.entry && !workRun && !input.outcome) {
            const closed = await tx.agentRun.findFirst({ where: { ...where, closedAt: { not: null } }, select: { id: true } });
            if (closed) return { ok: false, reason: "This audit already ended. Return to the main loop and refresh pipeline_next for this item." };
          }
        }
        let outcomeRollback = false;
        const reads = readsForTransaction ? readsForTransaction(tx) : base;
        const deps: NextDeps = {
          ...base,
          ...reads,
          withCursor: undefined,
          access: async () => access,
          roster: async () => roster,
          template: pin ? async (_project, requestedPath) => {
            const path = requestedPath.replace("work-assigner.md", "pm.md").replace("work-discoverer.md", "feature-scout.md");
            const row = await tx.templateReleaseEntry.findUnique({ where: { releaseId_lang_path: { releaseId: pin.templateReleaseId, lang: pin.templateLanguage, path } }, select: { body: true } });
            if (!row) return null;
            return requestedPath.includes("work-assigner") ? row.body.replace(/\bpm\b/g, "work-assigner")
              : requestedPath.includes("work-discoverer") ? row.body.replaceAll("feature-scout", "work-discoverer") : row.body;
          } : reads.template,
          openRun: async () => closedTerminal ? null : open,
          usageCap: async () => usageLimitFailure(await readAccountUsageIn(tx, owner.ownerUserId)),
          createRun: async (_scope, agent, itemKey, stepId) => {
            if (open) return { ok: true, item: open };
            const at = await readDatabaseClockIn(tx);
            const usage = await readAccountUsageIn(tx, owner.ownerUserId, at);
            const cap = usageLimitFailure(usage);
            if (cap) return cap;
            await tx.user.update({ where: { id: owner.ownerUserId }, data: {
              usageWindowStartedAt: usage.startedAt ?? at, usageRunCount: usage.used + 1,
            }, select: { id: true } });
            const item = await tx.agentRun.create({ data: { projectId, tokenId, agent, key: itemKey, stepId, openedAt: at, ...binding, ...pin } });
            selectedId = item.id;
            return { ok: true, item };
          },
          boardStatus: async (_project, itemKey) => (await tx.boardItem.findFirst({ where: { projectId, discardedAt: null, backlogItem: { key: itemKey } }, orderBy: { proposedOn: "desc" }, select: { status: true } }))?.status ?? null,
          openCount: async () => (await tx.boardItem.findMany({ where: { projectId, discardedAt: null }, distinct: ["backlogItemId"], orderBy: { proposedOn: "desc" }, select: { status: true } })).filter((r) => !["done", "on_hold"].includes(r.status)).length,
          verifyOk: async () => await tx.agentRunStep.findFirst({ where: { OR: [{ accepted: true }, { accepted: null }], stepId: "verify", outcome: "ok", run: entry ? { id: selectedId ?? "" } : where }, select: { id: true } }) !== null,
          runByReceipt: (_project, _agent, _key, runId) => tx.agentRun.findFirst({ where: { ...where, id: runId } }),
          closeRun: async (run) => {
            await tx.agentRun.updateMany({ where: { id: run.id, revision: run.revision, stepId: run.stepId, closedAt: null }, data: { closedAt: new Date() } });
          },
          commitOutcome: async (commit) => {
            try {
              const committed = await commitRunOutcome(tx, commit);
              if (entry && committed.kind !== "accepted") outcomeRollback = true;
              return committed;
            } catch (error) {
              outcomeRollback = true;
              throw error;
            }
          },
        };
        const result = await work(deps);
        if (outcomeRollback) throw new CursorRollback(result.ok ? stale() : result);
        const response = result.ok && (entry || versioned) ? { ok: true as const, item: { ...result.item,
          ...(input.entry ? { entry: input.entry } : {}), ...(input.execution ? { execution: input.execution } : {}),
          ...(templateRelease ? { templateRelease, templateProtocol: "template-release-v1" as const } : {}), agentRunId: selectedId } } : result;
        if (response.ok) await recordModelResultIn(tx, authorized, response);
        return response;
      }, { timeout: CURSOR_TRANSACTION_TIMEOUT_MS });
    } catch (error) {
      if (error instanceof CursorRollback) return error.result;
      if (error instanceof StaleCursor) {
        console.warn("agent_next: stale", { check: error.check, projectId: scope.projectId, agent: input.agent, key, slot: input.entry?.slotId ?? input.execution?.kind ?? null, outcome: input.outcome ?? null });
        return error.correction ? { ok: false, reason: error.correction } : stale();
      }
      if (error instanceof TemplateExecutionRejection || error instanceof ModelExecutionRejection) return { ok: false, reason: error.message };
      throw error;
    }
  };
}

export async function commitRunOutcome(tx: Prisma.TransactionClient, { scope, agent, key, receipt, outcome, note, destination }: OutcomeCommit): Promise<CommitResult> {
  const closed = destination.kind === "closed";
  const retired = destination.kind === "retired";
  const expected = retired ? destination.run : receipt;
  const terminalAllowed = !closed || destination.allowTerminal;
  const claimed = await tx.agentRun.updateMany({
    where: {
      id: receipt.runId, projectId: scope.projectId, agent, key, revision: expected.revision, stepId: expected.stepId,
      closedAt: closed ? { not: null } : null,
      ...(terminalAllowed ? {} : { id: { in: [] } }),
      ...(closed ? { steps: { none: { stepId: receipt.stepId, outcome: { in: ["ok", "blocked", "failed"] }, OR: [{ accepted: true }, { accepted: null }] } } } : {}),
    },
    data: {
      ...(retired ? { closedAt: new Date() } : { revision: { increment: 1 } }),
      ...(destination.kind === "step" ? { stepId: destination.stepId } : {}),
      ...(destination.kind === "done" ? { closedAt: new Date() } : {}),
      ...(destination.kind === "stay" && destination.refused ? { refused: { increment: 1 } } : {}),
    },
  });
  await tx.agentRunStep.create({ data: { runId: receipt.runId, stepId: receipt.stepId, outcome, note,
    callerTokenId: scope.tokenId, receiptRevision: receipt.revision, accepted: !retired && claimed.count === 1 } });
  const run = await tx.agentRun.findUniqueOrThrow({ where: { id: receipt.runId }, select: { id: true, stepId: true, revision: true, closedAt: true, refused: true } });
  if (!claimed.count || retired) return { kind: run.closedAt ? "closed" : "stale" };
  return { kind: "accepted", run, refused: run.refused };
}
