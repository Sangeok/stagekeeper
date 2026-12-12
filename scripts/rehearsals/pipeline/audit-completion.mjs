export function auditCompletionRecorded(pipeline, audits, completions, observed) {
  if (!pipeline?.closedAt || pipeline.node !== "doc-audit" || completions !== 1 || audits.length !== 1) return false;
  const [audit] = audits;
  if (audit.key !== null || !audit.closedAt || audit.pipelineRunId !== pipeline.id || !audit.pipelineEntryId) return false;
  if (observed && (observed.runId !== pipeline.id || observed.slotId !== pipeline.node || observed.entryId !== audit.pipelineEntryId)) return false;
  const terminal = audit.steps.filter(step => step.stepId === audit.stepId && step.receiptRevision === audit.revision - 1 && step.accepted === true);
  return terminal.length === 1 && terminal[0].outcome === "ok";
}
