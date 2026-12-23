import { readModelReplayIn, recordModelResultIn, requireModelToolIn } from "./model-execution";
import { pinModels, projectModels } from "./model-routing";
import { selectTemplateReleaseForRunIn, TemplateInstallationRequired, type TemplateRunContext } from "./template-selection";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { allowsSessionApprovals, capError, historyCutoff } from "@harness/app-core/plans/entitlement.mjs";
import { nextItemKey, SCOUT_ITEMS_PER_RUN, toItemType } from "@harness/app-core/pipeline/backlog.mjs";
import { readProjectAccessIn, readProjectPlanIn } from "@/server/projects/api";
import { advance, sequence, itemGraph, routePipeline, cursorForStatus, gateId, SLOT_FORMAT, AUTO_SCOUT_DISABLED_REASON } from "@harness/app-core/pipeline/pipeline.mjs";
import { selectionContextIn } from "./work-run";
import { selectionReason } from "@harness/app-core/pipeline/work-selection.mjs";
import type { SelectionDecision } from "@harness/app-core/pipeline/work-selection.mjs";
import { hasActiveLegacyScoutSlot } from "./automatic-scout";
import { isOpen } from "@harness/app-core/pipeline/transitions.mjs";
import { Prisma, type PrismaClient, type BoardItem, type BacklogItem, type AcceptanceFailure } from "@/generated/prisma/client";
import type { ServerResult } from "@/server/result";
import { findPlanVerifierPass, legacyEvidenceIds, ensureRunIn, ensureDefaultPipeline, ensureRunnableVersion, PIPELINE_CANNOT_RUN_ITEMS, PIPELINE_NOT_FOUND, readFacts, type Graph, type GateEntry } from "./run-service";
import { countPickable, decideAcceptanceFail, decideAcceptanceRetry, decideDiscard, decideGate, decidePlanSubmit, decidePropose, decideReportSubmit, decideTransition, decideValidation, isNoopTransition, MAIN_LOOP } from "./board-rules";
import { afterCursor, eventWhere, mergeHistoryPage, type HistoryCursor, type HistoryRecord, type HistoryView } from "./history-page";
import { historyItemsQuery, type HistoryItemRecord, type HistoryItemsOptions } from "./history-items";
import { parseQaReport } from "./qa-report";
import { implementationReport } from "./qa-query";
import { readPlanHandoffIn, type PlanHandoff } from "./plan-handoff-query";
import { IMPL_VERIFIER, IMPL_VERIFY_PENDING, implVerifierReportPath } from "./impl-verify-query";
import { ensureExecutionVersion, loadPipelinesViewIn } from "./run-service";
import { pipelineInputReason } from "./input-validation";
import { executionKey, readExecutionGraph, type StartPipelineInput } from "./run-request";

import { PipelineRejection, rethrowPipelineConflict } from "./lock-pipeline";
import { assertSharedRecipeRunIn } from "./shared-recipe-policy";
import { assertDevelopmentRun } from "./run-rules";

export type { ServerResult } from "@/server/result";
const fail = (reason: string): ServerResult<never> => ({ ok: false, reason });
type Db = PrismaClient | Prisma.TransactionClient;
const BOARD_TRANSACTION_TIMEOUT_MS = 15_000;
const STALE_PLAN_HANDOFF = "Plan handoff is stale.";
class BoardRejection extends Error {}
function reportFailure<Args extends unknown[], Result>(action: (...args: Args) => Promise<Result>) {
  return async (...args: Args): Promise<Result | ServerResult<never>> => {
    try { return await action(...args); }
    catch (error) {
      if (error instanceof TemplateInstallationRequired) throw error;
      if (error instanceof BoardRejection || error instanceof PipelineRejection) return fail(error.message);
      throw error;
    }
  };
}

export type Channel = "web" | "session";
export type Caller =
  | { actor: "human"; actorRef: string; channel: Channel; expectedUpdatedAt: Date }
  | { actor: "agent"; actorRef: string }
  | { actor: "pipeline"; actorRef: string };

export type Proposer = { actor: "agent"; actorRef: string } | { actor: "human"; actorRef: string; channel: Channel };

export const PIPELINE_CHANGE_UNAVAILABLE = "The pipeline can change only while the item is proposed and nothing has run on it yet.";


export function createBoardQueries(prisma: PrismaClient, context: TemplateRunContext = {}) {
async function inProjectTransaction<Result>(projectId: string, work: (tx: Prisma.TransactionClient) => Promise<Result>, {
  isolationLevel, guardedPlanHandoff,
}: { isolationLevel?: "Serializable"; guardedPlanHandoff?: PlanHandoff } = {}) {
  return prisma.$transaction(async (tx) => {
    const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { ownerUserId: true } });
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${project.ownerUserId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId} FOR UPDATE`;
    const access = await readProjectAccessIn(tx, projectId);
    if (!access.available) throw new BoardRejection(access.reason);
    const replay = await readModelReplayIn(tx, projectId);
    if (replay && guardedPlanHandoff) throw new BoardRejection(STALE_PLAN_HANDOFF);
    if (replay) return replay.result as Result;
    const authorized = await requireModelToolIn(tx, projectId);
    if (authorized && guardedPlanHandoff && (authorized.attempt.actor !== guardedPlanHandoff.agent
      || authorized.attempt.runId !== guardedPlanHandoff.entry.runId || authorized.attempt.entryId !== guardedPlanHandoff.entry.entryId)) {
      throw new BoardRejection(STALE_PLAN_HANDOFF);
    }
    const result = await work(tx);
    if (isRejection(result)) throw new BoardRejection(result.reason);
    await recordModelResultIn(tx, authorized, result);
    return result;
  }, { timeout: BOARD_TRANSACTION_TIMEOUT_MS, isolationLevel }).catch(rethrowPipelineConflict);
}
async function addBacklog(projectId: string, input: {
  title: string; area: string; source: string; type: string | null;
  addedByRunId: string | null;
}): Promise<ServerResult<{ key: string }>> {
  if (!input.title.trim()) return fail("Title is required.");
  return inProjectTransaction(projectId, async (tx) => {
    let addedBy = "owner";
    if (input.addedByRunId !== null) {
      const run = await tx.agentRun.findFirst({ where: {
        id: input.addedByRunId, projectId, agent: { in: ["feature-scout", "work-discoverer"] }, closedAt: null,
      }, select: { id: true, agent: true, pipelineRunId: true, pipelineEntryId: true, workRunId: true, workEntryId: true, workRun: true, project: { select: { autoScoutEnabled: true } } } });
      if (!run) return fail("backlog_add needs an open feature-scout run");
      addedBy = run.agent;
      if (run.workRun && (run.workRun.closedAt || run.workEntryId !== run.workRun.entryId)) return fail("This Discover work run is no longer current.");
      if (run.agent === "feature-scout" && run.pipelineRunId === null && run.pipelineEntryId === null && run.workRunId === null && run.workEntryId === null && !run.project.autoScoutEnabled
        && !await hasActiveLegacyScoutSlot(tx, projectId)) return fail(AUTO_SCOUT_DISABLED_REASON);
    }
    const plan = await readProjectPlanIn(tx, projectId);
    const live = await tx.backlogItem.count({ where: { projectId, removedAt: null } });
    const capMsg = capError(plan, "backlog", live);
    if (capMsg) return fail(capMsg);
    if (input.addedByRunId !== null) {
      const written = await tx.backlogItem.count({ where: { projectId, addedByRunId: input.addedByRunId } });
      if (written >= SCOUT_ITEMS_PER_RUN) return fail("this run already added 3 items");
    }
    const keys = await tx.backlogItem.findMany({ where: { projectId }, select: { key: true } });
    const key = nextItemKey(keys.map((row) => row.key));
    const type = toItemType(input.type);
    await tx.backlogItem.create({ data: {
      title: input.title.trim(), area: input.area, source: input.source, projectId, key, type,
      typeSetBy: type === null ? null : addedBy, addedBy, addedByRunId: input.addedByRunId,
    } });
    return { ok: true, item: { key } };
  });
}

async function updateBacklog(projectId: string, key: string, input: {
  title: string; area: string; source: string; type: string | null; typeBefore: string | null;
}): Promise<ServerResult<null>> {
  if (typeof key !== "string" || !key.trim()) return fail("Invalid backlog key.");
  if (!input.title.trim()) return fail("Title is required.");
  const type = toItemType(input.type);
  const typeBefore = toItemType(input.typeBefore);
  const changed = type !== typeBefore;
  const updated = await prisma.backlogItem.updateMany({
    where: { projectId, key, ...(changed ? { type: typeBefore } : {}) },
    data: { title: input.title.trim(), area: input.area, source: input.source,
      ...(changed ? { type, typeSetBy: type === null ? null : "owner" } : {}) },
  });
  if (updated.count === 0) {
    const exists = await prisma.backlogItem.findUnique({ where: { projectId_key: { projectId, key } }, select: { id: true } });
    return fail(exists ? "The item changed. Refresh and try again." : `${key} doesn't exist.`);
  }
  return { ok: true, item: null };
}

