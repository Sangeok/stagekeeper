import { SLOT_FORMAT, sequence } from "@harness/app-core/pipeline/pipeline.mjs";
import { historyCutoff } from "@harness/app-core/plans/entitlement.mjs";
import { READ_OPTIONS, readProjectAccessIn } from "@/server/projects/api";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { ServerResult } from "@/server/result";
import { implementationReport } from "./qa-query";
import { parseQaReport } from "./qa-report";

const QA_AGENT = "qa-verifier";
const QA_SLOT = "qa";
const reportStep = { pass: "report", fail: "failed-report", blocked: "blocked-report" } as const;

type QaSubmission = { agentRunId: string; entry: { runId: string; entryId: string; slotId: "qa" } };
type QaSubmissionState = "unsubmitted" | "submitted" | "closed" | "conflict" | "stale";

export function qaSubmissionFor(db: PrismaClient, projectId: string, key: string, query: QaSubmission):
  Promise<ServerResult<{ qaSubmission: { state: QaSubmissionState } }>> {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const access = await readProjectAccessIn(tx, projectId);
    if (!access.available) return { ok: false, reason: access.reason };
    const since = historyCutoff(access.plan, new Date());
    const state = await readSubmissionState(tx, projectId, key, query, since);
    return { ok: true, item: { qaSubmission: { state } } };
  }, READ_OPTIONS);
}

async function readSubmissionState(tx: Prisma.TransactionClient, projectId: string, key: string, { agentRunId, entry }: QaSubmission, since: Date | null): Promise<QaSubmissionState> {
  const item = await tx.boardItem.findFirst({
    where: { projectId, discardedAt: null, backlogItem: { projectId, key, OR: [{ removedAt: null }, { removedReason: "done" }] } },
    orderBy: { proposedOn: "desc" },
    select: { id: true, status: true, agent: true, run: { select: {
      id: true, boardItemId: true, entryId: true, node: true, closedAt: true,
      version: { select: { projectId: true, format: true, nodes: true, gates: true } },
    } } },
  });
  const pipeline = item?.run;
  if (!item || item.status !== "done" || !pipeline || pipeline.id !== entry.runId || pipeline.boardItemId !== item.id
    || pipeline.version.projectId !== projectId || pipeline.version.format !== SLOT_FORMAT) return "stale";
  const graph = sequence(pipeline.version);
  const qaIndex = graph.indexOf(QA_SLOT);
  if (qaIndex === -1) return "stale";

  const currentEntry = pipeline.node === QA_SLOT && pipeline.entryId === entry.entryId && !pipeline.closedAt;
  if (!currentEntry) {
    const nodeIndex = graph.indexOf(pipeline.node);
    const pastQa = nodeIndex > qaIndex || (pipeline.closedAt !== null && nodeIndex === qaIndex && nodeIndex === graph.length - 1);
    if (!pastQa || !pipeline.entryId || pipeline.entryId === entry.entryId) return "stale";
    if (pipeline.closedAt && !await tx.transitionEvent.findFirst({
      where: { boardItemId: item.id, actor: "pipeline", actorId: pipeline.id, note: `pipeline-completed:${pipeline.id}` },
      select: { id: true },
    })) return "stale";
  }

  const binding = { projectId, key, agent: QA_AGENT, pipelineRunId: pipeline.id };
  const role = await tx.agentRun.findFirst({
    where: { ...binding, pipelineEntryId: entry.entryId, id: agentRunId },
    select: {
      id: true, openedAt: true, closedAt: true, stepId: true, pipelineNode: true, workRunId: true, workEntryId: true,
      reports: { take: 2, orderBy: { at: "desc" }, select: { boardItemId: true, actor: true, path: true, isAcceptance: true, qa: true, at: true } },
      steps: { where: { accepted: true, outcome: "ok" }, select: { stepId: true } },
    },
  });
  if (!role || (since && role.openedAt < since) || (!currentEntry && !role.closedAt)) return "stale";
  const competingRole = await tx.agentRun.findFirst({
    where: {
      ...binding, ...(currentEntry ? { pipelineEntryId: entry.entryId } : {}), id: { not: role.id },
      OR: [{ openedAt: { gte: role.openedAt } }, { closedAt: null, pipelineEntryId: entry.entryId }],
    },
    orderBy: { openedAt: "desc" },
    select: { openedAt: true },
  });
  if (competingRole && competingRole.openedAt > role.openedAt) return "stale";
  if (competingRole || role.pipelineNode !== null || role.workRunId !== null || role.workEntryId !== null) return "conflict";

  const [report] = role.reports;
  if (role.reports.some(row => since && row.at < since)) return "stale";
  if (role.reports.length > 1) return "conflict";
  if (report && (report.boardItemId !== item.id || report.actor !== QA_AGENT || report.isAcceptance !== false
    || report.path !== `docs/agents/${QA_AGENT}/${key}.md`)) return "conflict";

  const target = await implementationReport(tx, item.id, item.agent, pipeline.id);
  if (!target?.agentRunId || (since && target.at < since)) return "stale";
  const targetRole = await tx.agentRun.findFirst({
    where: { id: target.agentRunId, projectId, agent: item.agent, key },
    select: { id: true },
  });
  if (!targetRole) return "conflict";

  const verified = role.steps.some(step => step.stepId === "verify");
  const atReportStep = (role.stepId === reportStep.pass && verified) || [reportStep.fail, reportStep.blocked].some(step => step === role.stepId);
  const terminal = role.steps.filter(step => step.stepId === role.stepId).length;
  if (!report) return currentEntry && !role.closedAt && atReportStep && terminal === 0 && /^[0-9a-f]{7,40}$/.test(target.commit) ? "unsubmitted" : "stale";

  let qa;
  try { qa = parseQaReport(report.qa); } catch { return "conflict"; }
  if (qa.targetCommit !== target.commit || !atReportStep || role.stepId !== reportStep[qa.verdict]) return "conflict";
  if (!currentEntry && qa.verdict !== "pass") return "conflict";
  if (role.closedAt) return terminal === 1 ? "closed" : "conflict";
  return terminal === 0 ? "submitted" : "conflict";
}
