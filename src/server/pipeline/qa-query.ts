import { parseQaReport } from "./qa-report";
import type { Prisma, PrismaClient, Report } from "@/generated/prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;
export type VerificationEntryScope = { key: string; enteredAt: Date; asOf: Date };
export async function implementationReport(db: Db, boardItemId: string, agent: string, pipelineRunId: string): Promise<Report | null> {
  const own = await db.report.findFirst({ where: { boardItemId, actor: agent, agentRun: { pipelineRunId, stepId: "report", closedAt: { not: null }, steps: { some: { stepId: "report", outcome: "ok", accepted: true } } } }, orderBy: { at: "desc" } });
  if (own) return own;
  const run = await db.pipelineRun.findFirst({ where: { id: pipelineRunId, boardItemId }, select: { inputReportId: true } });
  return run?.inputReportId ? db.report.findFirst({ where: { id: run.inputReportId, boardItemId, actor: agent,
    agentRun: { stepId: "report", closedAt: { not: null }, steps: { some: { stepId: "report", outcome: "ok", accepted: true } } } } }) : null;
}
export async function qaEntryResult(db: Db, projectId: string, boardItemId: string, agent: string, pipelineRunId: string, entryId: string, scope?: VerificationEntryScope): Promise<{ complete: boolean; failure: { note: string; path: string; commit: string } | null }> {
  const at = scope ? { gte: scope.enteredAt, lte: scope.asOf } : undefined;
  const run = await db.agentRun.findFirst({ where: { projectId, agent: "qa-verifier", pipelineRunId, pipelineEntryId: entryId,
    ...(scope ? { key: scope.key, workRunId: null, openedAt: at, closedAt: at } : { closedAt: { not: null } }),
  }, orderBy: { openedAt: "desc" }, include: { reports: { where: { boardItemId, at }, orderBy: { at: "desc" }, take: 1 }, steps: { where: { accepted: true, at } } } });
  const report = run?.reports[0];
  if (!run || !report?.qa) return { complete: false, failure: null };
  let qa;
  try { qa = parseQaReport(report.qa); } catch { return { complete: false, failure: { note: "QA evidence is invalid; rerun verification.", path: report.path, commit: report.commit } }; }
  const target = await implementationReport(db, boardItemId, agent, pipelineRunId);
  const fresh = target !== null && target.commit === qa.targetCommit;
  const complete = fresh && qa.verdict === "pass" && run.stepId === "report" && run.steps.some(step => step.stepId === "verify" && step.outcome === "ok") && run.steps.some(step => step.stepId === "report" && step.outcome === "ok");
  if (complete) return { complete: true, failure: null };
  let note;
  if (!target) note = "QA cannot confirm the target because the implementation report is missing. Restore the report, then explicitly retry QA.";
  else if (!fresh) note = "QA targets an earlier implementation commit; rerun verification.";
  else if (qa.verdict === "pass") note = "QA scenarios passed, but completion evidence is missing. Review the verification and report closure, then explicitly retry QA.";
  else note = `QA ${qa.verdict}. Review the report and fix the defect or test environment before explicitly retrying QA.`;
  return { complete: false, failure: { note, path: report.path, commit: report.commit } };
}

export async function qaEntryHasIssue(db: Db, projectId: string, boardItemId: string, agent: string, pipelineRunId: string, entryId: string, scope: VerificationEntryScope) {
  return (await qaEntryResult(db, projectId, boardItemId, agent, pipelineRunId, entryId, scope)).failure !== null;
}