async function removeBacklog(projectId: string, key: string): Promise<ServerResult<null>> {
  if (typeof key !== "string" || !key.trim()) return fail("Invalid backlog key.");
  try {
    return await inProjectTransaction(projectId, async (tx) => {
      const open = await latestBoard(projectId, true, tx);
      if (open.some((row) => row.backlogItem.key === key)) {
        return fail(`${key} is open on the board. Finish or discard it before removing.`);
      }
      const removed = await tx.backlogItem.updateMany({ where: { projectId, key, removedAt: null },
        data: { removedAt: new Date(), removedReason: "owner" } });
      if (removed.count === 0) return fail(`${key} doesn't exist.`);
      return { ok: true, item: null };
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return fail("The item changed. Refresh and try again.");
    }
    throw error;
  }
}

async function changePipeline(projectId: string, input: { key: string; pipelineId: string; userId: string; expectedUpdatedAt: Date }): Promise<ServerResult<null>> {
  return inProjectTransaction(projectId, async (tx) => {
    const owner = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { ownerUserId: true } });
    if (owner.ownerUserId !== input.userId) throw new BoardRejection("pipeline change access denied");
    const row = await latestRow(tx, projectId, input.key);
    if (!row) return fail(`no such board item: ${input.key}`);
    if (row.updatedAt.getTime() !== input.expectedUpdatedAt.getTime()) throw new BoardRejection("stale");
    if (row.status !== "proposed") throw new BoardRejection(PIPELINE_CHANGE_UNAVAILABLE);
    const run = await tx.pipelineRun.findUnique({ where: { id: row.currentRunId ?? "" }, include: { version: true } });
    if (!run) throw new BoardRejection(PIPELINE_CHANGE_UNAVAILABLE);
    if (run.closedAt || run.version.format !== SLOT_FORMAT) throw new BoardRejection(PIPELINE_CHANGE_UNAVAILABLE);
    if (await tx.agentRun.findFirst({ where: { pipelineRunId: run.id }, select: { id: true } })
      || await tx.modelAttempt.findFirst({ where: { projectId, runId: run.id }, select: { id: true } })) throw new BoardRejection(PIPELINE_CHANGE_UNAVAILABLE);
    const unrunnable = await runnableReason(tx, projectId, input.pipelineId);
    if (unrunnable !== null) throw new BoardRejection(unrunnable);
    const version = await ensureRunnableVersion(tx, projectId, input.pipelineId);
    if (version.id === run.version.id) return { ok: true as const, item: null };
    const claimed = await tx.boardItem.updateMany({
      where: { id: row.id, updatedAt: input.expectedUpdatedAt, status: row.status, discardedAt: null },
      data: { updatedAt: nextTimestamp(row.updatedAt) },
    });
    if (claimed.count !== 1) throw new BoardRejection("stale");
    const graph: Graph = itemGraph(version);
    await tx.pipelineRun.update({ where: { id: run.id }, data: {
      ...await pinModels(tx, projectId, version, run.modelSnapshot), versionId: version.id, node: sequence(graph)[0], entryId: version.format === SLOT_FORMAT ? randomUUID() : null, enteredAt: new Date(), closedAt: null,
    } });
    await tx.transitionEvent.create({ data: {
      boardItemId: row.id, from: row.status, to: row.status, actor: "human", actorId: input.userId, channel: "web",
      note: `pipeline-changed:${run.version.id}:${version.id}`,
    } });
    await advanceRun(tx, projectId, input.key);
    return { ok: true as const, item: null };
  });
}

async function latestBoard(projectId: string, openOnly = false, db: Db = prisma) {
  const rows = await latestBoardRows(projectId, db);
  return (openOnly ? rows.filter(row => isOpen(row.status)) : rows).map(({ run, ...row }) => {
    void run;
    return row;
  });
}

async function latestBoardRows(projectId: string, db: Db) {
  const rows = await db.boardItem.findMany({
    omit: { currentRunId: true },
    where: { projectId, discardedAt: null },
    orderBy: { proposedOn: "desc" },
    distinct: ["backlogItemId"],
    include: { backlogItem: { select: { key: true, title: true, area: true, type: true } }, run: { select: { closedAt: true } } },
  });
  return rows;
}

async function walkingKeys(projectId: string): Promise<string[]> {
  const runs = await prisma.pipelineRun.findMany({
    where: { closedAt: null, boardItem: { projectId, discardedAt: null } },
    select: { boardItem: { select: { status: true, backlogItem: { select: { key: true } } } } },
  });
  return runs.filter((r) => r.boardItem.status !== "on_hold").map((r) => r.boardItem.backlogItem.key);
}

async function latestBoardWithEvents(projectId: string) {
  return prisma.boardItem.findMany({
    where: { projectId, discardedAt: null },
    orderBy: { proposedOn: "desc" },
    distinct: ["backlogItemId"],
    include: {
      backlogItem: { select: { key: true, title: true, area: true, type: true } },
      events: { where: { note: null }, orderBy: { at: "desc" }, take: 8, select: { from: true, to: true, at: true, actor: true } },
      run: { select: { id: true, entryId: true, node: true, closedAt: true, version: { select: { format: true } } } },
    },
  });
}

async function latestRow(db: Db, projectId: string, key: string) {
  if (db !== prisma) await db.$queryRaw`SELECT p."id" FROM "PipelineRun" p JOIN "BoardItem" b ON b."currentRunId" = p."id" JOIN "BacklogItem" k ON k."id" = b."backlogItemId" WHERE b."projectId" = ${projectId} AND k."key" = ${key} AND b."discardedAt" IS NULL ORDER BY b."proposedOn" DESC LIMIT 1 FOR UPDATE OF p`;
  return db.boardItem.findFirst({
    where: { projectId, discardedAt: null, backlogItem: { key } },
    orderBy: { proposedOn: "desc" },
    include: { backlogItem: true, _count: { select: { reports: true } } },
  });
}

function latestRowFor(projectId: string, key: string) {
  return latestRow(prisma, projectId, key);
}

async function availableBacklogCount(projectId: string): Promise<number> {
  const [items, board] = await Promise.all([
    prisma.backlogItem.findMany({ where: { projectId, removedAt: null }, select: { id: true } }),
    latestBoard(projectId),
  ]);
  return countPickable(items.map((i) => i.id), board);
}

async function backlogWithStatus(projectId: string, includeRemoved: boolean) {
  const [items, board] = await Promise.all([
    prisma.backlogItem.findMany({ where: { projectId, ...(includeRemoved ? {} : { removedAt: null }) }, orderBy: { createdAt: "asc" } }),
    latestBoard(projectId),
  ]);
  const status = new Map(board.map((b) => [b.backlogItemId, b.status]));
  return items.map((i) => ({ ...i, status: status.get(i.id) ?? null }));
}

async function getWithHistory(projectId: string, key: string, since?: Date | null) {
  const at = since ? { gte: since } : undefined;
  return prisma.boardItem.findFirst({
    omit: { currentRunId: true },
    where: { projectId, discardedAt: null, backlogItem: { key } },
    orderBy: { proposedOn: "desc" },
    include: {
      backlogItem: true,
      events: { where: at && { at }, orderBy: { at: "asc" } },
      reports: { where: at && { at }, orderBy: { at: "asc" } },
      acceptanceFailures: { where: { clearedAt: null }, orderBy: { at: "desc" }, take: 1 },
    },
  });
}

  async function hasHistoryBefore(projectId: string, boardItemId: string, since: Date | null): Promise<boolean> {
    if (since === null) return false;
    const row = await prisma.boardItem.findFirst({
      where: { id: boardItemId, projectId, discardedAt: null, OR: [
        { events: { some: { at: { lt: since } } } }, { reports: { some: { at: { lt: since } } } },
      ] }, select: { id: true },
    });
    return row !== null;
  }

async function projectHistory(projectId: string, options: {
  view: HistoryView; since: Date | null; before: HistoryCursor | null; limit?: number; key?: string;
}): Promise<{ rows: HistoryRecord[]; next: HistoryCursor | null }> {
  const { view, since, before, limit = 50 } = options;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("History limit must be a positive safe integer.");
  const window = since === null ? {} : { at: { gte: since } };
  const boardItem = { projectId, ...(options.key === undefined ? {} : { backlogItem: { key: options.key } }) };
  const [events, reports] = await Promise.all([
    prisma.transitionEvent.findMany({
      where: { boardItem, AND: [eventWhere(view), window, afterCursor("event", before)] },
      orderBy: [{ at: "desc" }, { id: "desc" }], take: limit + 1,
      select: { id: true, at: true, boardItemId: true, actor: true, channel: true, from: true, to: true, note: true,
        boardItem: { select: { backlogItem: { select: { key: true } } } } },
    }),
    prisma.report.findMany({
      where: { boardItem, AND: [window, afterCursor("report", before)] },
      orderBy: [{ at: "desc" }, { id: "desc" }], take: limit + 1,
      select: { id: true, at: true, boardItemId: true, actor: true, path: true, commit: true, isAcceptance: true,
        boardItem: { select: { acceptedAt: true, backlogItem: { select: { key: true } } } } },
    }),
  ]);
  return mergeHistoryPage(
    events.map(({ boardItem, ...event }) => ({ ...event, source: "event", key: boardItem.backlogItem.key })),
    reports.map(({ boardItem, ...report }) => ({ ...report, source: "report", key: boardItem.backlogItem.key, acceptedAt: boardItem.acceptedAt })),
    limit,
  );
}

async function projectHistoryItems(projectId: string, options: HistoryItemsOptions) {
  const limit = options.limit ?? 50;
  const records = await prisma.$queryRaw<HistoryItemRecord[]>(historyItemsQuery(projectId, options));
  const rows = records.slice(0, limit);
  const last = rows.at(-1);
  return { rows, next: records.length > limit && last ? { at: last.at, id: last.id } : null };
}

async function hasProjectHistoryBefore(projectId: string, view: HistoryView, since: Date | null): Promise<boolean> {
  if (since === null) return false;
  const [event, report] = await Promise.all([
    prisma.transitionEvent.findFirst({
      where: { boardItem: { projectId }, at: { lt: since }, AND: [eventWhere(view)] }, select: { id: true },
    }),
    prisma.report.findFirst({ where: { boardItem: { projectId }, at: { lt: since } }, select: { id: true } }),
  ]);
  return event !== null || report !== null;
}

async function currentRoundIds(projectId: string, keys: readonly string[]): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  const rows = await prisma.boardItem.findMany({
    where: { projectId, discardedAt: null, backlogItem: { key: { in: [...new Set(keys)] } } },
    orderBy: { proposedOn: "desc" },
    select: { id: true, backlogItem: { select: { key: true } } },
  });
  const current = new Map<string, string>();
  for (const row of rows) if (!current.has(row.backlogItem.key)) current.set(row.backlogItem.key, row.id);
  return current;
}

async function propose(projectId: string, input: { key: string; agent: string; reason: string; pipelineId?: string; assignmentRunId?: string; selectionDecision?: SelectionDecision }, by: Proposer) {
  try {
    return await inProjectTransaction(projectId, tx => proposeIn(tx, projectId, input, by), { isolationLevel: "Serializable" });
  } catch (error) {
    if (by.actor === "agent" && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return fail("The board changed during assignment. Read assignment_context again before assigning work.");
    }
    throw error;
  }
}

async function proposeIn(tx: Prisma.TransactionClient, projectId: string, input: { key: string; agent: string; reason: string; pipelineId?: string; assignmentRunId?: string; selectionDecision?: SelectionDecision }, by: Proposer, options: { direct?: boolean } = {}) {
    let assignment: { id: string; versionId: string; modelSnapshot: Prisma.JsonValue; modelOwnerClient: string | null; modelOwnerModel: string | null } | null = null;
    const backlog = await tx.backlogItem.findUnique({ where: { projectId_key: { projectId, key: input.key } } });
    const roster = (await tx.workspace.findMany({ where: { projectId }, select: { agent: true } })).map((w) => w.agent);
    const latest = await latestBoardRows(projectId, tx);
    const open = latest.filter((r) => isOpen(r.status));
    const mine = backlog ? latest.find((r) => r.backlogItemId === backlog.id) : undefined;
    const d = decidePropose({
      backlogExists: !!backlog && backlog.removedAt === null,
      hasOpenRow: mine !== undefined && (isOpen(mine.status) || (options.direct === true && mine.run !== null && mine.run.closedAt === null)),
      onHold: mine?.status === "on_hold",
      openCount: open.length, roster, agent: input.agent, reason: input.reason,
    });
    if (!d.ok || !backlog) return fail(d.ok ? "no such backlog item" : d.reason);
    if (by.actor === "agent") {
      if (!input.assignmentRunId || !input.selectionDecision) return fail("Assign work requires assignmentRunId and a structured selectionDecision. Read assignment_context first.");
      const agentRun = await tx.agentRun.findFirst({ where: { id: input.assignmentRunId, projectId, agent: "work-assigner", tokenId: by.actorRef.replace(/^token:/, ""), closedAt: null }, include: { workRun: true } });
      if (!agentRun?.workRun || agentRun.workRun.closedAt || agentRun.workRun.assignedBoardItemId || agentRun.workEntryId !== agentRun.workRun.entryId) return fail("This assignment run is no longer current.");
      const context = await selectionContextIn(tx, projectId, input.assignmentRunId);
      const rejection = selectionReason(input.selectionDecision, context, input.key, input.agent);
      if (rejection) return fail(rejection);
      assignment = agentRun.workRun;
    }
    await ensureDefaultPipeline(tx, projectId);
    const assignedVersion = assignment ? await tx.pipelineVersion.findUniqueOrThrow({ where: { id: assignment.versionId } }) : null;
    const rule = assignment && backlog.type ? await tx.pipelineRule.findUnique({ where: { projectId_type: { projectId, type: backlog.type } } }) : null;
    const pipelineId = by.actor === "human" && input.pipelineId !== undefined ? input.pipelineId
      : rule?.pipelineId ?? (assignedVersion && itemGraph(assignedVersion).nodes.length ? assignedVersion.pipelineId : null) ?? await routedPipelineId(tx, projectId, backlog.type);
    const executionVersion = assignment ? assignedVersion?.pipelineId === pipelineId ? assignedVersion : await ensureExecutionVersion(tx, projectId, pipelineId) : null;
    if (!options.direct && !assignment) {
      const reason = await runnableReason(tx, projectId, pipelineId);
      if (reason) return fail(reason);
    }
    const graph = executionVersion ? itemGraph(executionVersion) : itemGraph(await readExecutionGraph(tx, projectId, pipelineId, "max"));
    if (!graph.nodes.length) return fail("Assign work needs subsequent task steps or a Run rule pointing to a task pipeline.");
    const unrunnable = pipelineInputReason(graph, { status: "proposed", active: false, hasPlan: false, hasValidation: false, hasImplementation: false });
    if (unrunnable !== null) return fail(unrunnable);
    const item = await tx.boardItem.create({
      data: { projectId, backlogItemId: backlog.id, agent: input.agent, status: "proposed", reason: input.reason,
        ...(input.selectionDecision ? { selectionDecision: JSON.parse(JSON.stringify(input.selectionDecision)) as Prisma.InputJsonValue } : {}),
        events: { create: { from: null, to: "proposed", actor: by.actor, actorId: by.actorRef, channel: by.actor === "human" ? by.channel : null } } },
    });
    if (assignment && executionVersion) {
      const selection = await selectTemplateReleaseForRunIn(tx, { projectId, parentWorkRunId: assignment.id, context });
      const run = await tx.pipelineRun.create({ data: { ...selection, ...await pinModels(tx, projectId, executionVersion, assignment.modelSnapshot), modelWorkRunId: assignment.id, modelOwnerClient: assignment.modelOwnerClient, modelOwnerModel: assignment.modelOwnerModel, ...(selection ? { sourceWorkRunId: assignment.id } : {}), boardItemId: item.id, versionId: executionVersion.id, node: sequence(graph)[0], entryId: randomUUID() } });
      await tx.boardItem.update({ where: { id: item.id }, data: { currentRunId: run.id } });
      await tx.pipelineWorkRun.update({ where: { id: assignment.id }, data: { assignedBoardItemId: item.id } });
    } else await ensureRunIn(tx, projectId, item.id, "proposed", true, pipelineId, context);
    await advanceRun(tx, projectId, input.key);
    return { ok: true as const, item: await tx.boardItem.findUniqueOrThrow({ where: { id: item.id } }) };
}

async function routedPipelineId(tx: Prisma.TransactionClient, projectId: string, type: string | null): Promise<string> {
  const defaultId = await ensureDefaultPipeline(tx, projectId);
  const rules = await tx.pipelineRule.findMany({ where: { projectId }, select: { type: true, pipelineId: true } });
  return routePipeline(type, Object.fromEntries(rules.map((r) => [r.type, r.pipelineId])), defaultId);
}

async function startPipeline(projectId: string, userId: string, input: StartPipelineInput): Promise<ServerResult<{ key: string; runId: string }>> {
  return inProjectTransaction(projectId, async tx => {
    const owner = await tx.project.findFirst({ where: { id: projectId, ownerUserId: userId }, select: { id: true } });
    if (!owner) throw new BoardRejection("Project not found.");
    const graph = await readExecutionGraph(tx, projectId, input.pipelineId, await readProjectPlanIn(tx, projectId));
    if (executionKey(graph, (await projectModels(tx, projectId)).defaults) !== input.graphKey) throw new BoardRejection("The pipeline changed. Reopen Run to review the latest steps.");
    if (input.targetKind === "backlog") {
      const backlog = await tx.backlogItem.findFirst({ where: { id: input.targetId, projectId, removedAt: null }, select: { key: true } });
      if (!backlog) throw new BoardRejection("This backlog item is no longer available.");
      const result = await proposeIn(tx, projectId, { key: backlog.key, pipelineId: input.pipelineId, agent: input.agent, reason: "Started from Pipeline" }, { actor: "human", actorRef: userId, channel: "web" }, { direct: true });
      if (!result.ok) throw new BoardRejection(result.reason);
      const item = await tx.boardItem.findUniqueOrThrow({ where: { id: result.item.id }, select: { currentRunId: true } });
      if (!item.currentRunId) throw new Error("Started work has no pipeline run.");
      await tx.pipelineRun.update({ where: { id: item.currentRunId }, data: { startedBy: userId } });
      return { ok: true, item: { key: backlog.key, runId: item.currentRunId } };
    }
    const target = await tx.boardItem.findFirst({ where: { id: input.targetId, projectId, discardedAt: null }, include: { backlogItem: true, run: true } });
    if (!target) throw new BoardRejection("This work is no longer available.");
    if (graph.recipePins && !await tx.workspace.findFirst({ where: { projectId, agent: target.agent }, select: { id: true } })) {
      throw new BoardRejection("Connect a workspace for this work in the current project.");
    }
    const latest = await latestRow(tx, projectId, target.backlogItem.key);
    if (latest?.id !== target.id || target.updatedAt.toISOString() !== input.expectedUpdatedAt) throw new BoardRejection("This work changed. Reopen Run to check its current state.");
    const report = await tx.report.findFirst({ where: { boardItemId: target.id, actor: target.agent,
      agentRun: { stepId: "report", closedAt: { not: null }, steps: { some: { stepId: "report", outcome: "ok", accepted: true } } } }, orderBy: { at: "desc" } });
    const reason = pipelineInputReason(graph, { status: target.status, active: !!target.run && !target.run.closedAt,
      hasPlan: !!target.planPath && !!target.planCommit, hasValidation: !!target.validation, hasImplementation: !!report });
    if (reason) throw new BoardRejection(reason);
    if (graph.nodes.includes("accept") && target.acceptedAt) throw new BoardRejection("This work is already accepted. Choose a pipeline without Accept to check it again.");
    const version = await ensureExecutionVersion(tx, projectId, input.pipelineId);
    const run = await tx.pipelineRun.create({ data: { ...await selectTemplateReleaseForRunIn(tx, { projectId, context }), ...await pinModels(tx, projectId, version), boardItemId: target.id, versionId: version.id, startedBy: userId,
      inputReportId: graph.nodes.includes("implement") ? null : report?.id, node: sequence(itemGraph(graph))[0], entryId: randomUUID() } });
    await claim(tx, target, { currentRunId: run.id, ...(graph.nodes.includes("verify") ? { validation: null } : {}) });
    await tx.transitionEvent.create({ data: { boardItemId: target.id, from: target.status, to: target.status, actor: "human", actorId: userId, channel: "web", note: `pipeline-started:${run.id}:${graph.name}` } });
    await advanceRun(tx, projectId, target.backlogItem.key);
    return { ok: true, item: { key: target.backlogItem.key, runId: run.id } };
  });
}

async function runnableReason(tx: Prisma.TransactionClient, projectId: string, pipelineId: string): Promise<string | null> {
  const view = await loadPipelinesViewIn(tx, projectId);
  const pipeline = view.pipelines.find(candidate => candidate.id === pipelineId);
  if (!pipeline) return PIPELINE_NOT_FOUND;
  if (!pipeline.runnable) return PIPELINE_CANNOT_RUN_ITEMS;
  const graph = await readExecutionGraph(tx, projectId, pipelineId, await readProjectPlanIn(tx, projectId));
  return graph.recipePins ? "A linked shared recipe must be started explicitly on work in Run." : null;
}

async function transitionIn(
  tx: Db, projectId: string, input: { key: string; to: string; result?: string }, caller: Caller, opts: { viaGate: boolean; gateEntry?: GateEntry } = { viaGate: false },
): Promise<ServerResult<BoardItem & { backlogItem?: BacklogItem }>> {
  const row = await latestRow(tx, projectId, input.key);
  if (!row) return fail(`no such board item: ${input.key}`);
  if (isNoopTransition(row.status, input.to, input.result)) return { ok: true as const, item: row };
  if (caller.actor === "pipeline" && input.to === "done") {
    const run = await ensureRunIn(tx, projectId, row.id, row.status, false, undefined, context);
    const walked = advance(run.version, run.node, await readFacts(tx, projectId, row, run));
    if (run.closedAt || caller.actorRef !== `pipeline:${run.version.id}` || input.result !== "Implementation span completed." || !walked.transitions.some((t: { to: string }) => t.to === "done")) return fail("implementation span is not complete");
  }
  const d = decideTransition(
    { status: row.status, planPath: row.planPath, reportCount: row._count.reports, results: row.results, validation: row.validation },
    caller.actor, input.to, input.result,
  );
  if (!d.ok) throw new BoardRejection(d.reason);
  if (d.value.kind === "gate" && !opts.viaGate) return fail(`gates open through board.gate, not a transition: ${row.status} → ${input.to}`);
  const expected = caller.actor === "human" ? caller.expectedUpdatedAt : row.updatedAt;
  const u = await tx.boardItem.updateMany({
    where: { id: row.id, updatedAt: expected, status: row.status, discardedAt: null },
    data: { updatedAt: nextTimestamp(row.updatedAt), status: d.value.status, results: d.value.results, validation: d.value.validation, acceptedAt: d.value.reopens ? null : undefined },
  });
  if (u.count === 0) throw new BoardRejection("stale");
  const transitionEvent = await tx.transitionEvent.create({ data: {
    boardItemId: row.id, from: row.status, to: d.value.status, actor: caller.actor, actorId: caller.actorRef,
    channel: caller.actor === "human" ? caller.channel : null,
  } });
  if (d.value.completes) await tx.backlogItem.update({ where: { id: row.backlogItemId }, data: { removedAt: new Date(), removedReason: "done" } });
  if (d.value.reopens) {
    await tx.backlogItem.update({ where: { id: row.backlogItemId }, data: { removedAt: null, removedReason: null } });
    await tx.acceptanceFailure.updateMany({ where: { boardItemId: row.id, clearedAt: null }, data: { clearedAt: transitionEvent.at } });
  }
  await closeRuns(tx, projectId, input.key, transitionEvent.at);
  if (caller.actor !== "pipeline") {
    if (["bounce", "hold", "resume", "reopen"].includes(d.value.kind)) await resetRun(tx, projectId, input.key, d.value.status);
    else await advanceRun(tx, projectId, input.key, opts.gateEntry);
  }
  return { ok: true as const, item: await tx.boardItem.findUniqueOrThrow({ where: { id: row.id } }) };
}

async function transition(
  projectId: string, input: { key: string; to: string; result?: string }, caller: Caller,
) {
  return inProjectTransaction(projectId, (tx) => transitionIn(tx, projectId, input, caller));
}

async function discard(projectId: string, input: { key: string; userId: string; expectedUpdatedAt: Date }) {
  return inProjectTransaction(projectId, async (tx) => {
    const row = await latestRow(tx, projectId, input.key);
    if (!row) return fail(`no such board item: ${input.key}`);
    const d = decideDiscard(row.status);
    if (!d.ok) throw new BoardRejection(d.reason);
    const u = await tx.boardItem.updateMany({
      where: { id: row.id, updatedAt: input.expectedUpdatedAt, status: row.status, discardedAt: null },
      data: { discardedAt: new Date(), updatedAt: nextTimestamp(row.updatedAt) },
    });
    if (u.count === 0) throw new BoardRejection("stale");
    await tx.transitionEvent.create({ data: { boardItemId: row.id, from: row.status, to: null, actor: "human", actorId: input.userId, channel: "web", note: "discard" } });
    await closeRuns(tx, projectId, input.key);
    await closeRun(tx, row.id);
    if (row.status === "proposed") await tx.backlogItem.update({ where: { id: row.backlogItemId }, data: { removedAt: new Date(), removedReason: "discarded" } });
    return { ok: true as const, item: null };
  });
}

async function gate(
  projectId: string, input: { key: string; gate: string; planCommit?: string; gateEntry?: GateEntry }, caller: Extract<Caller, { actor: "human" }>,
): Promise<ServerResult<BoardItem>> {
  return inProjectTransaction(projectId, async (tx) => {
    const row = await latestRow(tx, projectId, input.key);
    if (!row) return fail(`no such board item: ${input.key}`);
    const run = await ensureRunIn(tx, projectId, row.id, row.status, false, undefined, context);
    const access = await readProjectAccessIn(tx, projectId);
    const owner = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { ownerUserId: true } });
    if (!access.available || owner.ownerUserId !== caller.actorRef || (caller.channel === "session" && !allowsSessionApprovals(access.plan))) throw new BoardRejection("gate access denied");
    if (run.version.format !== null && (run.version.format !== SLOT_FORMAT || input.gateEntry?.runId !== run.id || input.gateEntry.entryId !== run.entryId)) throw new BoardRejection("stale gate entry; reread and approve again");
    const d = decideGate({
      gate: input.gate, cursor: run.closedAt ? null : run.node, status: row.status, validation: row.validation,
      planCommit: row.planCommit, claimedPlanCommit: input.planCommit, channel: caller.channel,
    });
    if (!d.ok) throw new BoardRejection(d.reason);
    if (d.value.boundary !== null) {
      const t = await transitionIn(tx, projectId, { key: input.key, to: d.value.boundary.to }, caller, { viaGate: true, gateEntry: input.gateEntry });
      if (!t.ok) throw new BoardRejection(t.reason);
    } else {
      const u = await tx.boardItem.updateMany({ where: { id: row.id, updatedAt: caller.expectedUpdatedAt, status: row.status, discardedAt: null }, data: { updatedAt: nextTimestamp(row.updatedAt) } });
      if (u.count === 0) throw new BoardRejection("stale");
      await tx.transitionEvent.create({ data: { boardItemId: row.id, from: row.status, to: row.status, actor: "human", actorId: caller.actorRef, channel: caller.channel, note: `gate:${input.gate}` } });
      await advanceRun(tx, projectId, input.key, input.gateEntry);
    }
    return { ok: true as const, item: await tx.boardItem.findUniqueOrThrow({ where: { id: row.id } }) };
  });
}

async function closeRuns(tx: Db, projectId: string, key: string, closedAt = new Date()) {
  const row = await tx.boardItem.findFirst({ where: { projectId, backlogItem: { key } }, orderBy: { proposedOn: "desc" }, select: { id: true, currentRunId: true } });
  const run = row ? await tx.pipelineRun.findUnique({ where: { id: row.currentRunId ?? "" }, select: { id: true, templateReleaseId: true } }) : null;
  if (run?.templateReleaseId) return tx.agentRun.updateMany({ where: { projectId, pipelineRunId: run.id, closedAt: null }, data: { closedAt } });
  return tx.agentRun.updateMany({ where: { projectId, OR: [{ key }, ...(run ? [{ pipelineRunId: run.id }] : [])], closedAt: null }, data: { closedAt } });
}

async function recordValidation(projectId: string, input: { key: string; text: string; verifierRunId?: string }, actorRef: string) {
  return inProjectTransaction(projectId, async (tx) => {
    const row = await latestRow(tx, projectId, input.key);
    if (!row) return fail(`no such board item: ${input.key}`);
    const pipeline = await ensureRunIn(tx, projectId, row.id, row.status, false, undefined, context);
    const verifierPassedAfterPlan = row.status === "in_review" && await findPlanVerifierPass(tx, projectId, input.key, row.id, pipeline,
      input.verifierRunId === undefined ? undefined : { verifierRunId: input.verifierRunId }) !== null;
    const d = decideValidation({ status: row.status, text: input.text, verifierPassedAfterPlan });
    if (!d.ok) throw new BoardRejection(d.reason);
    await claim(tx, row, { validation: input.text });
    const item = await tx.boardItem.findUniqueOrThrow({ where: { id: row.id } });
    await tx.transitionEvent.create({ data: { boardItemId: row.id, from: row.status, to: row.status, actor: "agent", actorId: actorRef, note: "validation" } });
    await advanceRun(tx, projectId, input.key);
    return { ok: true as const, item };
  });
}

async function submitPlan(projectId: string, input: {
  key: string; path: string; commit: string; type?: string; planHandoff?: PlanHandoff & { stamp: string };
}, actorRef: string) {
  return inProjectTransaction(projectId, async (tx) => {
    const row = await latestRow(tx, projectId, input.key);
    if (input.planHandoff) {
      const since = historyCutoff(await readProjectPlanIn(tx, projectId), new Date());
      const target = await readPlanHandoffIn(tx, projectId, input.key, input.planHandoff, since);
      if (!target || target.boardItemId !== row?.id || target.path !== input.path || target.stamp !== input.planHandoff.stamp) {
        throw new BoardRejection(STALE_PLAN_HANDOFF);
      }
    }
    if (!row) return fail(`no such board item: ${input.key}`);
    const d = decidePlanSubmit(row.status);
    if (!d.ok) throw new BoardRejection(d.reason);
    const type = toItemType(input.type);
    let typeKept: "owner" | undefined;
    if (type !== null) {
      const updated = await tx.backlogItem.updateMany({ where: { id: row.backlogItemId, AND: [
        { OR: [{ typeSetBy: null }, { typeSetBy: { not: "owner" } }] },
        { OR: [{ type: null }, { type: { not: type } }] },
      ] }, data: { type, typeSetBy: "dev" } });
      if (updated.count === 0) {
        const current = await tx.backlogItem.findUniqueOrThrow({ where: { id: row.backlogItemId } });
        if (current.typeSetBy === "owner" && current.type !== type) typeKept = "owner";
      }
    }
    await claim(tx, row, { planPath: input.path, planCommit: input.commit });
    const item = await tx.boardItem.findUniqueOrThrow({ where: { id: row.id } });
    await tx.transitionEvent.create({ data: { boardItemId: row.id, from: row.status, to: row.status, actor: "agent", actorId: actorRef, note: "plan" } });
    if (row.status === "planning") {
      const t = await transitionIn(tx, projectId, { key: input.key, to: "in_review" }, { actor: "agent", actorRef });
      if (!t.ok) throw new BoardRejection(t.reason);
      return { ok: true as const, item: { ...t.item, ...(typeKept ? { typeKept } : {}) } };
    }
    return { ok: true as const, item: { ...item, ...(typeKept ? { typeKept } : {}) } };
  }, { guardedPlanHandoff: input.planHandoff });
}

async function submitReport(projectId: string, input: { key: string; actor: string; path: string; commit: string; runId?: string; qa?: unknown }, actorRef: string) {
  return inProjectTransaction(projectId, async (tx) => {
    const row = await latestRow(tx, projectId, input.key);
    if (!row) return fail(`no such board item: ${input.key}`);
    const pipeline = await ensureRunIn(tx, projectId, row.id, row.status, false, undefined, context);
    const roster = (await tx.workspace.findMany({ where: { projectId }, select: { agent: true } })).map((w) => w.agent);
    const hasVerifyStep =
      row.status === "implementing" &&
      (await tx.agentRunStep.findFirst({
        where: { OR: [{ accepted: true }, { accepted: null }], stepId: "verify", run: { projectId, agent: input.actor, key: input.key },
          ...(pipeline.templateReleaseId ? { AND: [{ OR: [{ run: { pipelineRunId: pipeline.id, ...(pipeline.version.format === SLOT_FORMAT ? { pipelineEntryId: pipeline.entryId } : { pipelineNode: pipeline.node }) } },
            ...(pipeline.version.format === null ? [{ id: { in: legacyEvidenceIds(pipeline, "reportVerifyStepIds") } }] : [])] }] } : {}) },
        select: { id: true },
      })) !== null;
    const acceptanceFailed = row.status === "done" && input.actor === MAIN_LOOP
      && await tx.acceptanceFailure.findFirst({ where: { boardItemId: row.id, clearedAt: null }, select: { id: true } }) !== null;
    const d = decideReportSubmit({ status: row.status, actor: input.actor, roster, hasVerifyStep, acceptanceFailed });
    if (!d.ok) throw new BoardRejection(d.reason);
    if (d.value.accepts && !pipeline.version.nodes.includes("accept")) throw new BoardRejection("Acceptance requires an Accept step. Completing a pipeline does not accept the work.");
    if (d.value.accepts && !pipeline.closedAt && ["impl-verify", gateId("impl-verify")].includes(pipeline.node)) throw new BoardRejection(IMPL_VERIFY_PENDING);
    if (d.value.accepts && pipeline.version.nodes.includes("qa") && (pipeline.node !== "accept" || pipeline.closedAt)) throw new BoardRejection("QA has not completed; acceptance is only available at accept");
    if (d.value.accepts && pipeline.version.nodes.includes("impl-verify") && (pipeline.node !== "accept" || pipeline.closedAt)) throw new BoardRejection(IMPL_VERIFY_PENDING);
    if (input.actor !== "qa-verifier" && input.qa !== undefined) throw new BoardRejection("QA evidence belongs to qa-verifier");
    let qa: ReturnType<typeof parseQaReport> | undefined;
    if (input.actor === "qa-verifier") {
      try { qa = parseQaReport(input.qa); } catch (error) { throw new BoardRejection(error instanceof Error ? error.message : "Invalid QA report"); }
      if (!input.runId || input.path !== `docs/agents/qa-verifier/${input.key}.md`) throw new BoardRejection("QA report requires its bound AgentRun and report path");
      if (pipeline.version.format !== SLOT_FORMAT || pipeline.node !== "qa" || pipeline.closedAt || row.status !== "done") throw new BoardRejection("QA report requires the current qa entry");
      const target = await implementationReport(tx, row.id, row.agent, pipeline.id);
      if (!target || target.commit !== qa.targetCommit) throw new BoardRejection("QA target does not match the implementation report commit");
      const qaRun = await tx.agentRun.findFirst({ where: { id: input.runId, projectId, agent: "qa-verifier", key: input.key, pipelineRunId: pipeline.id, pipelineEntryId: pipeline.entryId, closedAt: null }, include: { steps: { where: { accepted: true } } } });
      if (!qaRun || !(qa.verdict === "pass" ? qaRun.stepId === "report" && qaRun.steps.some(step => step.stepId === "verify" && step.outcome === "ok") : qaRun.stepId === `${qa.verdict === "fail" ? "failed" : "blocked"}-report`)) throw new BoardRejection("QA verdict does not match the current run's verification outcome");
    }
    if (input.actor === IMPL_VERIFIER) {
      if (!input.runId || input.path !== implVerifierReportPath(input.key)) throw new BoardRejection("Implementation verification report requires its bound AgentRun and report path");
      if (!/^[0-9a-f]{7,40}$/.test(input.commit)) throw new BoardRejection("Implementation verification report requires a commit SHA");
      if (pipeline.version.format !== SLOT_FORMAT || pipeline.node !== "impl-verify" || pipeline.closedAt || row.status !== "done") throw new BoardRejection("Implementation verification report requires the current impl-verify entry");
      if (!await implementationReport(tx, row.id, row.agent, pipeline.id)) throw new BoardRejection("Implementation verification needs a completed implementation report");
      const verifierRun = await tx.agentRun.findFirst({ where: { id: input.runId, projectId, agent: IMPL_VERIFIER, key: input.key, pipelineRunId: pipeline.id, pipelineEntryId: pipeline.entryId, closedAt: null }, include: { steps: { where: { accepted: true } } } });
      if (!verifierRun || !(verifierRun.stepId === "report" ? verifierRun.steps.some(step => step.stepId === "verify" && step.outcome === "ok") : ["failed-report", "blocked-report"].includes(verifierRun.stepId))) throw new BoardRejection("Implementation verification report does not match the current run's outcome");
    }
    if (input.runId) {
      const agentRun = await tx.agentRun.findUnique({ where: { id: input.runId }, include: { pipelineRun: true } });
      if (!agentRun || agentRun.projectId !== projectId || agentRun.agent !== input.actor || agentRun.key !== input.key || agentRun.closedAt || (agentRun.pipelineRun && (agentRun.pipelineRun.boardItemId !== row.id || (pipeline.templateReleaseId && (agentRun.pipelineRunId !== pipeline.id || (pipeline.version.format === null && agentRun.pipelineNode !== pipeline.node))) || agentRun.pipelineRun.closedAt || agentRun.pipelineRun.entryId !== agentRun.pipelineEntryId))) throw new BoardRejection("stale report run");
    }
    if (qa && input.runId) {
      const reports = await tx.report.findMany({ where: { agentRunId: input.runId }, take: 2 });
      if (reports.length > 1) throw new BoardRejection("Multiple QA reports exist for this AgentRun");
      const existing = reports[0];
      if (existing) {
        if (existing.boardItemId !== row.id || existing.actor !== input.actor || existing.isAcceptance !== false
          || existing.path !== input.path || existing.commit !== input.commit || !isDeepStrictEqual(existing.qa, qa)) {
          throw new BoardRejection("Conflicting QA submission for this AgentRun");
        }
        return { ok: true as const, item: existing };
      }
    }
    await claim(tx, row, {});
    const report = await tx.report.create({ data: { boardItemId: row.id, actor: input.actor, path: input.path, commit: input.commit, agentRunId: input.runId, isAcceptance: d.value.accepts, ...(qa ? { qa } : {}) } });
    await tx.transitionEvent.create({ data: { boardItemId: row.id, from: row.status, to: row.status, actor: "agent", actorId: actorRef, note: "report" } });
    if (d.value.accepts) {
      const claimed = await tx.boardItem.findUniqueOrThrow({ where: { id: row.id } });
      await claim(tx, claimed, { acceptedAt: report.at });
    }
    const completion = await advanceRun(tx, projectId, input.key);
    if (report.isAcceptance && report.actor === MAIN_LOOP && !input.runId && report.agentRunId === null
      && row.currentRunId === pipeline.id && pipeline.closedAt === null
      && pipeline.node === "accept" && pipeline.version.nodes.at(-1) === "accept"
      && completion?.pipelineRunId === pipeline.id && completion.boardItemId === report.boardItemId
      && completion.entryId === pipeline.entryId && completion.enteredAt.getTime() === pipeline.enteredAt.getTime()
      && report.at <= completion.closedAt) {
      await recordAcceptanceLink(tx, report, pipeline.id, completion.closedAt);
    }
    return { ok: true as const, item: report };
  });
}

async function acceptanceState(tx: Prisma.TransactionClient, projectId: string, row: BoardItem) {
  const run = await ensureRunIn(tx, projectId, row.id, row.status, false, undefined, context);
  if (run.version.format !== null && (run.version.format !== SLOT_FORMAT || !run.entryId)) {
    throw new BoardRejection("Unsupported pipeline format or missing entry; update the compatible bundle.");
  }
  const failure = await tx.acceptanceFailure.findFirst({ where: { boardItemId: row.id, clearedAt: null }, select: { id: true } });
  return { status: row.status, cursor: run.closedAt ? null : run.node, accepted: row.acceptedAt !== null, failed: failure !== null };
}

async function failAcceptance(projectId: string,
  input: { key: string; checks: number[]; note: string; path?: string; commit?: string },
  actorRef: string,
): Promise<ServerResult<AcceptanceFailure>> {
  return inProjectTransaction(projectId, async tx => {
    const row = await latestRow(tx, projectId, input.key);
    if (!row) return fail(`no such board item: ${input.key}`);
    const decision = decideAcceptanceFail({ ...input, ...await acceptanceState(tx, projectId, row) });
    if (!decision.ok) throw new BoardRejection(decision.reason);
    await claim(tx, row, {});
    const item = await tx.acceptanceFailure.create({ data: {
      boardItemId: row.id, checks: input.checks, note: input.note, path: input.path, commit: input.commit, actorId: actorRef,
    } });
    await tx.transitionEvent.create({ data: {
      boardItemId: row.id, from: row.status, to: row.status, actor: "agent", actorId: actorRef, channel: null, note: "acceptance-failed",
    } });
    return { ok: true, item };
  });
}

async function retryAcceptance(projectId: string,
  input: { key: string; userId: string; expectedUpdatedAt: Date },
): Promise<ServerResult<null>> {
  return inProjectTransaction(projectId, async tx => {
    const owner = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { ownerUserId: true } });
    if (owner.ownerUserId !== input.userId) throw new BoardRejection("acceptance retry access denied");
    const row = await latestRow(tx, projectId, input.key);
    if (!row) return fail(`no such board item: ${input.key}`);
    const decision = decideAcceptanceRetry(await acceptanceState(tx, projectId, row));
    if (!decision.ok) throw new BoardRejection(decision.reason);
    const claimed = await tx.boardItem.updateMany({
      where: { id: row.id, updatedAt: input.expectedUpdatedAt, status: row.status, discardedAt: null },
      data: { updatedAt: nextTimestamp(row.updatedAt) },
    });
    if (claimed.count !== 1) throw new BoardRejection("stale");
    const event = await tx.transitionEvent.create({ data: {
      boardItemId: row.id, from: row.status, to: row.status, actor: "human", actorId: input.userId, channel: "web", note: "acceptance-retry",
    } });
    await tx.acceptanceFailure.updateMany({ where: { boardItemId: row.id, clearedAt: null }, data: { clearedAt: event.at } });
    return { ok: true, item: null };
  });
}

async function advanceRun(tx: Db, projectId: string, key: string, approval?: GateEntry) {
  const row = await latestRow(tx, projectId, key);
  if (!row) return;
  const run = await ensureRunIn(tx, projectId, row.id, row.status, false, undefined, context);
  if (run.closedAt || row.status === "on_hold") return;
  const graph: Graph = { nodes: run.version.nodes, gates: run.version.gates };
  const facts = await readFacts(tx, projectId, row, run);
  if (approval && approval.runId === run.id && approval.entryId === run.entryId) facts.approvedGates = [run.node];
  const a = advance(graph, run.node, facts);
  for (const bd of a.transitions) {
    const t = await transitionIn(tx, projectId, { key, to: bd.to, ...(bd.to === "done" ? { result: "Implementation span completed." } : {}) }, { actor: "pipeline", actorRef: `pipeline:${run.version.id}` });
    if (!t.ok) throw new BoardRejection(t.reason);
  }
  if (a.cursor === run.node && a.entered.length === 0) return;
  const enteredAt = new Date();
  const closedAt = a.cursor === null ? new Date() : undefined;
  const moved = await tx.pipelineRun.updateMany({
    where: { id: run.id, node: run.node, entryId: run.entryId, closedAt: null },
    data: { node: a.cursor ?? run.node, entryId: run.version.format === SLOT_FORMAT ? randomUUID() : null, enteredAt, closedAt },
  });
  if (!moved.count) throw new BoardRejection("stale pipeline entry");
  if (!closedAt) return;
  const finalStatus = a.transitions.at(-1)?.to ?? row.status;
  await tx.transitionEvent.create({ data: { boardItemId: row.id, from: finalStatus, to: finalStatus,
    actor: "pipeline", actorId: run.id, note: `pipeline-completed:${run.id}` } });
  return { pipelineRunId: run.id, boardItemId: row.id, entryId: run.entryId, enteredAt: run.enteredAt, closedAt };
}

async function resetRun(tx: Db, projectId: string, key: string, status: string) {
  const row = await latestRow(tx, projectId, key);
  if (!row) return;
  const run = await ensureRunIn(tx, projectId, row.id, row.status, false, undefined, context);
  const stored = await tx.pipelineRun.findUniqueOrThrow({ where: { id: run.id } });
  const selection = await selectTemplateReleaseForRunIn(tx, { projectId, ...(stored.templateReleaseId ? { parentRunId: run.id } : {}), context });
  const historicalRestart = selection !== null && !stored.templateReleaseId;
  if (historicalRestart && !stored.closedAt) throw new BoardRejection("An open execution is missing its cutover template selection.");
  const graph: Graph = { nodes: run.version.nodes, gates: run.version.gates };
  const node = cursorForStatus(graph, status);
  if (historicalRestart || (node !== null && !sequence(graph).includes(node))) {
    const requiredNode = node?.startsWith("before-") ? node.slice(7) : node ?? run.node;
    const previous = await tx.pipelineRun.findFirst({ where: { boardItemId: row.id, version: { nodes: { has: requiredNode } } }, orderBy: { createdAt: "desc" }, include: { version: true } });
    const version = node !== null && sequence(graph).includes(node) ? run.version : previous?.version ?? await ensureRunnableVersion(tx, projectId);
    const nextNode = cursorForStatus(version, status);
    if (nextNode === null || !sequence(version).includes(nextNode)) throw new BoardRejection("Choose a pipeline that supports reopening this work.");
    const entryId = version.format === SLOT_FORMAT ? randomUUID() : null;
    assertDevelopmentRun({ node: nextNode, entryId, version });
    if (version.recipePins) await assertSharedRecipeRunIn(tx, projectId, version.recipePins, await readProjectPlanIn(tx, projectId));
    await closeRun(tx, row.id);
    const resumed = await tx.pipelineRun.create({ data: { ...selection, ...await pinModels(tx, projectId, version, stored.modelSnapshot), modelWorkRunId: stored.modelWorkRunId, modelOwnerClient: stored.modelOwnerClient, modelOwnerModel: stored.modelOwnerModel, ...(selection && !historicalRestart ? { continuedFromRunId: run.id } : {}), boardItemId: row.id, versionId: version.id, node: nextNode, entryId } });
    await tx.boardItem.update({ where: { id: row.id }, data: { currentRunId: resumed.id, updatedAt: row.updatedAt } });
    if (historicalRestart) await tx.transitionEvent.create({ data: { boardItemId: row.id, from: row.status, to: row.status, actor: "pipeline", note: `template-restart:${run.id}:${resumed.id}` } });
    return;
  }
  const entryId = run.version.format === SLOT_FORMAT ? randomUUID() : null;
  const nextNode = node ?? run.node;
  assertDevelopmentRun({ node: nextNode, entryId, version: run.version });
  if (run.version.recipePins) await assertSharedRecipeRunIn(tx, projectId, run.version.recipePins, await readProjectPlanIn(tx, projectId));
  await tx.pipelineRun.update({ where: { id: run.id }, data: { node: nextNode, entryId, enteredAt: new Date(), closedAt: null } });
}

function advancePipeline(projectId: string, key: string) {
  return inProjectTransaction(projectId, async (tx) => { await advanceRun(tx, projectId, key); });
}

function closeRun(tx: Db, boardItemId: string) {
  return tx.pipelineRun.updateMany({ where: { boardItemId, closedAt: null }, data: { closedAt: new Date() } });
}

return { startPipeline: reportFailure(startPipeline), addBacklog: reportFailure(addBacklog), updateBacklog: reportFailure(updateBacklog), removeBacklog: reportFailure(removeBacklog), transitionIn, advanceRun, resetRun, latestBoard, walkingKeys, latestBoardWithEvents, latestRowFor, availableBacklogCount, backlogWithStatus, getWithHistory, hasHistoryBefore, projectHistory, projectHistoryItems, hasProjectHistoryBefore, currentRoundIds, propose: reportFailure(propose), changePipeline: reportFailure(changePipeline), transition: reportFailure(transition), discard: reportFailure(discard), gate: reportFailure(gate), recordValidation: reportFailure(recordValidation), submitPlan: reportFailure(submitPlan), submitReport: reportFailure(submitReport), failAcceptance: reportFailure(failAcceptance), retryAcceptance: reportFailure(retryAcceptance), advancePipeline: reportFailure(advancePipeline) };
}

async function recordAcceptanceLink(
  tx: Prisma.TransactionClient,
  report: { id: string; boardItemId: string; at: Date },
  pipelineRunId: string,
  closedAt: Date,
) {
  await tx.$executeRaw`SAVEPOINT pipeline_acceptance_link`;
  try {
    await tx.$executeRaw`LOCK TABLE "PipelineAcceptanceLink" IN ROW EXCLUSIVE MODE NOWAIT`;
    await tx.pipelineAcceptanceLink.create({ data: {
      closedAt,
      report: { connect: { id: report.id } },
      pipelineRun: { connect: { id: pipelineRunId, boardItemId: report.boardItemId, closedAt, createdAt: { lte: report.at } } },
    } });
  } catch {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT pipeline_acceptance_link`;
  }
  await tx.$executeRaw`RELEASE SAVEPOINT pipeline_acceptance_link`;
}

function isRejection(value: unknown): value is { ok: false; reason: string } {
  return typeof value === "object" && value !== null && "ok" in value && value.ok === false && "reason" in value && typeof value.reason === "string";
}
function nextTimestamp(previous: Date): Date { return new Date(Math.max(Date.now(), previous.getTime() + 1)); }
async function claim(tx: Db, row: { id: string; status: string; updatedAt: Date }, data: Prisma.BoardItemUncheckedUpdateManyInput): Promise<void> {
  const result = await tx.boardItem.updateMany({
    where: { id: row.id, updatedAt: row.updatedAt, status: row.status, discardedAt: null },
    data: { ...data, updatedAt: nextTimestamp(row.updatedAt) },
  });
  if (result.count !== 1) throw new BoardRejection("stale");
}
